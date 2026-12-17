import React from "react";
import { Sun, Moon } from "lucide-react";
import { VoiceAuthenticator } from "./VoiceAuthenticator";

interface SidebarProps {
  className?: string;
  isDarkTheme?: boolean;
  onToggleTheme?: () => void;
  children?: React.ReactNode;
}

export const Sidebar: React.FC<SidebarProps> = ({
  className = "",
  isDarkTheme = false,
  onToggleTheme,
  children,
}) => {
  return (
    <aside className={`pointer-events-auto w-[300px] h-full flex flex-col gap-2 pt-2 pb-4 px-5 bg-transparent overflow-y-auto no-scrollbar ${className}`}>
      
      {/* Top Section: Logo Card with Light/Dark Theme Toggle */}
      <div className="flex flex-col gap-1 p-4 rounded-3xl bg-white/5 backdrop-blur-[40px] border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.2)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative flex items-center justify-center w-10 h-10 overflow-hidden rounded-full border border-indigo-400/50 shadow-[0_0_15px_rgba(99,102,241,0.3)] shrink-0">
              <img src="/aria-logo.png" alt="Aria Logo" className="w-full h-full object-cover" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold text-indigo-400 tracking-wide">Aria</h1>
              <p className="text-[10px] text-slate-300 font-medium tracking-wide truncate">Your AI Assistant</p>
            </div>
          </div>

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              title={isDarkTheme ? "Switch to Light Glass Theme" : "Switch to Dark Glass Theme"}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[10px] font-semibold transition-all cursor-pointer shrink-0 ${
                isDarkTheme
                  ? "bg-indigo-500/20 border-indigo-400/30 text-indigo-300 hover:bg-indigo-500/30"
                  : "bg-amber-400/15 border-amber-300/30 text-amber-200 hover:bg-amber-400/25"
              }`}
            >
              {isDarkTheme ? <Moon size={13} /> : <Sun size={13} />}
              <span>{isDarkTheme ? "Dark" : "Light"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Stacked Panels Directly Below Logo Card */}
      {children}

      {/* Hidden Voice Authenticator */}
      <VoiceAuthenticator />

    </aside>
  );
};
