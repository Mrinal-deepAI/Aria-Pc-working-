import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ActivityLog,
  ChatMessage,
  TaskItem,
  TaskRun,
  ToolPermission,
} from '../../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'aria.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    run_id TEXT,
    completed_actions TEXT,
    generated_files TEXT,
    is_error INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS task_runs (
    id TEXT PRIMARY KEY,
    user_command TEXT NOT NULL,
    understood_intent TEXT NOT NULL,
    current_action TEXT NOT NULL,
    active_application TEXT,
    overall_progress INTEGER DEFAULT 0,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    summary TEXT,
    generated_files TEXT DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    order_index INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER DEFAULT 0,
    start_time TEXT,
    completion_time TEXT,
    result TEXT,
    FOREIGN KEY(run_id) REFERENCES task_runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    level TEXT NOT NULL,
    tool_name TEXT,
    message TEXT NOT NULL,
    details TEXT
  );

  CREATE TABLE IF NOT EXISTS preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tool_permissions (
    tool_name TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    requires_confirmation INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1
  );
`);

// Seed default tool permissions if not already present
const DEFAULT_PERMISSIONS: ToolPermission[] = [
  { toolName: 'open_application', category: 'Application Control', description: 'Launch desktop applications', requiresConfirmation: false, enabled: true },
  { toolName: 'close_application', category: 'Application Control', description: 'Close running applications', requiresConfirmation: true, enabled: true },
  { toolName: 'window_control', category: 'Application Control', description: 'Focus, minimize, maximize, or switch windows', requiresConfirmation: false, enabled: true },
  { toolName: 'type_text', category: 'Input Automation', description: 'Type text into the active window', requiresConfirmation: false, enabled: true },
  { toolName: 'press_shortcut', category: 'Input Automation', description: 'Send keyboard shortcuts', requiresConfirmation: false, enabled: true },
  { toolName: 'mouse_click', category: 'Input Automation', description: 'Click at screen coordinates', requiresConfirmation: false, enabled: true },
  { toolName: 'scroll_screen', category: 'Input Automation', description: 'Scroll the active window or page', requiresConfirmation: false, enabled: true },
  { toolName: 'browser_open_url', category: 'Browser Automation', description: 'Open websites in Google Chrome', requiresConfirmation: false, enabled: true },
  { toolName: 'browser_google_search', category: 'Browser Automation', description: 'Search Google in Chrome', requiresConfirmation: false, enabled: true },
  { toolName: 'browser_read_page', category: 'Browser Automation', description: 'Read text and links from active webpage', requiresConfirmation: false, enabled: true },
  { toolName: 'browser_click', category: 'Browser Automation', description: 'Click elements on a webpage', requiresConfirmation: false, enabled: true },
  { toolName: 'browser_fill_form', category: 'Browser Automation', description: 'Fill and/or submit online forms', requiresConfirmation: true, enabled: true },
  { toolName: 'browser_upload_file', category: 'Browser Automation', description: 'Upload local files to a webpage', requiresConfirmation: true, enabled: true },
  { toolName: 'browser_manage_tabs', category: 'Browser Automation', description: 'List, switch, or close browser tabs', requiresConfirmation: false, enabled: true },
  { toolName: 'whatsapp_send_message', category: 'Messaging', description: 'Send WhatsApp messages to a contact', requiresConfirmation: true, enabled: true },
  { toolName: 'create_folder', category: 'File Management', description: 'Create folders on disk', requiresConfirmation: false, enabled: true },
  { toolName: 'create_file', category: 'File Management', description: 'Create or write files/reports', requiresConfirmation: false, enabled: true },
  { toolName: 'rename_file', category: 'File Management', description: 'Rename files or folders', requiresConfirmation: false, enabled: true },
  { toolName: 'move_file', category: 'File Management', description: 'Move files or folders', requiresConfirmation: false, enabled: true },
  { toolName: 'copy_file', category: 'File Management', description: 'Copy files or folders', requiresConfirmation: false, enabled: true },
  { toolName: 'delete_file', category: 'File Management', description: 'Delete files or folders', requiresConfirmation: true, enabled: true },
  { toolName: 'search_files', category: 'File Management', description: 'Search for files in user directories', requiresConfirmation: false, enabled: true },
  { toolName: 'read_file_content', category: 'File Management', description: 'Read supported text/document files', requiresConfirmation: false, enabled: true },
  { toolName: 'open_path_in_explorer', category: 'File Management', description: 'Open file or folder in Windows Explorer', requiresConfirmation: false, enabled: true },
];

const insertPermStmt = db.prepare(`
  INSERT OR IGNORE INTO tool_permissions (tool_name, category, description, requires_confirmation, enabled)
  VALUES (?, ?, ?, ?, ?)
`);
for (const p of DEFAULT_PERMISSIONS) {
  insertPermStmt.run(p.toolName, p.category, p.description, p.requiresConfirmation ? 1 : 0, p.enabled ? 1 : 0);
}

export function saveMessage(msg: ChatMessage): void {
  db.prepare(`
    INSERT OR REPLACE INTO messages (id, role, content, timestamp, run_id, completed_actions, generated_files, is_error)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    msg.id,
    msg.role,
    msg.content,
    msg.timestamp,
    msg.runId ?? null,
    msg.completedActions ? JSON.stringify(msg.completedActions) : null,
    msg.generatedFiles ? JSON.stringify(msg.generatedFiles) : null,
    msg.isError ? 1 : 0
  );
}

