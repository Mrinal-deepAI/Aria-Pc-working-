export type AssistantStatus =
  | 'OFFLINE'
  | 'ONLINE'
  | 'LISTENING'
  | 'PROCESSING'
  | 'EXECUTING'
  | 'SPEAKING'
  | 'TASK_COMPLETED'
  | 'WAITING_FOR_APPROVAL'
  | 'PAUSED'
  | 'ERROR';

export type TaskStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'FAILED'
  | 'WAITING_FOR_APPROVAL';

export interface TaskItem {
  id: string;
  runId: string;
  orderIndex: number;
  name: string;
  description: string;
  status: TaskStatus;
  progress: number; // 0-100
  startTime: string | null;
  completionTime: string | null;
  result: string | null;
}

export interface TaskRun {
  id: string;
  userCommand: string;
  understoodIntent: string;
  currentAction: string;
  activeApplication: string | null;
  overallProgress: number;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'PAUSED' | 'STOPPED';
  createdAt: string;
  completedAt: string | null;
  summary: string | null;
  generatedFiles: string[];
  tasks: TaskItem[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'aria' | 'system';
  content: string;
  timestamp: string;
  runId?: string;
  completedActions?: string[];
  generatedFiles?: string[];
  isError?: boolean;
}

export interface ApprovalRequest {
  id: string;
  runId: string;
  toolName: string;
  category: string;
  title: string;
  description: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface RunningApp {
  pid: number;
  name: string;
  title: string;
}

export interface SystemStats {
  cpuUsage: number; // 0-100
  ramUsedGb: number;
  ramTotalGb: number;
  ramUsagePercent: number;
  internetConnected: boolean;
  runningApps: RunningApp[];
  timestamp: string;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  level: 'INFO' | 'ACTION' | 'APPROVAL' | 'WARN' | 'ERROR';
  toolName: string | null;
  message: string;
  details?: string | null;
}

export interface ToolPermission {
  toolName: string;
  category: string;
  description: string;
  requiresConfirmation: boolean;
  enabled: boolean;
}

export interface ConfigStatus {
  configured: boolean;
  maskedKey: string | null;
  model: string;
  port: number;
}

// WebSocket message envelopes
export type ServerWsEvent =
  | { type: 'STATUS_UPDATE'; status: AssistantStatus; detail?: string }
  | { type: 'SYSTEM_STATS'; stats: SystemStats }
  | { type: 'CHAT_MESSAGE'; message: ChatMessage }
  | { type: 'TASK_RUN_UPDATE'; run: TaskRun }
  | { type: 'APPROVAL_REQUEST'; request: ApprovalRequest }
  | { type: 'APPROVAL_RESOLVED'; requestId: string; approved: boolean }
  | { type: 'ACTIVITY_LOG'; log: ActivityLog }
  | { type: 'SPEAK_TEXT'; text: string; lang?: 'en' | 'bn' | 'auto' }
  | { type: 'ERROR'; message: string };

export type ClientWsEvent =
  | { type: 'USER_COMMAND'; text: string; language?: string }
  | { type: 'APPROVAL_RESPONSE'; requestId: string; approved: boolean }
  | { type: 'CONTROL_ACTION'; action: 'STOP' | 'PAUSE' | 'RESUME' }
  | { type: 'SET_VOICE_STATE'; state: 'LISTENING' | 'IDLE' | 'SPEAKING' };
