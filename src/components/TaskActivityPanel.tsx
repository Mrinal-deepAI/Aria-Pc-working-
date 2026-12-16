import { useState } from 'react';
import { CheckCircle2, Circle, Clock, AlertTriangle, Loader2, ShieldAlert, FolderOpen, History, ListChecks } from 'lucide-react';
import type { TaskRun, TaskStatus } from '../../shared/types';

interface TaskActivityPanelProps {
  activeRun: TaskRun | null;
  history: TaskRun[];
  onOpenFile: (path: string) => void;
}

const STATUS_BADGE: Record<TaskStatus, { cls: string; label: string }> = {
  PENDING: { cls: 'bg-slate-700/60 text-slate-300 border-slate-600/40', label: 'PENDING' },
  IN_PROGRESS: { cls: 'bg-blue-500/20 text-cyan-300 border-cyan-400/40', label: 'IN PROGRESS' },
  COMPLETED: { cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40', label: 'COMPLETED' },
  FAILED: { cls: 'bg-red-500/20 text-red-300 border-red-400/40', label: 'FAILED' },
  WAITING_FOR_APPROVAL: { cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40', label: 'WAITING APPROVAL' },
};

function StatusIcon({ status }: { status: TaskStatus }) {
  switch (status) {
    case 'COMPLETED':
      return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
    case 'IN_PROGRESS':
      return <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />;
    case 'FAILED':
      return <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />;
    case 'WAITING_FOR_APPROVAL':
      return <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />;
    default:
      return <Circle className="w-4 h-4 text-slate-500 shrink-0" />;
  }
}

export function TaskActivityPanel({ activeRun, history, onOpenFile }: TaskActivityPanelProps) {
  const [tab, setTab] = useState<'live' | 'history'>('live');
  const displayRun = activeRun || history[0] || null;

  const completedCount = displayRun?.tasks.filter((t) => t.status === 'COMPLETED').length ?? 0;
  const totalCount = displayRun?.tasks.length ?? 0;

  return (
    <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3 h-full overflow-hidden">
      <div className="flex items-center justify-between border-b border-cyan-500/15 pb-3">
        <h2 className="font-display text-sm font-semibold tracking-wider uppercase text-cyan-300">
          Task Activity
        </h2>
        <div className="flex bg-slate-900/80 rounded-lg p-0.5 border border-slate-700/60">
          <button
            onClick={() => setTab('live')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
              tab === 'live' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" /> Live
          </button>
          <button
            onClick={() => setTab('history')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs transition-colors ${
              tab === 'history' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" /> History
          </button>
        </div>
      </div>

      {tab === 'live' ? (
        displayRun ? (
          <div className="flex-1 flex flex-col gap-3 min-h-0">
            {/* Execution summary header */}
            <div className="glass-card rounded-xl p-3 space-y-2">
              <div className="text-[11px] uppercase tracking-wider text-cyan-400/90 font-semibold">
                Understood Intent
              </div>
              <div className="text-xs text-slate-200 leading-relaxed">{displayRun.understoodIntent}</div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                <span>
                  {displayRun.activeApplication ? (
                    <>App: <span className="text-cyan-300 font-medium">{displayRun.activeApplication}</span></>
                  ) : (
                    displayRun.currentAction
                  )}
                </span>
                <span className="font-mono text-cyan-300 font-semibold">{displayRun.overallProgress}%</span>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400 transition-all duration-300"
                  style={{ width: `${displayRun.overallProgress}%` }}
                />
              </div>
              {totalCount > 0 && (
                <div className="text-[11px] text-slate-400">
                  {completedCount} of {totalCount} subtasks completed
                </div>
              )}
            </div>

            {/* Subtask list */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {displayRun.tasks.length > 0 ? (
                displayRun.tasks.map((task) => {
                  const badge = STATUS_BADGE[task.status] || STATUS_BADGE.PENDING;
                  return (
                    <div key={task.id} className="glass-card rounded-xl p-2.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <div className="mt-0.5">
                            <StatusIcon status={task.status} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100">{task.name}</div>
                            <div className="text-[11px] text-slate-400">{task.description}</div>
                          </div>
                        </div>
                        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>

                      {task.result && (
                        <div className="text-[11px] text-cyan-200/80 bg-slate-900/60 rounded px-2 py-1 border border-slate-800">
                          {task.result}
                        </div>
                      )}

                      <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                        <span className="flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          {task.startTime ? new Date(task.startTime).toLocaleTimeString() : 'Queued'}
                          {task.completionTime ? ` → ${new Date(task.completionTime).toLocaleTimeString()}` : ''}
                        </span>
                        <span>{task.progress}%</span>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="text-xs text-slate-400 text-center py-8">
                  {displayRun.currentAction || 'Direct execution in progress...'}
                </div>
              )}
            </div>

            {/* Generated Files quick open */}
            {displayRun.generatedFiles.length > 0 && (
              <div className="border-t border-cyan-500/15 pt-2 space-y-1.5">
                <div className="text-[11px] uppercase tracking-wider text-emerald-300 font-semibold">
                  Generated Files
                </div>
                {displayRun.generatedFiles.map((file) => (
                  <button
                    key={file}
                    onClick={() => onOpenFile(file)}
                    className="w-full flex items-center justify-between gap-2 text-left text-xs bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-lg px-2.5 py-1.5 text-emerald-200 transition-colors"
                  >
                    <span className="truncate font-mono text-[11px]">{file}</span>
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center text-slate-500 px-4">
            <ListChecks className="w-10 h-10 mb-2 text-slate-600" />
            <p className="text-xs">No tasks executed yet. Speak or type a command to begin.</p>
          </div>
        )
      ) : (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {history.length > 0 ? (
            history.map((run) => (
              <div key={run.id} className="glass-card rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-100 truncate">{run.userCommand}</span>
                  <span
                    className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                      run.status === 'COMPLETED'
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                        : run.status === 'FAILED'
                          ? 'bg-red-500/20 text-red-300 border-red-500/30'
                          : 'bg-blue-500/20 text-cyan-300 border-cyan-500/30'
                    }`}
                  >
                    {run.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 line-clamp-2">{run.understoodIntent}</div>
                <div className="text-[10px] font-mono text-slate-500">
                  {new Date(run.createdAt).toLocaleString()} • {run.tasks.length} steps
                </div>
              </div>
            ))
          ) : (
            <div className="text-xs text-slate-500 text-center py-8">No task history yet.</div>
          )}
        </div>
      )}
    </div>
  );
}