export function getRecentMessages(limit = 50): ChatMessage[] {
  const rows = db.prepare(`SELECT * FROM messages ORDER BY timestamp DESC LIMIT ?`).all(limit) as Array<Record<string, unknown>>;
  return rows.reverse().map((r) => ({
    id: String(r.id),
    role: r.role as ChatMessage['role'],
    content: String(r.content),
    timestamp: String(r.timestamp),
    runId: r.run_id ? String(r.run_id) : undefined,
    completedActions: r.completed_actions ? JSON.parse(String(r.completed_actions)) : undefined,
    generatedFiles: r.generated_files ? JSON.parse(String(r.generated_files)) : undefined,
    isError: Boolean(r.is_error),
  }));
}

export function saveTaskRun(run: TaskRun): void {
  db.prepare(`
    INSERT OR REPLACE INTO task_runs
    (id, user_command, understood_intent, current_action, active_application, overall_progress, status, created_at, completed_at, summary, generated_files)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    run.id,
    run.userCommand,
    run.understoodIntent,
    run.currentAction,
    run.activeApplication,
    run.overallProgress,
    run.status,
    run.createdAt,
    run.completedAt,
    run.summary,
    JSON.stringify(run.generatedFiles)
  );

  db.prepare(`DELETE FROM tasks WHERE run_id = ?`).run(run.id);
  const insertTask = db.prepare(`
    INSERT INTO tasks (id, run_id, order_index, name, description, status, progress, start_time, completion_time, result)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const t of run.tasks) {
    insertTask.run(
      t.id,
      t.runId,
      t.orderIndex,
      t.name,
      t.description,
      t.status,
      t.progress,
      t.startTime,
      t.completionTime,
      t.result
    );
  }
}

export function getRecentTaskRuns(limit = 20): TaskRun[] {
  const runs = db.prepare(`SELECT * FROM task_runs ORDER BY created_at DESC LIMIT ?`).all(limit) as Array<Record<string, unknown>>;
  const getTasks = db.prepare(`SELECT * FROM tasks WHERE run_id = ? ORDER BY order_index ASC`);

  return runs.map((r) => {
    const taskRows = getTasks.all(String(r.id)) as Array<Record<string, unknown>>;
    const tasks: TaskItem[] = taskRows.map((t) => ({
      id: String(t.id),
      runId: String(t.run_id),
      orderIndex: Number(t.order_index),
      name: String(t.name),
      description: String(t.description),
      status: t.status as TaskItem['status'],
      progress: Number(t.progress),
      startTime: t.start_time ? String(t.start_time) : null,
      completionTime: t.completion_time ? String(t.completion_time) : null,
      result: t.result ? String(t.result) : null,
    }));

    return {
      id: String(r.id),
      userCommand: String(r.user_command),
      understoodIntent: String(r.understood_intent),
      currentAction: String(r.current_action),
      activeApplication: r.active_application ? String(r.active_application) : null,
      overallProgress: Number(r.overall_progress),
      status: r.status as TaskRun['status'],
      createdAt: String(r.created_at),
      completedAt: r.completed_at ? String(r.completed_at) : null,
      summary: r.summary ? String(r.summary) : null,
      generatedFiles: r.generated_files ? JSON.parse(String(r.generated_files)) : [],
      tasks,
    };
  });
}

export function addActivityLog(log: ActivityLog): void {
  db.prepare(`
    INSERT INTO activity_logs (id, timestamp, level, tool_name, message, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(log.id, log.timestamp, log.level, log.toolName, log.message, log.details ?? null);
}

export function getActivityLogs(limit = 100): ActivityLog[] {
  const rows = db.prepare(`SELECT * FROM activity_logs ORDER BY timestamp DESC LIMIT ?`).all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    level: r.level as ActivityLog['level'],
    toolName: r.tool_name ? String(r.tool_name) : null,
    message: String(r.message),
    details: r.details ? String(r.details) : null,
  }));
}

export function getToolPermissions(): ToolPermission[] {
  const rows = db.prepare(`SELECT * FROM tool_permissions ORDER BY category, tool_name`).all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    toolName: String(r.tool_name),
    category: String(r.category),
    description: String(r.description),
    requiresConfirmation: Boolean(r.requires_confirmation),
    enabled: Boolean(r.enabled),
  }));
}

export function updateToolPermission(toolName: string, requiresConfirmation: boolean, enabled: boolean): void {
  db.prepare(`
    UPDATE tool_permissions
    SET requires_confirmation = ?, enabled = ?
    WHERE tool_name = ?
  `).run(requiresConfirmation ? 1 : 0, enabled ? 1 : 0, toolName);
}

export function setPreference(key: string, value: string): void {
  db.prepare(`
    INSERT OR REPLACE INTO preferences (key, value, updated_at)
    VALUES (?, ?, ?)
  `).run(key, value, new Date().toISOString());
}

export function getAllPreferences(): Record<string, string> {
  const rows = db.prepare(`SELECT key, value FROM preferences`).all() as Array<Record<string, unknown>>;
  const out: Record<string, string> = {};
  for (const r of rows) {
    out[String(r.key)] = String(r.value);
  }
  return out;
}
