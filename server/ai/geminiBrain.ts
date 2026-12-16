import crypto from 'crypto';
import { GoogleGenAI, Type, type FunctionDeclaration, type Content } from '@google/genai';
import type {
  ActivityLog,
  ApprovalRequest,
  AssistantStatus,
  ChatMessage,
  ServerWsEvent,
  TaskItem,
  TaskRun,
} from '../../shared/types.js';
import { getApiKey, getModelName } from '../config/envManager.js';
import {
  addActivityLog,
  getAllPreferences,
  getRecentMessages,
  saveMessage,
  saveTaskRun,
  setPreference,
} from '../db/database.js';
import { permissionManager } from '../security/permissionManager.js';
import * as computer from '../automation/computerAdapter.js';
import * as browser from '../automation/browserAdapter.js';
import * as files from '../automation/fileAdapter.js';

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'create_task_plan',
    description: 'Create a structured multi-step task plan for the user request and show it in the ARIA dashboard. Always call this first for multi-step or complex requests.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        understoodIntent: { type: Type.STRING, description: 'Concise summary of what ARIA understood' },
        tasks: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'Short task title' },
              description: { type: Type.STRING, description: 'What this step does' },
            },
            required: ['name', 'description'],
          },
        },
      },
      required: ['understoodIntent', 'tasks'],
    },
  },
  {
    name: 'update_task_step',
    description: 'Update the status and progress of a task step in the current plan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        stepIndex: { type: Type.INTEGER, description: '0-based index of the task step' },
        status: { type: Type.STRING, description: 'One of: PENDING, IN_PROGRESS, COMPLETED, FAILED, WAITING_FOR_APPROVAL' },
        progress: { type: Type.INTEGER, description: 'Progress 0-100 for this step' },
        result: { type: Type.STRING, description: 'Outcome or error message' },
        activeApplication: { type: Type.STRING, description: 'Currently active application name' },
      },
      required: ['stepIndex', 'status', 'progress'],
    },
  },
  {
    name: 'open_application',
    description: 'Open a desktop application on Windows (e.g. Google Chrome, Notepad, Visual Studio Code, Calculator, File Explorer, WhatsApp).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: { type: Type.STRING, description: 'Application name' },
        targetArg: { type: Type.STRING, description: 'Optional file path or URL argument' },
      },
      required: ['appName'],
    },
  },
  {
    name: 'close_application',
    description: 'Close a running desktop application.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: { type: Type.STRING, description: 'Application or process name' },
      },
      required: ['appName'],
    },
  },
  {
    name: 'window_control',
    description: 'Focus, minimize, maximize, or restore a window by application name or window title.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appOrTitle: { type: Type.STRING, description: 'Application name or partial window title' },
        action: { type: Type.STRING, description: 'focus | minimize | maximize | restore' },
      },
      required: ['appOrTitle', 'action'],
    },
  },
  {
    name: 'list_running_applications',
    description: 'List currently open windowed applications on the computer.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'type_text',
    description: 'Type text into the currently focused desktop window.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING, description: 'Text to type' },
      },
      required: ['text'],
    },
  },
  {
    name: 'press_shortcut',
    description: 'Press a keyboard shortcut in the active window (e.g. ctrl+s, ctrl+c, alt+tab, enter).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        shortcut: { type: Type.STRING, description: 'Shortcut string like ctrl+s' },
      },
      required: ['shortcut'],
    },
  },
  {
    name: 'mouse_click',
    description: 'Click the mouse at screen coordinates (x, y).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        x: { type: Type.INTEGER },
        y: { type: Type.INTEGER },
        button: { type: Type.STRING, description: 'left | right | double' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'scroll_screen',
    description: 'Scroll up or down in the active window.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: { type: Type.STRING, description: 'up | down' },
        amount: { type: Type.INTEGER, description: 'Scroll steps (1-20)' },
      },
      required: ['direction'],
    },
  },
  {
    name: 'browser_open_url',
    description: 'Open a website URL in Google Chrome.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_google_search',
    description: 'Search Google in Chrome and return extracted search results.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING },
      },
      required: ['query'],
    },
  },
  {
    name: 'browser_read_page',
    description: 'Read the text content and links from the currently open Google Chrome tab.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'browser_click',
    description: 'Click an element on the current webpage by CSS selector or visible text.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: { type: Type.STRING },
      },
      required: ['target'],
    },
  },
  {
    name: 'browser_fill_form',
    description: 'Fill online form fields and optionally click a submit button. Requires user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fields: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              selectorOrLabel: { type: Type.STRING },
              value: { type: Type.STRING },
            },
            required: ['selectorOrLabel', 'value'],
          },
        },
        submitSelectorOrText: { type: Type.STRING },
      },
      required: ['fields'],
    },
  },
  {
    name: 'browser_upload_file',
    description: 'Upload a local file to a webpage file input. Requires user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        selector: { type: Type.STRING },
        filePath: { type: Type.STRING },
      },
      required: ['selector', 'filePath'],
    },
  },
  {
    name: 'browser_manage_tabs',
    description: 'List, open new, switch, or close Google Chrome tabs.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'list | new | switch | close' },
        indexOrUrl: { type: Type.STRING, description: 'Tab index (for switch/close) or URL (for new)' },
      },
      required: ['action'],
    },
  },
  {
    name: 'whatsapp_send_message',
    description: 'Open WhatsApp Web, find a contact, and send a message. Always requires explicit user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        contactName: { type: Type.STRING },
        message: { type: Type.STRING },
      },
      required: ['contactName', 'message'],
    },
  },
  {
    name: 'create_folder',
    description: 'Create a folder (supports Desktop/..., Downloads/..., Documents/..., or absolute paths).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        folderPath: { type: Type.STRING },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'create_file',
    description: 'Create or write a file/report/document (supports Desktop/..., Downloads/..., Documents/...).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING },
        content: { type: Type.STRING },
      },
      required: ['filePath', 'content'],
    },
  },
  {
    name: 'rename_file',
    description: 'Rename a file or folder.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetPath: { type: Type.STRING },
        newName: { type: Type.STRING },
      },
      required: ['targetPath', 'newName'],
    },
  },
  {
    name: 'move_file',
    description: 'Move a file or folder.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        srcPath: { type: Type.STRING },
        destPath: { type: Type.STRING },
      },
      required: ['srcPath', 'destPath'],
    },
  },
  {
    name: 'copy_file',
    description: 'Copy a file or folder.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        srcPath: { type: Type.STRING },
        destPath: { type: Type.STRING },
      },
      required: ['srcPath', 'destPath'],
    },
  },
  {
    name: 'delete_file',
    description: 'Delete a file or folder. Always requires explicit user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetPath: { type: Type.STRING },
      },
      required: ['targetPath'],
    },
  },
  {
    name: 'search_files',
    description: 'Search for files by name in a directory (e.g. Desktop, Downloads, Documents).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directory: { type: Type.STRING },
        query: { type: Type.STRING },
      },
      required: ['directory', 'query'],
    },
  },
  {
    name: 'read_file_content',
    description: 'Read a text/markdown/json/csv file or list a directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'open_path_in_explorer',
    description: 'Open a folder in Windows Explorer or open a file with its default application.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetPath: { type: Type.STRING },
      },
      required: ['targetPath'],
    },
  },
  {
    name: 'save_user_preference',
    description: 'Remember a non-sensitive user preference locally (e.g. preferred language, default save folder).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        key: { type: Type.STRING },
        value: { type: Type.STRING },
      },
      required: ['key', 'value'],
    },
  },
];

