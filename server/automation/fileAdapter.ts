import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export function resolveUserPath(inputPath: string): string {
  const trimmed = inputPath.trim();
  const home = os.homedir();

  if (/^desktop$/i.test(trimmed)) return path.join(home, 'Desktop');
  if (/^downloads$/i.test(trimmed)) return path.join(home, 'Downloads');
  if (/^documents$/i.test(trimmed)) return path.join(home, 'Documents');

  if (/^desktop[\\/]/i.test(trimmed)) {
    return path.join(home, 'Desktop', trimmed.slice('desktop/'.length));
  }
  if (/^downloads[\\/]/i.test(trimmed)) {
    return path.join(home, 'Downloads', trimmed.slice('downloads/'.length));
  }
  if (/^documents[\\/]/i.test(trimmed)) {
    return path.join(home, 'Documents', trimmed.slice('documents/'.length));
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(home, trimmed.slice(2));
  }

  return path.isAbsolute(trimmed) ? path.normalize(trimmed) : path.resolve(process.cwd(), trimmed);
}

export async function createFolder(folderPath: string): Promise<{ ok: boolean; path: string; message: string }> {
  const resolved = resolveUserPath(folderPath);
  fs.mkdirSync(resolved, { recursive: true });
  return { ok: true, path: resolved, message: `Created folder at ${resolved}` };
}

export async function createFile(
  filePath: string,
  content: string
): Promise<{ ok: boolean; path: string; bytes: number; message: string }> {
  const resolved = resolveUserPath(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf-8');
  const bytes = Buffer.byteLength(content, 'utf-8');
  return { ok: true, path: resolved, bytes, message: `Saved file at ${resolved} (${bytes} bytes)` };
}

export async function renameFile(
  targetPath: string,
  newName: string
): Promise<{ ok: boolean; path: string; message: string }> {
  const resolved = resolveUserPath(targetPath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, path: resolved, message: `Path not found: ${resolved}` };
  }
  const dest = path.join(path.dirname(resolved), path.basename(newName));
  fs.renameSync(resolved, dest);
  return { ok: true, path: dest, message: `Renamed to ${dest}` };
}

export async function moveFile(
  srcPath: string,
  destPath: string
): Promise<{ ok: boolean; path: string; message: string }> {
  const src = resolveUserPath(srcPath);
  if (!fs.existsSync(src)) {
    return { ok: false, path: src, message: `Source not found: ${src}` };
  }
  let dest = resolveUserPath(destPath);
  if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) {
    dest = path.join(dest, path.basename(src));
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
  }
  fs.renameSync(src, dest);
  return { ok: true, path: dest, message: `Moved ${src} to ${dest}` };
}

export async function copyFile(
  srcPath: string,
  destPath: string
): Promise<{ ok: boolean; path: string; message: string }> {
  const src = resolveUserPath(srcPath);
  if (!fs.existsSync(src)) {
    return { ok: false, path: src, message: `Source not found: ${src}` };
  }
  let dest = resolveUserPath(destPath);
  if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) {
    dest = path.join(dest, path.basename(src));
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
  }
  fs.cpSync(src, dest, { recursive: true });
  return { ok: true, path: dest, message: `Copied ${src} to ${dest}` };
}

export async function deleteFile(targetPath: string): Promise<{ ok: boolean; message: string }> {
  const resolved = resolveUserPath(targetPath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, message: `Path not found: ${resolved}` };
  }
  // Protect critical OS roots
  const root = path.parse(resolved).root;
  if (resolved.toLowerCase() === root.toLowerCase() || resolved.toLowerCase() === os.homedir().toLowerCase()) {
    return { ok: false, message: `Refusing to delete protected root directory: ${resolved}` };
  }
  fs.rmSync(resolved, { recursive: true, force: true });
  return { ok: true, message: `Deleted ${resolved}` };
}

export async function searchFiles(
  directory: string,
  query: string
): Promise<{ ok: boolean; matches: string[]; message: string }> {
  const root = resolveUserPath(directory || 'Desktop');
  if (!fs.existsSync(root)) {
    return { ok: false, matches: [], message: `Directory not found: ${root}` };
  }

  const q = query.toLowerCase();
  const matches: string[] = [];

  function walk(dir: string, depth: number) {
    if (depth > 4 || matches.length >= 40) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= 40) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.name.toLowerCase().includes(q)) {
        matches.push(full);
      }
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  }

  walk(root, 0);
  return { ok: true, matches, message: `Found ${matches.length} match(es) in ${root}` };
}

export async function readFileContent(filePath: string): Promise<{ ok: boolean; path: string; content: string }> {
  const resolved = resolveUserPath(filePath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, path: resolved, content: `File not found: ${resolved}` };
  }
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    const items = fs.readdirSync(resolved).slice(0, 100);
    return { ok: true, path: resolved, content: `Directory listing:\n${items.join('\n')}` };
  }
  const content = fs.readFileSync(resolved, 'utf-8').slice(0, 15000);
  return { ok: true, path: resolved, content };
}

export async function openPathInExplorer(targetPath: string): Promise<{ ok: boolean; message: string }> {
  const resolved = resolveUserPath(targetPath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, message: `Path not found: ${resolved}` };
  }
  try {
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      await execFileAsync('explorer.exe', [resolved]);
    } else {
      // Open file with default associated application
      await execFileAsync('cmd.exe', ['/c', 'start', '', resolved]);
    }
    return { ok: true, message: `Opened ${resolved}` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Failed to open ${resolved}: ${msg}` };
  }
}
