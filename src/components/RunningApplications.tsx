import React, { useEffect, useState, useCallback } from "react";
import { AppWindow, RefreshCw } from "lucide-react";
import { motion } from "motion/react";

interface RunningApp {
  name: string;
  title: string;
  pid: number;
}

export const RunningApplications: React.FC = () => {
  const [apps, setApps] = useState<RunningApp[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const fetchApps = useCallback(async () => {
    try {
      const res = await fetch("/api/running-apps");
      if (res.ok) {
        const data = await res.json();
        setApps(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error("[RunningApplications] Failed to fetch running apps:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchApps();
    const interval = setInterval(fetchApps, 12000);
    return () => clearInterval(interval);
  }, [fetchApps]);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.85, x: -50 }}
      animate={{ opacity: 1, scale: 1, x: 0 }}
      className="w-full p-4 rounded-3xl bg-white/5 backdrop-blur-[40px] border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.2)] flex flex-col gap-3 overflow-hidden shrink-0"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,1)] animate-pulse" />
          <span className="text-[11px] font-medium text-slate-200">Running Applications</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium text-slate-400">{apps.length}</span>
          <button
            type="button"
            onClick={fetchApps}
            title="Refresh Running Applications"
            className="p-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition cursor-pointer"
          >
            <RefreshCw size={10} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Applications List */}
      <div className="w-full max-h-36 overflow-y-auto no-scrollbar rounded-2xl bg-black/20 border border-white/5 shadow-inner p-2 flex flex-col gap-1.5">
        {loading && apps.length === 0 ? (
          <div className="py-4 flex items-center justify-center text-[10px] text-slate-400">
            Scanning running apps...
          </div>
        ) : apps.length === 0 ? (
          <div className="py-4 flex flex-col items-center justify-center gap-1 text-slate-400">
            <AppWindow size={18} className="opacity-50" />
            <span className="text-[10px] font-medium">No active applications</span>
          </div>
        ) : (
          apps.map((app, idx) => (
            <div
              key={`${app.name}-${app.pid}-${idx}`}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/5 hover:bg-white/10 transition"
            >
              <AppWindow size={12} className="text-emerald-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium text-slate-200 truncate">{app.name}</p>
                {app.title && app.title !== app.name && (
                  <p className="text-[9px] text-slate-400 truncate">{app.title}</p>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </motion.div>
  );
};