function buildSystemInstruction(preferences: Record<string, string>): string {
  const prefLines = Object.entries(preferences)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');

  return `You are ARIA (Advanced Responsive Intelligent Assistant), a personal AI computer operator running locally on the user's Windows PC.

Core Rules:
1. You control the user's real computer ONLY through the predefined tools provided to you. Never claim an action succeeded unless the tool returned ok: true.
2. Support English, Bengali (বাংলা), and mixed Bengali-English ("Banglish") naturally. Respond in the same language or mix the user used, keeping responses clear, concise, and helpful for voice playback.
3. For any multi-step or complex task (e.g. researching + comparing + creating a document, or opening an app + typing, or messaging):
   - First call \`create_task_plan\` to show the structured steps in the live dashboard.
   - As you execute each step, call \`update_task_step\` to mark it IN_PROGRESS, then COMPLETED (or FAILED if an error occurs and cannot be recovered).
4. For simple single-step actions (e.g. "Open Calculator" or "Open Downloads folder"), you can execute the tool directly (or create a brief 1-2 step plan) and report the verified result.
5. If a tool requires user approval, wait for the approval result. If the user rejects it, respect the rejection and report that the action was cancelled.
6. When creating reports or documents (e.g. on Desktop), write thorough, well-structured Markdown or text content based on real information you collected via \`browser_google_search\` and \`browser_read_page\`.
7. After completing tasks, summarize the verified completed actions clearly.

Saved User Preferences:
${prefLines || '(none yet)'}
`;
}

