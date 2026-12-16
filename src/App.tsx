import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Send,
  Square,
  Pause,
  Play,
  Volume2,
  VolumeX,
  Settings,
  Terminal,
  ShieldAlert,
  Check,
  X,
  FolderOpen,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import type {
  ActivityLog,
  ApprovalRequest,
  AssistantStatus,
  ChatMessage,
  ConfigStatus,
  ServerWsEvent,
  SystemStats,
  TaskRun,
  ToolPermission,
} from '../shared/types';
import { AriaOrb } from './components/AriaOrb';
import { SystemMonitorPanel } from './components/SystemMonitorPanel';
import { TaskActivityPanel } from './components/TaskActivityPanel';
import { SetupModal } from './components/SetupModal';
import { ActivityLogsDrawer } from './components/ActivityLogsDrawer';

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> & { [index: number]: { isFinal: boolean; [index: number]: { transcript: string } } } }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function App() {
  const [status, setStatus] = useState<AssistantStatus>('OFFLINE');
  const [statusDetail, setStatusDetail] = useState<string | undefined>();
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeRun, setActiveRun] = useState<TaskRun | null>(null);
  const [taskHistory, setTaskHistory] = useState<TaskRun[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [permissions, setPermissions] = useState<ToolPermission[]>([]);
  const [pendingApproval, setPendingApproval] = useState<ApprovalRequest | null>(null);

  const [inputText, setInputText] = useState('');
  const [voiceLang, setVoiceLang] = useState<'en-US' | 'bn-BD' | 'en-IN'>('en-US');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);

  const [setupOpen, setSetupOpen] = useState(false);
  const [isFirstLaunch, setIsFirstLaunch] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const wakeRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const isListeningRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const speakText = useCallback(
    (text: string) => {
      if (!ttsEnabled || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const cleaned = text.replace(/[*_`#]/g, '').slice(0, 700);
      const utterance = new SpeechSynthesisUtterance(cleaned);
      const hasBengali = /[\u0980-\u09FF]/.test(cleaned);
      utterance.lang = hasBengali ? 'bn-BD' : 'en-US';
      const voices = window.speechSynthesis.getVoices();
      const matchedVoice = voices.find((v) => v.lang.toLowerCase().startsWith(hasBengali ? 'bn' : 'en'));
      if (matchedVoice) utterance.voice = matchedVoice;
      utterance.rate = 1.02;

      utterance.onstart = () => {
        isSpeakingRef.current = true;
        wsRef.current?.send(JSON.stringify({ type: 'SET_VOICE_STATE', state: 'SPEAKING' }));
      };
      utterance.onend = () => {
        isSpeakingRef.current = false;
        wsRef.current?.send(JSON.stringify({ type: 'SET_VOICE_STATE', state: 'IDLE' }));
      };
      window.speechSynthesis.speak(utterance);
    },
    [ttsEnabled]
  );

  // Load initial config, history, permissions
  useEffect(() => {
    Promise.all([
      fetch('/api/config').then((r) => r.json()),
      fetch('/api/history').then((r) => r.json()),
      fetch('/api/permissions').then((r) => r.json()),
    ])
      .then(([cfg, hist, perm]) => {
        setConfig(cfg);
        if (!cfg.configured) {
          setIsFirstLaunch(true);
          setSetupOpen(true);
        }
        setMessages(hist.messages || []);
        setTaskHistory(hist.taskRuns || []);
        setLogs(hist.activityLogs || []);
        setPermissions(perm.permissions || []);
      })
      .catch(() => {
        // handled by WS reconnect
      });
  }, []);

  // Connect WebSocket
  useEffect(() => {
    let closed = false;
    let timer: number | undefined;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/events`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const event = JSON.parse(ev.data) as ServerWsEvent;
          switch (event.type) {
            case 'STATUS_UPDATE':
              setStatus(event.status);
              setStatusDetail(event.detail);
              break;
            case 'SYSTEM_STATS':
              setStats(event.stats);
              break;
            case 'CHAT_MESSAGE':
              setMessages((prev) => [...prev, event.message]);
              break;
            case 'TASK_RUN_UPDATE':
              setActiveRun(event.run);
              setTaskHistory((prev) => {
                const idx = prev.findIndex((r) => r.id === event.run.id);
                if (idx >= 0) {
                  const copy = [...prev];
                  copy[idx] = event.run;
                  return copy;
                }
                return [event.run, ...prev];
              });
              break;
            case 'APPROVAL_REQUEST':
              setPendingApproval(event.request);
              break;
            case 'APPROVAL_RESOLVED':
              setPendingApproval(null);
              break;
            case 'ACTIVITY_LOG':
              setLogs((prev) => [event.log, ...prev].slice(0, 150));
              break;
            case 'SPEAK_TEXT':
              speakText(event.text);
              break;
            case 'ERROR':
              setStatus('ERROR');
              setStatusDetail(event.message);
              break;
          }
        } catch {
          // ignore malformed event
        }
      };

      ws.onclose = () => {
        if (!closed) {
          setStatus('OFFLINE');
          timer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [speakText]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, pendingApproval]);

  const sendCommand = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setInputText('');
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'USER_COMMAND', text: trimmed }));
    } else {
      fetch('/api/assistant/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed }),
      }).catch(() => {
        setStatus('ERROR');
        setStatusDetail('Unable to reach ARIA server');
      });
    }
  }, []);

  const stopAudioMonitor = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    stopAudioMonitor();
    isListeningRef.current = false;
    setIsListening(false);
    wsRef.current?.send(JSON.stringify({ type: 'SET_VOICE_STATE', state: 'IDLE' }));
  }, [stopAudioMonitor]);

  const playWakeChime = useCallback(() => {
    try {
      const ctx = new AudioContext();
      const now = ctx.currentTime;
      const playTone = (freq: number, start: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur);
      };
      playTone(587.33, now, 0.14);
      playTone(880, now + 0.11, 0.2);
      setTimeout(() => ctx.close().catch(() => {}), 450);
    } catch {
      // ignore audio context errors
    }
  }, []);

  const startListening = useCallback(async () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance; webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;

    if (!SpeechRec) {
      alert('Speech recognition is not supported in this browser. Please use Google Chrome.');
      return;
    }

    // Cancel any ongoing TTS
    window.speechSynthesis?.cancel();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setAudioLevel(Math.min(1, avg / 90));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Proceed even if audio analyser fails
    }

    const recognition = new SpeechRec();
    recognition.lang = voiceLang;
    recognition.continuous = false;
    recognition.interimResults = true;

    let finalTranscript = '';

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          finalTranscript += res[0].transcript;
        } else {
          interim += res[0].transcript;
        }
      }
      setInputText((finalTranscript + interim).trim());
    };

    recognition.onerror = () => {
      stopListening();
    };

    recognition.onend = () => {
      stopAudioMonitor();
      isListeningRef.current = false;
      setIsListening(false);
      wsRef.current?.send(JSON.stringify({ type: 'SET_VOICE_STATE', state: 'IDLE' }));
      if (finalTranscript.trim()) {
        sendCommand(finalTranscript.trim());
      }
    };

    recognitionRef.current = recognition;
    isListeningRef.current = true;
    setIsListening(true);
    wsRef.current?.send(JSON.stringify({ type: 'SET_VOICE_STATE', state: 'LISTENING' }));
    recognition.start();
  }, [voiceLang, sendCommand, stopListening, stopAudioMonitor]);

  // Always-on Wake-Word Detection ("ARIA" / "Hey ARIA" / "আরিয়া")
  useEffect(() => {
    if (!wakeWordEnabled || isListening) {
      try {
        wakeRecRef.current?.stop();
      } catch {
        // ignore
      }
      wakeRecRef.current = null;
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance; webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;

    if (!SpeechRec) return;

    let cancelled = false;
    const wakeRegex = /(?:^|\s)(?:hey|ok|hi|hello|ও|এই)?\s*(aria|arya|aarya|area|আরিয়া|আরিয়া|অ্যারিয়া)(?:[,!.\s]+(.*))?$/i;

    const startWakeListener = () => {
      if (cancelled || isListeningRef.current) return;
      const rec = new SpeechRec();
      rec.lang = voiceLang;
      rec.continuous = true;
      rec.interimResults = true;

      rec.onresult = (event) => {
        if (isSpeakingRef.current || isListeningRef.current) return;
        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = (res[0]?.transcript || '').trim();
          const match = transcript.match(wakeRegex);
          if (match) {
            const trailing = (match[2] || '').trim();
            if (trailing.length > 2 && res.isFinal) {
              // Wake word + command spoken together (e.g. "ARIA open notepad")
              playWakeChime();
              try { rec.stop(); } catch { /* ignore */ }
              sendCommand(trailing);
              return;
            }
            if (!trailing || res.isFinal) {
              // Wake word alone (e.g. "ARIA" / "Hey ARIA") -> wake up and listen!
              playWakeChime();
              try { rec.stop(); } catch { /* ignore */ }
              setTimeout(() => {
                if (!cancelled && !isListeningRef.current) {
                  startListening();
                }
              }, 180);
              return;
            }
          }
        }
      };

      rec.onerror = () => {
        // Silently recover on no-speech / network transient
      };

      rec.onend = () => {
        if (!cancelled && wakeWordEnabled && !isListeningRef.current) {
          setTimeout(startWakeListener, 350);
        }
      };

      wakeRecRef.current = rec;
      try {
        rec.start();
      } catch {
        // ignore already-started errors
      }
    };

    startWakeListener();
    return () => {
      cancelled = true;
      try {
        wakeRecRef.current?.stop();
      } catch {
        // ignore
      }
      wakeRecRef.current = null;
    };
  }, [wakeWordEnabled, isListening, voiceLang, playWakeChime, sendCommand, startListening]);

  const toggleListening = () => {
    if (isListening) stopListening();
    else startListening();
  };

  const handleControlAction = (action: 'STOP' | 'PAUSE' | 'RESUME') => {
    if (action === 'STOP') {
      window.speechSynthesis?.cancel();
      setPendingApproval(null);
    }
    wsRef.current?.send(JSON.stringify({ type: 'CONTROL_ACTION', action }));
  };

  const handleApproval = (approved: boolean) => {
    if (!pendingApproval) return;
    wsRef.current?.send(
      JSON.stringify({ type: 'APPROVAL_RESPONSE', requestId: pendingApproval.id, approved })
    );
    setPendingApproval(null);
  };

  const handleOpenFile = async (targetPath: string) => {
    await fetch('/api/open-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPath }),
    });
  };

  const handleAppControl = async (target: string, action: 'focus' | 'close' | 'minimize') => {
    await fetch('/api/app-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, action }),
    });
  };

  const handleUpdatePermission = async (toolName: string, requiresConfirmation: boolean, enabled: boolean) => {
    const res = await fetch('/api/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolName, requiresConfirmation, enabled }),
    });
    const data = await res.json();
    if (data.ok) setPermissions(data.permissions);
  };

  const isRunning = status === 'PROCESSING' || status === 'EXECUTING' || status === 'WAITING_FOR_APPROVAL' || status === 'PAUSED';

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden text-slate-100">
      {/* Top Header Bar */}
      <header className="glass-panel border-b border-cyan-500/20 px-5 py-3 flex items-center justify-between gap-4 shrink-0 z-10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-400 flex items-center justify-center shadow-lg shadow-cyan-500/25">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-lg font-bold tracking-wider text-white">ARIA</h1>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                Personal AI Operator
              </span>
            </div>
            <p className="text-[11px] text-slate-400 hidden sm:block">
              Your Personal AI, Your Computer, Your Commands
            </p>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2.5">
          {/* Wake Word Toggle */}
          <button
            onClick={() => setWakeWordEnabled((v) => !v)}
            title='Say "ARIA" or "Hey ARIA" anytime to wake up'
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all ${
              wakeWordEnabled
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200 shadow-sm shadow-cyan-500/25'
                : 'bg-slate-900/80 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${wakeWordEnabled ? 'bg-cyan-400 animate-pulse' : 'bg-slate-500'}`} />
            <span className="hidden sm:inline">{wakeWordEnabled ? 'Wake: "ARIA" ON' : 'Wake: OFF'}</span>
          </button>

          {/* Voice Language Selector */}
          <select
            value={voiceLang}
            onChange={(e) => setVoiceLang(e.target.value as 'en-US' | 'bn-BD' | 'en-IN')}
            title="Voice Recognition Language"
            className="bg-slate-900/90 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-400"
          >
            <option value="en-US">English (US)</option>
            <option value="en-IN">Banglish / EN-IN</option>
            <option value="bn-BD">বাংলা (Bengali)</option>
          </select>

          <button
            onClick={() => {
              setTtsEnabled((v) => !v);
              if (ttsEnabled) window.speechSynthesis?.cancel();
            }}
            title={ttsEnabled ? 'Mute ARIA Voice' : 'Enable ARIA Voice'}
            className={`p-2 rounded-lg border transition-colors ${
              ttsEnabled
                ? 'bg-cyan-500/15 border-cyan-400/30 text-cyan-300'
                : 'bg-slate-900/80 border-slate-700 text-slate-400'
            }`}
          >
            {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            onClick={() => setLogsOpen(true)}
            title="Security & Activity Logs"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900/80 border border-slate-700 hover:border-cyan-400/40 text-xs text-slate-300"
          >
            <Terminal className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden md:inline">Logs</span>
          </button>

          <button
            onClick={() => {
              setIsFirstLaunch(false);
              setSetupOpen(true);
            }}
            title="Settings & API Key"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900/80 border border-slate-700 hover:border-cyan-400/40 text-xs text-slate-300"
          >
            <Settings className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden md:inline">Settings</span>
          </button>
        </div>
      </header>

      {/* Main 3-Column Dashboard */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 min-h-0 overflow-hidden">
        {/* Left Column: System Monitor */}
        <section className="lg:col-span-3 min-h-0 hidden lg:block">
          <SystemMonitorPanel stats={stats} onAppControl={handleAppControl} />
        </section>

        {/* Center Column: Central AI Interface & Conversation */}
        <section className="lg:col-span-5 flex flex-col gap-3 min-h-0">
          {/* Central Orb Card */}
          <div className="glass-panel rounded-2xl px-4 py-2 shrink-0">
            <AriaOrb
              status={status}
              audioLevel={audioLevel}
              statusDetail={statusDetail}
              onOrbClick={toggleListening}
            />

            {/* Execution Controls Bar (Pause/Resume/Emergency Stop) */}
            {isRunning && (
              <div className="flex items-center justify-center gap-2 pb-2 pt-1">
                {status === 'PAUSED' ? (
                  <button
                    onClick={() => handleControlAction('RESUME')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-medium hover:bg-emerald-500/30"
                  >
                    <Play className="w-3.5 h-3.5" /> Resume
                  </button>
                ) : (
                  <button
                    onClick={() => handleControlAction('PAUSE')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-medium hover:bg-amber-500/30"
                  >
                    <Pause className="w-3.5 h-3.5" /> Pause
                  </button>
                )}
                <button
                  onClick={() => handleControlAction('STOP')}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-500/25 border border-red-400/50 text-red-200 text-xs font-semibold hover:bg-red-500/40"
                >
                  <Square className="w-3.5 h-3.5 fill-current" /> Emergency Stop
                </button>
              </div>
            )}
          </div>

          {/* Conversation & Approval Panel */}
          <div className="glass-panel rounded-2xl flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 && (
                <div className="text-center py-8 px-4 space-y-3">
                  <div className="text-sm font-medium text-cyan-200">
                    ARIA is ready for your commands
                  </div>
                  <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                    Click the microphone or type below. Try commands in English, বাংলা, or Banglish:
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    {[
                      'Open Google Chrome',
                      'Create a new folder on my Desktop',
                      'Research top 5 AI tools and save a report on Desktop',
                      'Open my Downloads folder',
                    ].map((sample) => (
                      <button
                        key={sample}
                        onClick={() => sendCommand(sample)}
                        className="text-[11px] glass-card hover:border-cyan-400/50 text-cyan-200 px-3 py-1.5 rounded-full transition-colors"
                      >
                        "{sample}"
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-gradient-to-r from-blue-600/80 to-cyan-600/80 text-white border border-cyan-400/30'
                        : msg.isError
                          ? 'bg-red-950/60 border border-red-500/40 text-red-200'
                          : 'glass-card text-slate-100'
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{msg.content}</div>

                    {msg.completedActions && msg.completedActions.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-slate-700/60 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">
                          Completed Actions
                        </div>
                        {msg.completedActions.map((act, i) => (
                          <div key={i} className="flex items-start gap-1.5 text-[11px] text-slate-300">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span>{act}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.generatedFiles && msg.generatedFiles.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {msg.generatedFiles.map((f) => (
                          <button
                            key={f}
                            onClick={() => handleOpenFile(f)}
                            className="flex items-center gap-1.5 text-[11px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 px-2.5 py-1 rounded-lg transition-colors"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            Open File
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 mt-1 px-1">
                    {msg.role === 'user' ? 'You' : 'ARIA'} • {new Date(msg.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}

              {/* Interactive Approval Request Card */}
              {pendingApproval && (
                <div className="rounded-2xl p-4 bg-amber-950/50 border border-amber-400/50 space-y-2.5">
                  <div className="flex items-center gap-2 text-amber-300 font-semibold text-xs">
                    <ShieldAlert className="w-4 h-4" />
                    <span>Permission Required: {pendingApproval.title}</span>
                  </div>
                  <p className="text-xs text-slate-200">{pendingApproval.description}</p>
                  <pre className="text-[11px] font-mono bg-black/40 p-2 rounded-lg text-amber-100/90 overflow-x-auto">
                    {JSON.stringify(pendingApproval.details, null, 2)}
                  </pre>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => handleApproval(true)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                    >
                      <Check className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      onClick={() => handleApproval(false)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-500 text-white text-xs font-semibold"
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>

            {/* Command Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendCommand(inputText);
              }}
              className="p-3 border-t border-cyan-500/15 bg-slate-950/50 flex items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleListening}
                title={isListening ? 'Stop Listening' : 'Speak Command'}
                className={`p-2.5 rounded-xl transition-all shrink-0 ${
                  isListening
                    ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/40 animate-pulse'
                    : 'bg-slate-900 border border-slate-700 hover:border-cyan-400 text-cyan-300'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Type a command or click the mic to speak..."
                className="flex-1 bg-slate-900/90 border border-slate-700/80 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none"
              />

              {isRunning ? (
                <button
                  type="button"
                  onClick={() => handleControlAction('STOP')}
                  title="Stop Execution"
                  className="p-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white shrink-0"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!inputText.trim()}
                  title="Send Command"
                  className="p-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white disabled:opacity-40 shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </form>
          </div>
        </section>

        {/* Right Column: Task Activity */}
        <section className="lg:col-span-4 min-h-0 hidden lg:block">
          <TaskActivityPanel activeRun={activeRun} history={taskHistory} onOpenFile={handleOpenFile} />
        </section>
      </main>

      {/* Modals & Drawers */}
      <SetupModal
        isOpen={setupOpen}
        isFirstLaunch={isFirstLaunch}
        config={config}
        permissions={permissions}
        onClose={() => setSetupOpen(false)}
        onSavedConfig={(cfg) => {
          setConfig(cfg);
          setIsFirstLaunch(false);
        }}
        onUpdatePermission={handleUpdatePermission}
      />

      <ActivityLogsDrawer isOpen={logsOpen} logs={logs} onClose={() => setLogsOpen(false)} />
    </div>
  );
}
