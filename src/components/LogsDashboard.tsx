import React, { useEffect, useState, useCallback } from "react";
import { GlassPanel } from "./GlassPanel";
import { ScrollText, RefreshCw, Trash2 } from "lucide-react";

interface LogEntry {
  id: string;
  time: string;
  level: "info" | "warn" | "error";
  source: string;
  message: string;
}

interface LogsDashboardProps {
  key?: React.Key;
  isOpen: boolean;
  onClose: () => void;
  themeColor: string;
}

export function LogsDashboard({ isOpen, onClose, themeColor }: LogsDashboardProps) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/logs");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setLogs(data);
      }
    } catch (e) {
      console.error("Failed to fetch logs:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  const clearLogs = async () => {
    try {
      await fetch("/api/logs", { method: "DELETE" });
      await fetchLogs();
    } catch (e) {
      console.error("Failed to clear logs:", e);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchLogs();
      const interval = setInterval(fetchLogs, 4000);
      return () => clearInterval(interval);
    }
  }, [isOpen, fetchLogs]);

  if (!isOpen) return null;

  return (
    <GlassPanel
      title="System Logs"
      subtitle="Live server & Aria activity"
      icon={ScrollText}
      themeColor={themeColor}
      onClose={onClose}
    >
      <div className="flex items-center justify-end gap-1.5 px-4 pt-3">
        <button
          onClick={fetchLogs}
          title="Refresh Logs"
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300 hover:text-white transition cursor-pointer"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
        <button
          onClick={clearLogs}
          title="Clear Logs"
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-[11px] text-rose-300 transition cursor-pointer"
        >
          <Trash2 size={12} />
          Clear
        </button>
      </div>
      <div className="flex-1 overflow-y-auto no-scrollbar p-4 space-y-2">
        {logs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-slate-400 text-xs">
            No logs recorded yet.
          </div>
        ) : (
          logs.map((log) => (
            <div
              key={log.id}
              className={`p-3 rounded-2xl border transition ${
                log.level === "error"
                  ? "bg-rose-500/10 border-rose-500/20"
                  : log.level === "warn"
                  ? "bg-amber-500/10 border-amber-500/20"
                  : "bg-white/5 border-white/10"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      log.level === "error"
                        ? "bg-rose-400"
                        : log.level === "warn"
                        ? "bg-amber-400"
                        : "bg-emerald-400"
                    }`}
                  />
                  <span className="text-[11px] font-semibold text-indigo-300">{log.source}</span>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">{log.time}</span>
              </div>
              <p className="text-xs text-slate-200 break-words">{log.message}</p>
            </div>
          ))
        )}
      </div>
    </GlassPanel>
  );
}