export async function processUserCommand(
  userText: string,
  emit: (event: ServerWsEvent) => void
): Promise<void> {
  const apiKey = getApiKey();
  if (!apiKey) {
    const errMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'aria',
      content: 'Gemini API key is not configured yet. Please enter your API key in the setup dialog.',
      timestamp: new Date().toISOString(),
      isError: true,
    };
    saveMessage(errMsg);
    emit({ type: 'CHAT_MESSAGE', message: errMsg });
    emit({ type: 'STATUS_UPDATE', status: 'ERROR', detail: 'API key missing' });
    return;
  }

  const userMsg: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: userText,
    timestamp: new Date().toISOString(),
  };
  saveMessage(userMsg);
  emit({ type: 'CHAT_MESSAGE', message: userMsg });

  const abortController = permissionManager.startRunController();
  const signal = abortController.signal;

  const runId = crypto.randomUUID();
  const currentRun: TaskRun = {
    id: runId,
    userCommand: userText,
    understoodIntent: 'Analyzing command...',
    currentAction: 'Understanding request with Gemini',
    activeApplication: null,
    overallProgress: 5,
    status: 'RUNNING',
    createdAt: new Date().toISOString(),
    completedAt: null,
    summary: null,
    generatedFiles: [],
    tasks: [],
  };
  saveTaskRun(currentRun);
  emit({ type: 'TASK_RUN_UPDATE', run: currentRun });
  emit({ type: 'STATUS_UPDATE', status: 'PROCESSING', detail: 'Analyzing command...' });

  const logEvent = (level: ActivityLog['level'], toolName: string | null, message: string, details?: string) => {
    const log: ActivityLog = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      toolName,
      message,
      details: details ?? null,
    };
    addActivityLog(log);
    emit({ type: 'ACTIVITY_LOG', log });
  };

  logEvent('INFO', null, `Received command: "${userText}"`);

  const completedActions: string[] = [];

  try {
    const ai = new GoogleGenAI({ apiKey });
    const model = getModelName();
    const recentHistory = getRecentMessages(12)
      .filter((m) => m.id !== userMsg.id && m.role !== 'system')
      .map((m): Content => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: m.content }],
      }));

    const contents: Content[] = [
      ...recentHistory,
      { role: 'user', parts: [{ text: userText }] },
    ];

    const systemInstruction = buildSystemInstruction(getAllPreferences());

    let finalReply = '';
    const MAX_TURNS = 16;

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      await permissionManager.waitIfPaused(signal);

      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
        },
      });

      if (signal.aborted) throw new Error('EXECUTION_ABORTED');

      const candidate = response.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const functionCalls = parts.filter((p) => p.functionCall);

      if (functionCalls.length === 0) {
        finalReply = response.text || 'Done.';
        break;
      }

      // Append model turn
      contents.push({ role: 'model', parts });

      // Execute each function call sequentially
      const functionResponseParts = [];

      for (const part of functionCalls) {
        await permissionManager.waitIfPaused(signal);

        const fc = part.functionCall!;
        const toolName = fc.name || '';
        const args = (fc.args || {}) as Record<string, unknown>;

        let resultObj: Record<string, unknown> = { ok: false, message: 'Unknown error' };

        if (toolName === 'create_task_plan') {
          const intent = String(args.understoodIntent || userText);
          const rawTasks = Array.isArray(args.tasks) ? args.tasks : [];
          currentRun.understoodIntent = intent;
          currentRun.tasks = rawTasks.map((t: { name?: string; description?: string }, idx: number): TaskItem => ({
            id: crypto.randomUUID(),
            runId,
            orderIndex: idx,
            name: String(t.name || `Task ${idx + 1}`),
            description: String(t.description || ''),
            status: 'PENDING',
            progress: 0,
            startTime: null,
            completionTime: null,
            result: null,
          }));
          currentRun.currentAction = 'Task plan created';
          currentRun.overallProgress = 10;
          saveTaskRun(currentRun);
          emit({ type: 'TASK_RUN_UPDATE', run: currentRun });
          resultObj = { ok: true, taskCount: currentRun.tasks.length };
        } else if (toolName === 'update_task_step') {
          const idx = Number(args.stepIndex ?? 0);
          const task = currentRun.tasks[idx];
          if (task) {
            const st = String(args.status || 'IN_PROGRESS') as TaskItem['status'];
            task.status = st;
            task.progress = Number(args.progress ?? (st === 'COMPLETED' ? 100 : 50));
            if (st === 'IN_PROGRESS' && !task.startTime) task.startTime = new Date().toISOString();
            if (st === 'COMPLETED' || st === 'FAILED') task.completionTime = new Date().toISOString();
            if (args.result) task.result = String(args.result);
            currentRun.currentAction = `${task.name}: ${task.description}`;
            if (args.activeApplication) currentRun.activeApplication = String(args.activeApplication);

            const total = currentRun.tasks.length || 1;
            const sum = currentRun.tasks.reduce((acc, t) => acc + t.progress, 0);
            currentRun.overallProgress = Math.min(99, Math.max(10, Math.round(sum / total)));
            saveTaskRun(currentRun);
            emit({ type: 'TASK_RUN_UPDATE', run: currentRun });
          }
          resultObj = { ok: true };
        } else {
          // Check tool permission & confirmation
          const policy = permissionManager.checkToolPolicy(toolName);
          if (!policy.allowed) {
            resultObj = { ok: false, message: `Tool "${toolName}" is disabled in Tool Permissions.` };
            logEvent('WARN', toolName, `Blocked disabled tool: ${toolName}`);
          } else {
            let approved = true;
            if (policy.requiresConfirmation) {
              emit({ type: 'STATUS_UPDATE', status: 'WAITING_FOR_APPROVAL', detail: `Waiting approval for ${toolName}` });
              logEvent('APPROVAL', toolName, `Requesting user approval for ${toolName}`, JSON.stringify(args));

              approved = await permissionManager.requestApproval(
                runId,
                toolName,
                policy.category,
                `Approve ${toolName.replace(/_/g, ' ')}?`,
                `ARIA wants to execute "${toolName}" (${policy.category}).`,
                args,
                (req: ApprovalRequest) => emit({ type: 'APPROVAL_REQUEST', request: req }),
                signal
              );

              emit({ type: 'APPROVAL_RESOLVED', requestId: runId, approved });
            }

            if (!approved) {
              resultObj = { ok: false, message: `User rejected "${toolName}". Do not proceed with this action.` };
              logEvent('WARN', toolName, `User rejected ${toolName}`);
            } else {
              emit({ type: 'STATUS_UPDATE', status: 'EXECUTING', detail: `Running ${toolName}` });
              currentRun.currentAction = `Executing ${toolName.replace(/_/g, ' ')}`;
              saveTaskRun(currentRun);
              emit({ type: 'TASK_RUN_UPDATE', run: currentRun });

              resultObj = await executeTool(toolName, args, currentRun);
              if (resultObj.ok) {
                const msg = String(resultObj.message || `${toolName} completed`);
                completedActions.push(msg);
                logEvent('ACTION', toolName, msg);
              } else {
                logEvent('ERROR', toolName, String(resultObj.message || `${toolName} failed`));
              }
            }
          }
        }

        functionResponseParts.push({
          functionResponse: {
            name: toolName,
            response: resultObj,
          },
        });
      }

      contents.push({ role: 'user', parts: functionResponseParts });
    }

    // Mark any remaining in-progress tasks completed if run succeeded
    for (const t of currentRun.tasks) {
      if (t.status === 'IN_PROGRESS') {
        t.status = 'COMPLETED';
        t.progress = 100;
        t.completionTime = new Date().toISOString();
      }
    }
    currentRun.status = 'COMPLETED';
    currentRun.overallProgress = 100;
    currentRun.completedAt = new Date().toISOString();
    currentRun.currentAction = 'Completed';
    currentRun.summary = finalReply;
    saveTaskRun(currentRun);
    emit({ type: 'TASK_RUN_UPDATE', run: currentRun });

    const ariaMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'aria',
      content: finalReply,
      timestamp: new Date().toISOString(),
      runId,
      completedActions: completedActions.length > 0 ? completedActions : undefined,
      generatedFiles: currentRun.generatedFiles.length > 0 ? currentRun.generatedFiles : undefined,
    };
    saveMessage(ariaMsg);
    emit({ type: 'CHAT_MESSAGE', message: ariaMsg });
    emit({ type: 'STATUS_UPDATE', status: 'TASK_COMPLETED', detail: 'Task completed' });
    emit({ type: 'SPEAK_TEXT', text: finalReply, lang: 'auto' });
  } catch (err: unknown) {
    const isAborted = err instanceof Error && err.message === 'EXECUTION_ABORTED';
    const message = isAborted
      ? 'Execution stopped by user.'
      : err instanceof Error
        ? err.message
        : String(err);

    for (const t of currentRun.tasks) {
      if (t.status === 'IN_PROGRESS' || t.status === 'PENDING') {
        t.status = 'FAILED';
        t.completionTime = new Date().toISOString();
        t.result = message;
      }
    }
    currentRun.status = isAborted ? 'STOPPED' : 'FAILED';
    currentRun.completedAt = new Date().toISOString();
    currentRun.currentAction = isAborted ? 'Stopped' : 'Failed';
    currentRun.summary = message;
    saveTaskRun(currentRun);
    emit({ type: 'TASK_RUN_UPDATE', run: currentRun });

    const errMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'aria',
      content: isAborted ? 'Execution was stopped immediately.' : `I encountered an error: ${message}`,
      timestamp: new Date().toISOString(),
      runId,
      isError: !isAborted,
    };
    saveMessage(errMsg);
    emit({ type: 'CHAT_MESSAGE', message: errMsg });
    emit({ type: 'STATUS_UPDATE', status: isAborted ? 'ONLINE' : 'ERROR', detail: message });
    logEvent(isAborted ? 'WARN' : 'ERROR', null, message);
  }
}

