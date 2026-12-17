import { useEffect, useState } from 'react';
import { Cpu, HardDrive, Wifi, WifiOff, Clock, AppWindow, Minimize2, X, ExternalLink } from 'lucide-react';
import type { SystemStats } from '../../shared/types';

interface SystemMonitorPanelProps {
  stats: SystemStats | null;
  onAppControl: (target: string, action: 'focus' | 'close' | 'minimize') => void;
}

export function SystemMonitorPanel({ stats, onAppControl }: SystemMonitorPanelProps) {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const cpu = stats?.cpuUsage ?? 0;
  const ramPct = stats?.ramUsagePercent ?? 0;

  return (
    <div className="glass-panel rounded-2xl p-4 flex flex-col gap-4 h-full overflow-hidden">
      <div className="flex items-center justify-between border-b border-cyan-500/15 pb-3">
        <h2 className="font-display text-sm font-semibold tracking-wider uppercase text-cyan-300">
          System Monitor
        </h2>
        <div className="flex items-center gap-1.5 text-xs">
          {stats?.internetConnected ? (
            <span className="flex items-center gap-1 text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-full">
              <Wifi className="w-3 h-3" /> Online
            </span>
          ) : (
            <span className="flex items-center gap-1 text-red-400 bg-red-500/10 border border-red-500/30 px-2 py-0.5 rounded-full">
              <WifiOff className="w-3 h-3" /> Offline
            </span>
          )}
        </div>
      </div>

      {/* Date & Time */}
      <div className="glass-card rounded-xl p-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Clock className="w-4 h-4 text-cyan-400" />
          <div>
            <div className="font-mono text-sm font-semibold text-white">
              {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
            <div className="text-[11px] text-slate-400">
              {now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
            </div>
          </div>
        </div>
      </div>

      {/* CPU & RAM */}
      <div className="grid grid-cols-1 gap-3">
        <div className="glass-card rounded-xl p-3">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="flex items-center gap-1.5 text-slate-300">
              <Cpu className="w-3.5 h-3.5 text-cyan-400" /> CPU Usage
            </span>
            <span className="font-mono font-semibold text-cyan-300">{cpu}%</span>
          </div>
          <div className="w-full h-2 bg-slate-800/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-blue-500 to-cyan-400 transition-all duration-500"
              style={{ width: `${Math.min(100, cpu)}%` }}
            />
          </div>
        </div>

        <div className="glass-card rounded-xl p-3">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="flex items-center gap-1.5 text-slate-300">
              <HardDrive className="w-3.5 h-3.5 text-blue-400" /> RAM Usage
            </span>
            <span className="font-mono font-semibold text-blue-300">
              {stats ? `${stats.ramUsedGb} / ${stats.ramTotalGb} GB (${ramPct}%)` : '—'}
            </span>
          </div>
          <div className="w-full h-2 bg-slate-800/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-blue-400 transition-all duration-500"
              style={{ width: `${Math.min(100, ramPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Running Applications */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex items-center justify-between text-xs text-slate-300 mb-2">
          <span className="flex items-center gap-1.5 font-medium">
            <AppWindow className="w-3.5 h-3.5 text-cyan-400" /> Running Applications
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            {stats?.runningApps.length ?? 0}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
          {stats?.runningApps && stats.runningApps.length > 0 ? (
            stats.runningApps.map((app) => (
              <div
                key={`${app.pid}-${app.name}`}
                className="glass-card rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 group hover:border-cyan-400/40 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200 truncate">{app.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">{app.title}</div>
                </div>
                <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100 shrink-0">
                  <button
                    onClick={() => onAppControl(app.name, 'focus')}
                    title="Focus window"
                    className="p-1 rounded hover:bg-cyan-500/20 text-cyan-300"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => onAppControl(app.name, 'minimize')}
                    title="Minimize"
                    className="p-1 rounded hover:bg-blue-500/20 text-blue-300"
                  >
                    <Minimize2 className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => onAppControl(app.name, 'close')}
                    title="Close"
                    className="p-1 rounded hover:bg-red-500/20 text-red-400"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="text-xs text-slate-500 text-center py-6">Scanning open windows...</div>
          )}
        </div>
      </div>
    </div>
  );
}
