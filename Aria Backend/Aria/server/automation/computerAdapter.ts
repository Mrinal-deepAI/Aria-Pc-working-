import { execFile } from 'child_process';
import { promisify } from 'util';
import { getRunningWindowedApps } from '../monitor/systemMonitor.js';

const execFileAsync = promisify(execFile);

const APP_ALIASES: Record<string, { exe: string; processName: string; args?: string[] }> = {
  chrome: { exe: 'chrome.exe', processName: 'chrome' },
  'google chrome': { exe: 'chrome.exe', processName: 'chrome' },
  firefox: { exe: 'firefox.exe', processName: 'firefox' },
  'mozilla firefox': { exe: 'firefox.exe', processName: 'firefox' },
  notepad: { exe: 'notepad.exe', processName: 'notepad' },
  calculator: { exe: 'calc.exe', processName: 'CalculatorApp' },
  calc: { exe: 'calc.exe', processName: 'CalculatorApp' },
  vscode: { exe: 'code', processName: 'Code' },
  'visual studio code': { exe: 'code', processName: 'Code' },
  'vs code': { exe: 'code', processName: 'Code' },
  explorer: { exe: 'explorer.exe', processName: 'explorer' },
  'file explorer': { exe: 'explorer.exe', processName: 'explorer' },
  paint: { exe: 'mspaint.exe', processName: 'mspaint' },
  whatsapp: { exe: 'whatsapp:', processName: 'WhatsApp' },
  terminal: { exe: 'wt.exe', processName: 'WindowsTerminal' },
  'windows terminal': { exe: 'wt.exe', processName: 'WindowsTerminal' },
  edge: { exe: 'msedge.exe', processName: 'msedge' },
  'microsoft edge': { exe: 'msedge.exe', processName: 'msedge' },
  spotify: { exe: 'spotify:', processName: 'Spotify' },
  word: { exe: 'winword.exe', processName: 'WINWORD' },
  excel: { exe: 'excel.exe', processName: 'EXCEL' },
  'microsoft store': { exe: 'ms-windows-store:', processName: 'WinStore.App' },
  microsoftstore: { exe: 'ms-windows-store:', processName: 'WinStore.App' },
  store: { exe: 'ms-windows-store:', processName: 'WinStore.App' },
  settings: { exe: 'ms-settings:', processName: 'SystemSettings' },
  camera: { exe: 'microsoft.windows.camera:', processName: 'WindowsCamera' },
  photos: { exe: 'ms-photos:', processName: 'Microsoft.Photos' },
};

function runPs(script: string, envExtra: Record<string, string> = {}): Promise<string> {
  const fullScript = `$ProgressPreference = 'SilentlyContinue'\n${script}`;
  const encoded = Buffer.from(fullScript, 'utf16le').toString('base64');
  return execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
    {
      timeout: 20000,
      env: { ...process.env, ...envExtra },
    }
  ).then((r) => r.stdout.trim());
}

