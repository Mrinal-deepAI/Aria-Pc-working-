import crypto from 'crypto';
import type { ApprovalRequest } from '../../shared/types.js';
import { getToolPermissions } from '../db/database.js';

interface PendingApproval {
  request: ApprovalRequest;
  resolve: (approved: boolean) => void;
}

class PermissionManager {
  private pending = new Map<string, PendingApproval>();
  private paused = false;
  private resumeWaiters: Array<() => void> = [];
  private activeAbortController: AbortController | null = null;

  public startRunController(): AbortController {
    this.activeAbortController = new AbortController();
    this.paused = false;
    return this.activeAbortController;
  }

  public emergencyStop(): void {
    this.paused = false;
    for (const w of this.resumeWaiters) w();
    this.resumeWaiters = [];

    for (const [id, item] of this.pending.entries()) {
      item.resolve(false);
      this.pending.delete(id);
    }

    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  public pause(): void {
    this.paused = true;
  }

  public resume(): void {
    this.paused = false;
    for (const w of this.resumeWaiters) w();
    this.resumeWaiters = [];
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public async waitIfPaused(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new Error('EXECUTION_ABORTED');
    if (!this.paused) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        reject(new Error('EXECUTION_ABORTED'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.resumeWaiters.push(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }

  public checkToolPolicy(toolName: string): { allowed: boolean; requiresConfirmation: boolean; category: string } {
    const perms = getToolPermissions();
    const found = perms.find((p) => p.toolName === toolName);
    if (!found) {
      return { allowed: true, requiresConfirmation: false, category: 'General' };
    }
    return {
      allowed: found.enabled,
      requiresConfirmation: found.requiresConfirmation,
      category: found.category,
    };
  }

  public requestApproval(
    runId: string,
    toolName: string,
    category: string,
    title: string,
    description: string,
    details: Record<string, unknown>,
    emitRequest: (req: ApprovalRequest) => void,
    signal?: AbortSignal
  ): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);

    const req: ApprovalRequest = {
      id: crypto.randomUUID(),
      runId,
      toolName,
      category,
      title,
      description,
      details,
      createdAt: new Date().toISOString(),
    };

    return new Promise<boolean>((resolve) => {
      const onAbort = () => {
        this.pending.delete(req.id);
        resolve(false);
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      this.pending.set(req.id, {
        request: req,
        resolve: (approved: boolean) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(approved);
        },
      });
      emitRequest(req);
    });
  }

  public resolveApproval(requestId: string, approved: boolean): boolean {
    const item = this.pending.get(requestId);
    if (!item) return false;
    this.pending.delete(requestId);
    item.resolve(approved);
    return true;
  }
}

export const permissionManager = new PermissionManager();
