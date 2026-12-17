import si from 'systeminformation';
import dns from 'dns/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { RunningApp, SystemStats } from '../../shared/types.js';

const execFileAsync = promisify(execFile);

async function checkInternet(): Promise<boolean> {
  try {
    await dns.lookup('google.com');
    return true;
  } catch {
    return false;
  }
}

export async function getRunningWindowedApps(): Promise<RunningApp[]> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-Process | Where-Object { $_.MainWindowTitle -ne "" } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress',
      ],
      { timeout: 4000 }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.map((p: { Id: number; ProcessName: string; MainWindowTitle: string }) => ({
      pid: p.Id,
      name: p.ProcessName,
      title: p.MainWindowTitle,
    }));
  } catch {
    return [];
  }
}

export async function collectSystemStats(): Promise<SystemStats> {
  const [load, mem, internetConnected, runningApps] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    checkInternet(),
    getRunningWindowedApps(),
  ]);

  const ramTotalGb = Number((mem.total / 1024 ** 3).toFixed(1));
  const ramUsedGb = Number((mem.active / 1024 ** 3).toFixed(1));
  const ramUsagePercent = mem.total > 0 ? Math.round((mem.active / mem.total) * 100) : 0;

  return {
    cpuUsage: Math.round(load.currentLoad),
    ramUsedGb,
    ramTotalGb,
    ramUsagePercent,
    internetConnected,
    runningApps,
    timestamp: new Date().toISOString(),
  };
}