export async function openApplication(appName: string, targetArg?: string): Promise<{ ok: boolean; message: string; app: string }> {
  const key = appName.trim().toLowerCase();
  const alias = APP_ALIASES[key];
  const exe = alias ? alias.exe : appName.trim();

  // Basic safety check: disallow shell metacharacters
  if (/[;&|`$<>]/.test(exe)) {
    return { ok: false, message: `Invalid application name: ${appName}`, app: appName };
  }

  // 1. Try direct Start-Process for known aliases, protocols, or explicit paths
  if (alias || exe.includes(':') || exe.includes('\\') || exe.toLowerCase().endsWith('.exe')) {
    try {
      const script = targetArg
        ? `Start-Process -FilePath $env:ARIA_EXE -ArgumentList $env:ARIA_ARG`
        : `Start-Process -FilePath $env:ARIA_EXE`;

      await runPs(script, {
        ARIA_EXE: exe,
        ...(targetArg ? { ARIA_ARG: targetArg } : {}),
      });

      await new Promise((r) => setTimeout(r, 800));
      return { ok: true, message: `Opened ${appName}.`, app: appName };
    } catch {
      // Fall through to Start Menu / AppsFolder discovery
    }
  }

  // 2. Discover any installed Windows / UWP / Start Menu app via Get-StartApps
  try {
    const out = await runPs(
      `
      $q = $env:ARIA_QUERY.ToLower().Trim()
      $qNoSpace = $q -replace '\\s+', ''
      $tokens = $q -split '\\s+' | Where-Object { $_.Length -ge 2 }
      $apps = Get-StartApps

      $match = $apps | Where-Object { $_.Name.ToLower() -eq $q } | Select-Object -First 1
      if (-not $match) {
        $match = $apps | Where-Object { ($_.Name.ToLower() -replace '\\s+', '') -eq $qNoSpace } | Select-Object -First 1
      }
      if (-not $match) {
        $match = $apps | Where-Object { $_.Name.ToLower().Contains($q) -or ($_.Name.ToLower() -replace '\\s+', '').Contains($qNoSpace) } | Select-Object -First 1
      }
      if (-not $match -and $tokens.Count -gt 0) {
        $scored = $apps | ForEach-Object {
          $n = $_.Name.ToLower()
          $hits = ($tokens | Where-Object { $n.Contains($_) -or $n.Contains($_.Substring(0, [Math]::Max(2, $_.Length - 1))) }).Count
          [PSCustomObject]@{ App = $_; Hits = $hits }
        } | Where-Object { $_.Hits -gt 0 } | Sort-Object Hits -Descending | Select-Object -First 1
        if ($scored) { $match = $scored.App }
      }

      if ($match) {
        Start-Process ("shell:AppsFolder\\" + $match.AppID)
        Write-Output ("OPENED:" + $match.Name)
      } else {
        Write-Output "NOT_FOUND"
      }
      `,
      { ARIA_QUERY: appName }
    );

    if (out.startsWith('OPENED:')) {
      const resolvedName = out.replace('OPENED:', '').trim();
      await new Promise((r) => setTimeout(r, 800));
      return { ok: true, message: `Opened ${resolvedName}.`, app: resolvedName };
    }

    // 3. Final fallback: try direct Start-Process in case it's on PATH
    await runPs(`Start-Process -FilePath $env:ARIA_EXE`, { ARIA_EXE: exe });
    await new Promise((r) => setTimeout(r, 800));
    return { ok: true, message: `Opened ${appName}.`, app: appName };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Could not find or open "${appName}" on this PC: ${msg}`, app: appName };
  }
}

export async function closeApplication(appName: string): Promise<{ ok: boolean; message: string }> {
  const key = appName.trim().toLowerCase();
  const alias = APP_ALIASES[key];
  const procName = alias ? alias.processName : appName.replace(/\.exe$/i, '').trim();

  if (/[;&|`$<>]/.test(procName)) {
    return { ok: false, message: `Invalid process name: ${appName}` };
  }

  try {
    const out = await runPs(
      `
      $procs = Get-Process -Name $env:ARIA_PROC -ErrorAction SilentlyContinue
      if (-not $procs) {
        Write-Output "NOT_FOUND"
      } else {
        $procs | ForEach-Object {
          if ($_.MainWindowHandle -ne 0) { $_.CloseMainWindow() | Out-Null }
        }
        Start-Sleep -Milliseconds 400
        $remaining = Get-Process -Name $env:ARIA_PROC -ErrorAction SilentlyContinue
        if ($remaining) { $remaining | Stop-Process -Force -ErrorAction SilentlyContinue }
        Write-Output "CLOSED"
      }
      `,
      { ARIA_PROC: procName }
    );

    if (out.includes('NOT_FOUND')) {
      return { ok: false, message: `No running process found for "${appName}".` };
    }
    return { ok: true, message: `Closed ${appName}.` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Failed to close ${appName}: ${msg}` };
  }
}

export async function windowControl(
  appOrTitle: string,
  action: 'focus' | 'minimize' | 'maximize' | 'restore'
): Promise<{ ok: boolean; message: string }> {
  const swCode = action === 'minimize' ? 6 : action === 'maximize' ? 3 : 9; // 9 = SW_RESTORE

  try {
    const out = await runPs(
      `
      Add-Type @"
        using System;
        using System.Runtime.InteropServices;
        public class Win32Win {
          [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
          [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        }
"@
      $q = $env:ARIA_QUERY.ToLower()
      $proc = Get-Process | Where-Object {
        $_.MainWindowHandle -ne 0 -and (
          $_.ProcessName.ToLower().Contains($q) -or $_.MainWindowTitle.ToLower().Contains($q)
        )
      } | Select-Object -First 1
      if (-not $proc) {
        Write-Output "NOT_FOUND"
      } else {
        [Win32Win]::ShowWindow($proc.MainWindowHandle, ${swCode}) | Out-Null
        if ("${action}" -eq "focus" -or "${action}" -eq "maximize" -or "${action}" -eq "restore") {
          [Win32Win]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
        }
        Write-Output ("OK:" + $proc.MainWindowTitle)
      }
      `,
      { ARIA_QUERY: appOrTitle }
    );

    if (out.includes('NOT_FOUND')) {
      return { ok: false, message: `Could not find an open window matching "${appOrTitle}".` };
    }
    const title = out.replace('OK:', '').trim();
    return { ok: true, message: `Window "${title}" ${action}d.` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Window control failed: ${msg}` };
  }
}

export async function typeText(text: string): Promise<{ ok: boolean; message: string }> {
  try {
    // Use Clipboard + Ctrl+V for reliable Unicode/multiline typing without SendKeys escaping issues
    await runPs(
      `
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.Clipboard]::SetText($env:ARIA_TEXT)
      Start-Sleep -Milliseconds 120
      [System.Windows.Forms.SendKeys]::SendWait("^v")
      `,
      { ARIA_TEXT: text }
    );
    return { ok: true, message: `Typed ${text.length} characters into the active window.` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Failed to type text: ${msg}` };
  }
}