async function executeTool(
  name: string,
  args: Record<string, unknown>,
  run: TaskRun
): Promise<Record<string, unknown>> {
  try {
    switch (name) {
      case 'open_application': {
        run.activeApplication = String(args.appName || '');
        return await computer.openApplication(String(args.appName), args.targetArg ? String(args.targetArg) : undefined);
      }
      case 'close_application':
        return await computer.closeApplication(String(args.appName));
      case 'window_control': {
        run.activeApplication = String(args.appOrTitle || '');
        return await computer.windowControl(
          String(args.appOrTitle),
          (String(args.action || 'focus') as 'focus' | 'minimize' | 'maximize' | 'restore')
        );
      }
      case 'list_running_applications':
        return await computer.listRunningApplications();
      case 'type_text':
        return await computer.typeText(String(args.text || ''));
      case 'press_shortcut':
        return await computer.pressShortcut(String(args.shortcut || ''));
      case 'mouse_click':
        return await computer.mouseClick(
          Number(args.x || 0),
          Number(args.y || 0),
          (args.button as 'left' | 'right' | 'double') || 'left'
        );
      case 'scroll_screen':
        return await computer.scrollScreen(
          (args.direction as 'up' | 'down') || 'down',
          Number(args.amount || 3)
        );
      case 'browser_open_url': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserOpenUrl(String(args.url || ''));
      }
      case 'browser_google_search': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserGoogleSearch(String(args.query || ''));
      }
      case 'browser_read_page': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserReadPage();
      }
      case 'browser_click': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserClick(String(args.target || ''));
      }
      case 'browser_fill_form': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserFillForm(
          (args.fields as Array<{ selectorOrLabel: string; value: string }>) || [],
          args.submitSelectorOrText ? String(args.submitSelectorOrText) : undefined
        );
      }
      case 'browser_upload_file': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserUploadFile(String(args.selector || ''), String(args.filePath || ''));
      }
      case 'browser_manage_tabs': {
        run.activeApplication = 'Google Chrome';
        return await browser.browserManageTabs(
          (args.action as 'list' | 'new' | 'switch' | 'close') || 'list',
          args.indexOrUrl ? String(args.indexOrUrl) : undefined
        );
      }
      case 'whatsapp_send_message': {
        run.activeApplication = 'WhatsApp Web';
        return await browser.whatsappSendMessage(String(args.contactName || ''), String(args.message || ''));
      }
      case 'create_folder':
        return await files.createFolder(String(args.folderPath || ''));
      case 'create_file': {
        const res = await files.createFile(String(args.filePath || ''), String(args.content || ''));
        if (res.ok && res.path) {
          run.generatedFiles.push(res.path);
        }
        return res;
      }
      case 'rename_file':
        return await files.renameFile(String(args.targetPath || ''), String(args.newName || ''));
      case 'move_file':
        return await files.moveFile(String(args.srcPath || ''), String(args.destPath || ''));
      case 'copy_file':
        return await files.copyFile(String(args.srcPath || ''), String(args.destPath || ''));
      case 'delete_file':
        return await files.deleteFile(String(args.targetPath || ''));
      case 'search_files':
        return await files.searchFiles(String(args.directory || 'Desktop'), String(args.query || ''));
      case 'read_file_content':
        return await files.readFileContent(String(args.filePath || ''));
      case 'open_path_in_explorer':
        return await files.openPathInExplorer(String(args.targetPath || ''));
      case 'save_user_preference': {
        setPreference(String(args.key), String(args.value));
        return { ok: true, message: `Saved preference ${args.key}.` };
      }
      default:
        return { ok: false, message: `Unknown tool: ${name}` };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Tool ${name} error: ${msg}` };
  }
}
