import { X, Terminal } from 'lucide-react';
import type { ActivityLog } from '../../shared/types';

interface ActivityLogsDrawerProps {
  isOpen: boolean;
  logs: ActivityLog[];
  onClose: () => void;
}

const LEVEL_COLOR: Record<ActivityLog['level'], string> = {
  INFO: 'text-slate-300',
  ACTION: 'text-cyan-300',
  APPROVAL: 'text-amber-300',
  WARN: 'text-orange-300',
  ERROR: 'text-red-400',
};

export function ActivityLogsDrawer({ isOpen, logs, onClose }: ActivityLogsDrawerProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div className="glass-panel w-full max-w-lg h-full flex flex-col border-l border-cyan-500/20">
        <div className="flex items-center justify-between px-5 py-4 border-b border-cyan-500/15">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <h2 className="font-display text-sm font-bold uppercase tracking-wider text-white">
              Security & Activity Logs
            </h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2 font-mono text-xs">
          {logs.length > 0 ? (
            logs.map((log) => (
              <div key={log.id} className="glass-card rounded-lg p-2.5 space-y-1">
                <div className="flex items-center justify-between text-[10px] text-slate-500">
                  <span className={LEVEL_COLOR[log.level]}>
                    [{log.level}] {log.toolName ? `• ${log.toolName}` : ''}
                  </span>
                  <span>{new Date(log.timestamp).toLocaleTimeString()}</span>
                </div>
                <div className="text-slate-200 font-sans text-xs">{log.message}</div>
                {log.details && (
                  <div className="text-[10px] text-slate-400 break-all bg-slate-950/60 p-1.5 rounded">
                    {log.details}
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="text-center text-slate-500 py-10 font-sans">No activity logs recorded yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}