function mapShortcutToSendKeys(shortcut: string): string {
  const parts = shortcut.toLowerCase().split('+').map((s) => s.trim());
  let prefix = '';
  let key = '';
  for (const p of parts) {
    if (p === 'ctrl' || p === 'control') prefix += '^';
    else if (p === 'alt') prefix += '%';
    else if (p === 'shift') prefix += '+';
    else {
      const map: Record<string, string> = {
        enter: '{ENTER}',
        return: '{ENTER}',
        tab: '{TAB}',
        esc: '{ESC}',
        escape: '{ESC}',
        backspace: '{BACKSPACE}',
        delete: '{DELETE}',
        del: '{DELETE}',
        up: '{UP}',
        down: '{DOWN}',
        left: '{LEFT}',
        right: '{RIGHT}',
        home: '{HOME}',
        end: '{END}',
        pgup: '{PGUP}',
        pgdn: '{PGDN}',
        space: ' ',
        f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}',
        f6: '{F6}', f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}',
        f11: '{F11}', f12: '{F12}',
      };
      key = map[p] || p;
    }
  }
  return `${prefix}${key}`;
}

export async function pressShortcut(shortcut: string): Promise<{ ok: boolean; message: string }> {
  try {
    const sendKeysStr = mapShortcutToSendKeys(shortcut);
    await runPs(
      `
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.SendKeys]::SendWait($env:ARIA_KEYS)
      `,
      { ARIA_KEYS: sendKeysStr }
    );
    return { ok: true, message: `Pressed shortcut ${shortcut}.` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Failed to press shortcut ${shortcut}: ${msg}` };
  }
}

export async function mouseClick(
  x: number,
  y: number,
  button: 'left' | 'right' | 'double' = 'left'
): Promise<{ ok: boolean; message: string }> {
  try {
    const xi = Math.round(x);
    const yi = Math.round(y);
    const clickScript =
      button === 'right'
        ? `[Win32Mouse]::mouse_event(0x0008, 0, 0, 0, 0); [Win32Mouse]::mouse_event(0x0010, 0, 0, 0, 0)`
        : button === 'double'
          ? `[Win32Mouse]::mouse_event(0x0002, 0, 0, 0, 0); [Win32Mouse]::mouse_event(0x0004, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; [Win32Mouse]::mouse_event(0x0002, 0, 0, 0, 0); [Win32Mouse]::mouse_event(0x0004, 0, 0, 0, 0)`
          : `[Win32Mouse]::mouse_event(0x0002, 0, 0, 0, 0); [Win32Mouse]::mouse_event(0x0004, 0, 0, 0, 0)`;

    await runPs(`
      Add-Type @"
        using System;
        using System.Runtime.InteropServices;
        public class Win32Mouse {
          [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int dwData, int dwExtraInfo);
        }
"@
      [Win32Mouse]::SetCursorPos(${xi}, ${yi}) | Out-Null
      Start-Sleep -Milliseconds 50
      ${clickScript}
    `);
    return { ok: true, message: `Clicked (${button}) at (${xi}, ${yi}).` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Mouse click failed: ${msg}` };
  }
}

export async function scrollScreen(direction: 'up' | 'down', amount = 3): Promise<{ ok: boolean; message: string }> {
  try {
    const delta = (direction === 'up' ? 120 : -120) * Math.max(1, Math.min(20, Math.round(amount)));
    await runPs(`
      Add-Type @"
        using System;
        using System.Runtime.InteropServices;
        public class Win32Scroll {
          [DllImport("user32.dll")] public static extern void mouse_event(int dwFlags, int dx, int dy, int dwData, int dwExtraInfo);
        }
"@
      [Win32Scroll]::mouse_event(0x0800, 0, 0, ${delta}, 0)
    `);
    return { ok: true, message: `Scrolled ${direction} (${amount} steps).` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Scroll failed: ${msg}` };
  }
}

export async function listRunningApplications() {
  const apps = await getRunningWindowedApps();
  return { ok: true, count: apps.length, apps };
}
