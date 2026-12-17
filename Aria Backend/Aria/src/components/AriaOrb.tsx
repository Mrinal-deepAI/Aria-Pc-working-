import { motion } from 'framer-motion';
import type { AssistantStatus } from '../../shared/types';

interface AriaOrbProps {
  status: AssistantStatus;
  audioLevel: number; // 0 to 1
  statusDetail?: string;
  onOrbClick: () => void;
}

const STATUS_COLORS: Record<AssistantStatus, { glow: string; ring: string; label: string; dot: string }> = {
  OFFLINE: { glow: 'rgba(100,116,139,0.25)', ring: 'border-slate-500/40', label: 'Offline', dot: 'bg-slate-400' },
  ONLINE: { glow: 'rgba(6,182,212,0.35)', ring: 'border-cyan-400/50', label: 'Ready', dot: 'bg-cyan-400' },
  LISTENING: { glow: 'rgba(34,211,238,0.6)', ring: 'border-cyan-300', label: 'Listening...', dot: 'bg-cyan-300' },
  PROCESSING: { glow: 'rgba(59,130,246,0.55)', ring: 'border-blue-400', label: 'Thinking...', dot: 'bg-blue-400' },
  EXECUTING: { glow: 'rgba(56,189,248,0.6)', ring: 'border-sky-400', label: 'Executing...', dot: 'bg-sky-400' },
  SPEAKING: { glow: 'rgba(16,185,129,0.5)', ring: 'border-emerald-400', label: 'Speaking...', dot: 'bg-emerald-400' },
  TASK_COMPLETED: { glow: 'rgba(16,185,129,0.45)', ring: 'border-emerald-400/70', label: 'Task Completed', dot: 'bg-emerald-400' },
  WAITING_FOR_APPROVAL: { glow: 'rgba(245,158,11,0.55)', ring: 'border-amber-400', label: 'Awaiting Approval', dot: 'bg-amber-400' },
  PAUSED: { glow: 'rgba(245,158,11,0.4)', ring: 'border-amber-400/60', label: 'Paused', dot: 'bg-amber-400' },
  ERROR: { glow: 'rgba(239,68,68,0.55)', ring: 'border-red-400', label: 'Error', dot: 'bg-red-400' },
};

export function AriaOrb({ status, audioLevel, statusDetail, onOrbClick }: AriaOrbProps) {
  const theme = STATUS_COLORS[status] || STATUS_COLORS.ONLINE;
  const isListening = status === 'LISTENING';
  const isActive = status === 'PROCESSING' || status === 'EXECUTING' || status === 'SPEAKING';
  const dynamicScale = isListening ? 1 + audioLevel * 0.25 : isActive ? 1.06 : 1;

  // Generate 28 waveform bars
  const bars = Array.from({ length: 28 }, (_, i) => {
    const centerWeight = 1 - Math.abs(i - 13.5) / 14;
    const height = isListening
      ? Math.max(6, Math.min(44, 8 + audioLevel * 42 * centerWeight + Math.sin(i * 0.8 + audioLevel * 10) * 6))
      : status === 'SPEAKING'
        ? Math.max(6, 10 + Math.abs(Math.sin(Date.now() / 180 + i * 0.6)) * 22 * centerWeight)
        : isActive
          ? Math.max(5, 8 + centerWeight * 10)
          : 4;
    return height;
  });

  return (
    <div className="flex flex-col items-center justify-center py-3 select-none">
      <div className="relative flex items-center justify-center w-44 h-44 cursor-pointer" onClick={onOrbClick} title="Click to toggle voice listening">
        {/* Outer ambient glow */}
        <motion.div
          animate={{ scale: [1, 1.12, 1], opacity: [0.45, 0.75, 0.45] }}
          transition={{ duration: isActive || isListening ? 1.6 : 3.5, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute inset-0 rounded-full blur-2xl"
          style={{ background: theme.glow }}
        />

        {/* Rotating orbital ring 1 */}
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: isActive ? 4 : 14, repeat: Infinity, ease: 'linear' }}
          className={`absolute inset-2 rounded-full border border-dashed ${theme.ring} opacity-60`}
        />

        {/* Rotating orbital ring 2 */}
        <motion.div
          animate={{ rotate: -360 }}
          transition={{ duration: isActive ? 6 : 20, repeat: Infinity, ease: 'linear' }}
          className="absolute inset-5 rounded-full border border-blue-500/30"
        />

        {/* Core AI Orb */}
        <motion.div
          animate={{ scale: dynamicScale }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          className="relative w-28 h-28 rounded-full flex items-center justify-center shadow-2xl border border-cyan-300/40"
          style={{
            background:
              'radial-gradient(circle at 35% 30%, rgba(103,232,249,0.9), rgba(37,99,235,0.85) 55%, rgba(10,17,40,0.98) 100%)',
            boxShadow: `0 0 36px ${theme.glow}, inset 0 0 20px rgba(255,255,255,0.25)`,
          }}
        >
          <div className="text-center">
            <div className="font-display text-lg font-bold tracking-[0.22em] text-white drop-shadow">ARIA</div>
            <div className="text-[10px] uppercase tracking-widest text-cyan-100/80 mt-0.5">
              {isListening ? 'Speak Now' : 'AI Core'}
            </div>
          </div>
        </motion.div>
      </div>

      {/* Live Voice Activity Waveform */}
      <div className="flex items-center justify-center gap-1 h-12 mt-1 px-4">
        {bars.map((h, idx) => (
          <motion.div
            key={idx}
            animate={{ height: h }}
            transition={{ duration: 0.12 }}
            className={`w-1 rounded-full ${
              isListening
                ? 'bg-gradient-to-t from-blue-500 to-cyan-300'
                : status === 'SPEAKING'
                  ? 'bg-gradient-to-t from-emerald-500 to-cyan-300'
                  : isActive
                    ? 'bg-blue-400/70'
                    : 'bg-slate-700/60'
            }`}
          />
        ))}
      </div>

      {/* Status label */}
      <div className="flex items-center gap-2 mt-1">
        <span className={`w-2 h-2 rounded-full ${theme.dot} ${isActive || isListening ? 'animate-ping' : ''}`} />
        <span className="text-xs font-medium tracking-wide text-cyan-200">{theme.label}</span>
        {statusDetail && (
          <span className="text-xs text-slate-400 truncate max-w-[240px]">— {statusDetail}</span>
        )}
      </div>
    </div>
  );
}
