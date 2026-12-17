import React from "react";
import { CheckCircle2, Circle, Loader2, AlertCircle, X } from "lucide-react";
import { motion } from "motion/react";

export interface ActivityStep {
  id: string;
  label: string;
  status: "pending" | "in_progress" | "done" | "failed";
}

interface TaskActivityProps {
  title: string;
  steps: ActivityStep[];
  onClose?: () => void;
}

export const TaskActivity: React.FC<TaskActivityProps> = ({ title, steps, onClose }) => {
  const doneCount = steps.filter((s) => s.status === "done").length;
  const isWorking = steps.some((s) => s.status === "in_progress" || s.status === "pending");

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.85, x: -50 }}
      animate={{ opacity: 1, scale: 1, x: 0 }}
      exit={{ opacity: 0, scale: 0.85, x: -50 }}
      className="w-full p-4 rounded-3xl bg-white/5 backdrop-blur-[40px] border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.2)] flex flex-col gap-3 overflow-hidden shrink-0"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isWorking
                ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,1)] animate-pulse"
                : "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,1)]"
            }`}
          />
          <span className="text-[11px] font-medium text-slate-200">Task Activity</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium text-slate-400">
            {doneCount}/{steps.length}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Back to Running Applications"
              className="p-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition cursor-pointer"
            >
              <X size={10} />
            </button>
          )}
        </div>
      </div>

      {/* Current Work Title */}
      {title && (
        <p className="text-[10px] text-slate-300 px-1 truncate">
          {title}
        </p>
      )}

      {/* Steps List */}
      <div className="w-full max-h-36 overflow-y-auto no-scrollbar rounded-2xl bg-black/20 border border-white/5 shadow-inner p-2 flex flex-col gap-1.5">
        {steps.map((step) => (
          <div
            key={step.id}
            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition ${
              step.status === "in_progress"
                ? "bg-amber-500/10 border-amber-500/20"
                : step.status === "done"
                ? "bg-emerald-500/10 border-emerald-500/20"
                : step.status === "failed"
                ? "bg-rose-500/10 border-rose-500/20"
                : "bg-white/5 border-white/5"
            }`}
          >
            {step.status === "in_progress" ? (
              <Loader2 size={12} className="text-amber-400 animate-spin shrink-0" />
            ) : step.status === "done" ? (
              <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
            ) : step.status === "failed" ? (
              <AlertCircle size={12} className="text-rose-400 shrink-0" />
            ) : (
              <Circle size={12} className="text-slate-500 shrink-0" />
            )}
            <span
              className={`text-[11px] truncate flex-1 ${
                step.status === "done"
                  ? "text-slate-300"
                  : step.status === "in_progress"
                  ? "text-amber-200 font-medium"
                  : "text-slate-400"
              }`}
            >
              {step.label}
            </span>
            <span
              className={`text-[9px] font-medium shrink-0 ${
                step.status === "in_progress"
                  ? "text-amber-300"
                  : step.status === "done"
                  ? "text-emerald-300"
                  : step.status === "failed"
                  ? "text-rose-300"
                  : "text-slate-500"
              }`}
            >
              {step.status === "in_progress"
                ? "Doing"
                : step.status === "done"
                ? "Done"
                : step.status === "failed"
                ? "Failed"
                : "Pending"}
            </span>
          </div>
        ))}
      </div>
    </motion.div>
  );
};
