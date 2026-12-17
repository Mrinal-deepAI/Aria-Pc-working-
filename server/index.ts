import http from 'http';
import path from 'path';
import fs from 'fs';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import type { AssistantStatus, ClientWsEvent, ServerWsEvent } from '../shared/types.js';
import { getConfigStatus, getPort, loadEnv, validateAndSaveApiKey } from './config/envManager.js';
import {
  getActivityLogs,
  getRecentMessages,
  getRecentTaskRuns,
  getToolPermissions,
  updateToolPermission,
} from './db/database.js';
import { collectSystemStats } from './monitor/systemMonitor.js';
import { permissionManager } from './security/permissionManager.js';
import { processUserCommand } from './ai/geminiBrain.js';
import { openPathInExplorer } from './automation/fileAdapter.js';
import { closeApplication, windowControl } from './automation/computerAdapter.js';

loadEnv();

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

let currentStatus: AssistantStatus = getConfigStatus().configured ? 'ONLINE' : 'OFFLINE';
let isExecuting = false;

function broadcast(event: ServerWsEvent): void {
  if (event.type === 'STATUS_UPDATE') {
    currentStatus = event.status;
  }
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

// REST Endpoints
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, status: currentStatus, timestamp: new Date().toISOString() });
});

app.get('/api/config', (_req, res) => {
  res.json(getConfigStatus());
});

app.post('/api/config/apikey', async (req, res) => {
  const { apiKey, model } = req.body as { apiKey?: string; model?: string };
  const result = await validateAndSaveApiKey(apiKey || '', model);
  if (result.ok) {
    broadcast({ type: 'STATUS_UPDATE', status: 'ONLINE', detail: 'Connected to Google Gemini' });
    res.json({ ok: true, config: getConfigStatus() });
  } else {
    res.status(400).json({ ok: false, error: result.error });
  }
});

app.get('/api/history', (_req, res) => {
  res.json({
    messages: getRecentMessages(60),
    taskRuns: getRecentTaskRuns(25),
    activityLogs: getActivityLogs(120),
  });
});

app.get('/api/permissions', (_req, res) => {
  res.json({ permissions: getToolPermissions() });
});

app.post('/api/permissions', (req, res) => {
  const { toolName, requiresConfirmation, enabled } = req.body as {
    toolName: string;
    requiresConfirmation: boolean;
    enabled: boolean;
  };
  if (!toolName) {
    res.status(400).json({ ok: false, error: 'toolName required' });
    return;
  }
  updateToolPermission(toolName, Boolean(requiresConfirmation), Boolean(enabled));
  res.json({ ok: true, permissions: getToolPermissions() });
});

app.post('/api/open-file', async (req, res) => {
  const { targetPath } = req.body as { targetPath?: string };
  if (!targetPath) {
    res.status(400).json({ ok: false, error: 'targetPath required' });
    return;
  }
  const result = await openPathInExplorer(targetPath);
  res.json(result);
});

app.post('/api/command', async (req, res) => {
  const { text } = req.body as { text?: string };
  const trimmed = text?.trim();
  if (!trimmed) {
    res.status(400).json({ ok: false, error: 'Command text is required' });
    return;
  }
  if (isExecuting) {
    res.status(409).json({ ok: false, error: 'ARIA is currently executing a task.' });
    return;
  }
  isExecuting = true;
  res.json({ ok: true });
  try {
    await processUserCommand(trimmed, broadcast);
  } finally {
    isExecuting = false;
  }
});

app.post('/api/app-control', async (req, res) => {
  const { target, action } = req.body as { target?: string; action?: 'focus' | 'close' | 'minimize' };
  if (!target || !action) {
    res.status(400).json({ ok: false, error: 'target and action required' });
    return;
  }
  if (action === 'close') {
    res.json(await closeApplication(target));
  } else {
    res.json(await windowControl(target, action));
  }
});

// Serve built frontend in production
const clientDist = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// WebSocket handling
wss.on('connection', async (ws) => {
  ws.send(JSON.stringify({ type: 'STATUS_UPDATE', status: currentStatus } satisfies ServerWsEvent));
  try {
    const stats = await collectSystemStats();
    ws.send(JSON.stringify({ type: 'SYSTEM_STATS', stats } satisfies ServerWsEvent));
  } catch {
    // ignore initial stats failure
  }

  ws.on('message', async (raw) => {
    let msg: ClientWsEvent;
    try {
      msg = JSON.parse(raw.toString()) as ClientWsEvent;
    } catch {
      return;
    }

    if (msg.type === 'USER_COMMAND') {
      const text = msg.text?.trim();
      if (!text) return;
      if (isExecuting) {
        ws.send(JSON.stringify({ type: 'ERROR', message: 'ARIA is currently executing a task. Stop or wait for completion.' } satisfies ServerWsEvent));
        return;
      }
      isExecuting = true;
      try {
        await processUserCommand(text, broadcast);
      } finally {
        isExecuting = false;
      }
    } else if (msg.type === 'APPROVAL_RESPONSE') {
      permissionManager.resolveApproval(msg.requestId, msg.approved);
    } else if (msg.type === 'CONTROL_ACTION') {
      if (msg.action === 'STOP') {
        permissionManager.emergencyStop();
        broadcast({ type: 'STATUS_UPDATE', status: 'ONLINE', detail: 'Emergency stop triggered' });
      } else if (msg.action === 'PAUSE') {
        permissionManager.pause();
        broadcast({ type: 'STATUS_UPDATE', status: 'PAUSED', detail: 'Execution paused' });
      } else if (msg.action === 'RESUME') {
        permissionManager.resume();
        broadcast({ type: 'STATUS_UPDATE', status: 'EXECUTING', detail: 'Execution resumed' });
      }
    } else if (msg.type === 'SET_VOICE_STATE') {
      if (!isExecuting) {
        const next: AssistantStatus =
          msg.state === 'LISTENING'
            ? 'LISTENING'
            : msg.state === 'SPEAKING'
              ? 'SPEAKING'
              : getConfigStatus().configured
                ? 'ONLINE'
                : 'OFFLINE';
        broadcast({ type: 'STATUS_UPDATE', status: next });
      }
    }
  });
});

// Periodic system monitoring broadcast
setInterval(async () => {
  if (wss.clients.size === 0) return;
  try {
    const stats = await collectSystemStats();
    broadcast({ type: 'SYSTEM_STATS', stats });
  } catch {
    // ignore transient monitor errors
  }
}, 3000);

const PORT = getPort();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`ARIA Server listening on http://localhost:${PORT}`);
});
