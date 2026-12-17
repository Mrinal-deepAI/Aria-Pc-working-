import React, { useEffect, useState, useCallback } from "react";
import { GlassPanel } from "./GlassPanel";
import { ShieldCheck, Mic, Video, Monitor, Bell, Brain, FolderOpen, AppWindow, RefreshCw } from "lucide-react";

interface PermissionItem {
  id: string;
  name: string;
  description: string;
  status: "Granted" | "Active" | "Prompt" | "Denied";
  icon: React.ReactNode;
}

interface PermissionsDashboardProps {
  key?: React.Key;
  isOpen: boolean;
  onClose: () => void;
  themeColor: string;
  isCameraSharing?: boolean;
  isScreenSharing?: boolean;
}

interface BackendPermission {
  toolName: string;
  requiresConfirmation: boolean;
  enabled: boolean;
}

export function PermissionsDashboard({
  isOpen,
  onClose,
  themeColor,
  isCameraSharing = false,
  isScreenSharing = false,
}: PermissionsDashboardProps) {
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [backendPerms, setBackendPerms] = useState<BackendPermission[]>([]);

  const checkPermissions = useCallback(async () => {
    const queryBrowserPerm = async (name: PermissionName): Promise<"Granted" | "Prompt" | "Denied"> => {
      try {
        if (navigator.permissions && navigator.permissions.query) {
          const res = await navigator.permissions.query({ name });
          if (res.state === "granted") return "Granted";
          if (res.state === "denied") return "Denied";
          return "Prompt";
        }
      } catch {
        // Fallback if browser doesn't support querying this permission
      }
      return "Prompt";
    };

    const [micStatus, camStatus] = await Promise.all([
      queryBrowserPerm("microphone" as PermissionName),
      queryBrowserPerm("camera" as PermissionName),
    ]);

    const notifStatus: "Granted" | "Prompt" | "Denied" =
      typeof Notification !== "undefined"
        ? Notification.permission === "granted"
          ? "Granted"
          : Notification.permission === "denied"
          ? "Denied"
          : "Prompt"
        : "Prompt";

    setPermissions([
      {
        id: "mic",
        name: "Microphone",
        description: "Voice calls & speech recognition",
        status: micStatus,
        icon: <Mic size={16} className="text-indigo-400" />,
      },
      {
        id: "camera",
        name: "Camera Vision",
        description: "Live video feed for Aria",
        status: isCameraSharing ? "Active" : camStatus,
        icon: <Video size={16} className="text-fuchsia-400" />,
      },
      {
        id: "screen",
        name: "Screen Share",
        description: "Desktop & window capture",
        status: isScreenSharing ? "Active" : "Prompt",
        icon: <Monitor size={16} className="text-cyan-400" />,
      },
      {
        id: "notifications",
        name: "Notifications",
        description: "Reminders & task alerts",
        status: notifStatus,
        icon: <Bell size={16} className="text-amber-400" />,
      },
      {
        id: "memory",
        name: "Memory & Notepad",
        description: "Firebase Firestore & RTDB sync",
        status: "Granted",
        icon: <Brain size={16} className="text-emerald-400" />,
      },
      {
        id: "files",
        name: "Project Files",
        description: "Read workspace file directory",
        status: "Granted",
        icon: <FolderOpen size={16} className="text-sky-400" />,
      },
      {
        id: "apps",
        name: "Running Applications",
        description: "Monitor active system processes",
        status: "Granted",
        icon: <AppWindow size={16} className="text-emerald-400" />,
      },
    ]);

    try {
      const res = await fetch("/api/backend-permissions");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.permissions)) {
          setBackendPerms(data.permissions);
        }
      }
    } catch {
      // Backend permissions optional if backend offline
    }
  }, [isCameraSharing, isScreenSharing]);

  const toggleBackendPerm = async (perm: BackendPermission) => {
    try {
      const res = await fetch("/api/backend-permissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolName: perm.toolName,
          requiresConfirmation: perm.requiresConfirmation,
          enabled: !perm.enabled,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.permissions)) setBackendPerms(data.permissions);
      }
    } catch (e) {
      console.error("Failed to update permission:", e);
    }
  };

  useEffect(() => {
    if (isOpen) {
      checkPermissions();
    }
  }, [isOpen, checkPermissions]);

  if (!isOpen) return null;

  const grantedCount = permissions.filter((p) => p.status === "Granted" || p.status === "Active").length;

  return (
    <GlassPanel
      title="Total Permission"
      subtitle={`${grantedCount} of ${permissions.length} active or granted`}
      icon={ShieldCheck}
      themeColor={themeColor}
      onClose={onClose}
    >
      <div className="flex items-center justify-end px-4 pt-3">
        <button
          onClick={checkPermissions}
          title="Refresh Permissions"
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300 hover:text-white transition cursor-pointer"
        >
          <RefreshCw size={12} />
          Refresh
        </button>
      </div>
      <div className="flex-1 overflow-y-auto no-scrollbar p-4 space-y-2.5">
        {permissions.map((perm) => (
          <div
            key={perm.id}
            className="flex items-center gap-3 p-3 rounded-2xl bg-white/5 border border-white/10 hover:bg-white/10 transition"
          >
            <div className="p-2 rounded-xl bg-black/25 border border-white/5 shrink-0">
              {perm.icon}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-100 truncate">{perm.name}</p>
              <p className="text-[10px] text-slate-400 truncate">{perm.description}</p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border shrink-0 ${
                perm.status === "Active"
                  ? "bg-cyan-500/20 border-cyan-500/30 text-cyan-300"
                  : perm.status === "Granted"
                  ? "bg-emerald-500/20 border-emerald-500/30 text-emerald-300"
                  : perm.status === "Denied"
                  ? "bg-rose-500/20 border-rose-500/30 text-rose-300"
                  : "bg-amber-500/20 border-amber-500/30 text-amber-300"
              }`}
            >
              {perm.status}
            </span>
          </div>
        ))}

        {backendPerms.length > 0 && (
          <div className="pt-2 space-y-2">
            <p className="text-[10px] font-mono uppercase tracking-widest text-slate-400 px-1">
              Aria Backend Control Permissions ({backendPerms.filter((b) => b.enabled).length}/{backendPerms.length})
            </p>
            {backendPerms.map((bp) => (
              <div
                key={bp.toolName}
                className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-white/5 border border-white/10"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-200 truncate">{bp.toolName}</p>
                  <p className="text-[9px] text-slate-400">
                    {bp.requiresConfirmation ? "Requires confirmation" : "Auto-allowed"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleBackendPerm(bp)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer shrink-0 ${
                    bp.enabled
                      ? "bg-emerald-500/20 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/30"
                      : "bg-rose-500/20 border-rose-500/30 text-rose-300 hover:bg-rose-500/30"
                  }`}
                >
                  {bp.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </GlassPanel>
  );
}
