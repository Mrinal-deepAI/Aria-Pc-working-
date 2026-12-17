import { useState } from 'react';
import { KeyRound, ShieldCheck, CheckCircle2, AlertCircle, Loader2, X, Lock } from 'lucide-react';
import type { ConfigStatus, ToolPermission } from '../../shared/types';

interface SetupModalProps {
  isOpen: boolean;
  isFirstLaunch: boolean;
  config: ConfigStatus | null;
  permissions: ToolPermission[];
  onClose: () => void;
  onSavedConfig: (config: ConfigStatus) => void;
  onUpdatePermission: (toolName: string, requiresConfirmation: boolean, enabled: boolean) => void;
}

export function SetupModal({
  isOpen,
  isFirstLaunch,
  config,
  permissions,
  onClose,
  onSavedConfig,
  onUpdatePermission,
}: SetupModalProps) {
  const [tab, setTab] = useState<'api' | 'permissions'>('api');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(config?.model || 'gemini-3.5-flash-lite');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const res = await fetch('/api/config/apikey', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey, model }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Failed to validate API key.');
      } else {
        setSuccess('Connected to Google Gemini API! Key saved securely in local .env.');
        setApiKey('');
        onSavedConfig(data.config);
        if (isFirstLaunch) {
          setTimeout(() => onClose(), 900);
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="glass-panel rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden border border-cyan-400/30">
        <div className="flex items-center justify-between px-6 py-4 border-b border-cyan-500/15">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center">
              <KeyRound className="w-4 h-4 text-cyan-300" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white">
                {isFirstLaunch ? 'Welcome to ARIA — Initial Setup' : 'ARIA Settings & Security'}
              </h2>
              <p className="text-xs text-slate-400">
                {isFirstLaunch
                  ? 'Connect your Google Gemini API key to activate ARIA.'
                  : 'Manage API configuration and tool execution permissions.'}
              </p>
            </div>
          </div>
          {!isFirstLaunch && (
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {!isFirstLaunch && (
          <div className="flex gap-2 px-6 pt-3 border-b border-slate-800/80">
            <button
              onClick={() => setTab('api')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'api' ? 'border-cyan-400 text-cyan-300' : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Gemini API Configuration
            </button>
            <button
              onClick={() => setTab('permissions')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'permissions' ? 'border-cyan-400 text-cyan-300' : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Tool Permissions ({permissions.length})
            </button>
          </div>
        )}

        <div className="p-6 overflow-y-auto flex-1">
          {tab === 'api' ? (
            <form onSubmit={handleSaveKey} className="space-y-4">
              {config?.configured && (
                <div className="flex items-center gap-2 text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-xl px-3.5 py-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Active Key: <code className="font-mono">{config.maskedKey}</code> • Model: <code className="font-mono">{config.model}</code>
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Google Gemini API Key (Google AI Studio)
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={config?.configured ? 'Enter new API key to replace existing...' : 'AIzaSy...'}
                  required
                  className="w-full bg-slate-900/90 border border-slate-700 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none font-mono"
                />
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-1.5">
                  <Lock className="w-3 h-3 text-cyan-400" />
                  Stored securely in local <code className="text-cyan-300">.env</code> on your computer. Never exposed to browser storage.
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Gemini Model</label>
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full bg-slate-900/90 border border-slate-700 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                >
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recommended — Fast & Reliable)</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                  <option value="gemini-3.8-flash">gemini-3.8-flash</option>
                  <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                </select>
              </div>

              {error && (
                <div className="flex items-start gap-2 text-xs bg-red-500/10 border border-red-500/30 text-red-300 rounded-xl p-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {success && (
                <div className="flex items-start gap-2 text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-xl p-3">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{success}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                {!isFirstLaunch && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white shadow-lg shadow-cyan-500/20 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  {saving ? 'Validating & Connecting...' : 'Save & Connect to Gemini'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5">
              <p className="text-xs text-slate-400 mb-3">
                Control which automation tools ARIA can use and whether they require explicit confirmation before executing.
              </p>
              {permissions.map((perm) => (
                <div
                  key={perm.toolName}
                  className="glass-card rounded-xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-cyan-300">{perm.toolName}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        {perm.category}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">{perm.description}</div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0 text-xs">
                    <label className="flex items-center gap-1.5 cursor-pointer text-amber-300">
                      <input
                        type="checkbox"
                        checked={perm.requiresConfirmation}
                        onChange={(e) => onUpdatePermission(perm.toolName, e.target.checked, perm.enabled)}
                        className="accent-amber-400"
                      />
                      Confirm
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer text-emerald-300">
                      <input
                        type="checkbox"
                        checked={perm.enabled}
                        onChange={(e) => onUpdatePermission(perm.toolName, perm.requiresConfirmation, e.target.checked)}
                        className="accent-emerald-400"
                      />
                      Enabled
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
