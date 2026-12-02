import { setTimeout as wait } from 'node:timers/promises';
import type { SyncDatabase } from './db.js';
import { safeOutboundFetch } from './outboundPolicy.js';

export type PushPriority = 'default' | 'high' | 'urgent';
type RetryStatus = 'idle' | 'sending' | 'scheduled' | 'succeeded' | 'exhausted' | 'skipped' | 'interrupted';
type AuditEvent = (event: string, details?: Record<string, unknown>) => void;

export interface PushDiagnostics {
  destination: string;
  lastAttempt: string | null;
  lastSuccess: string | null;
  lastFailure: string | null;
  failureReason: string | null;
  retryStatus: RetryStatus;
  attempts: number;
}

const diagnosticsKey = 'push_delivery_diagnostics';
const priorities = { default: 3, high: 4, urgent: 5 };
const authRejected = [401, 403];

function destinationType(url: string): string {
  if (!url) return 'Unconfigured';
  return process.env.PLANADAY_PUSH_TRANSPORT === 'webhook' ? 'Configured webhook (redacted)' : 'Configured ntfy topic (redacted)';
}

function notificationRequest(url: string, title: string, message: string, priority: PushPriority, tags: string[]) {
  const destination = new URL(url);
  const headers: Record<string, string> = {};
  const token = process.env.NTFY_ACCESS_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (process.env.PLANADAY_PUSH_TRANSPORT === 'webhook') {
    headers['Content-Type'] = 'text/plain; charset=utf-8';
    headers.Priority = priority;
    headers.Tags = tags.join(',');
    const ascii = /^[\x20-\x7e]+$/.test(title);
    if (ascii) headers.Title = title;
    return { url: destination.href, headers, body: ascii ? message : `${title}\n${message}` };
  }
  const pathname = destination.pathname.replace(/\/+$/, '');
  const slash = pathname.lastIndexOf('/');
  const topic = decodeURIComponent(pathname.slice(slash + 1));
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(topic)) throw new Error('Invalid ntfy topic');
  destination.pathname = pathname.slice(0, slash + 1);
  headers['Content-Type'] = 'application/json; charset=utf-8';
  return {
    url: destination.href, headers,
    body: JSON.stringify({ topic, title, message, priority: priorities[priority], tags }),
  };
}

export class PushDelivery {
  private active?: Promise<{ ok: boolean; status?: number; error?: string }>;
  private readonly shutdown = new AbortController();
  private lastLoggedFailure?: { signature: string; at: number };

  constructor(private readonly db: SyncDatabase, private readonly log: AuditEvent) {}

  diagnostics(url: string): PushDiagnostics {
    const saved = this.db.getMeta(diagnosticsKey);
    const stored = saved ? JSON.parse(saved) as Omit<PushDiagnostics, 'destination'> : {
      lastAttempt: null, lastSuccess: null, lastFailure: null, failureReason: null, retryStatus: 'idle' as const, attempts: 0,
    };
    const retryStatus = !this.active && (stored.retryStatus === 'sending' || stored.retryStatus === 'scheduled')
      ? 'interrupted' : stored.retryStatus;
    return { ...stored, retryStatus, destination: destinationType(url) };
  }

  stop() {
    this.shutdown.abort();
    return this.active;
  }

  async send(url: string, title: string, message: string, priority: PushPriority, tags: string[]) {
    // Serialize delivery so a test and a scheduled notification cannot race the diagnostics row.
    while (this.active) await this.active;
    if (this.shutdown.signal.aborted) return { ok: false, error: 'Notification delivery is shutting down.' };
    const task = this.perform(url, title, message, priority, tags);
    this.active = task;
    try {
      return await task;
    } finally {
      if (this.active === task) this.active = undefined;
    }
  }

  private async perform(url: string, title: string, message: string, priority: PushPriority, tags: string[]) {
    const sample = this.diagnostics(url);
    const save = (retryStatus: RetryStatus) => {
      sample.retryStatus = retryStatus;
      this.db.setMeta(diagnosticsKey, JSON.stringify(sample));
    };
    sample.attempts = 0;
    const fail = (reason: string, status: number | undefined, retryStatus: RetryStatus) => {
      sample.lastFailure = new Date().toISOString();
      sample.failureReason = reason;
      save(retryStatus);
      const signature = `${reason}:${retryStatus}`;
      const now = Date.now();
      if (this.lastLoggedFailure?.signature !== signature || now - this.lastLoggedFailure.at >= 30_000) {
        this.lastLoggedFailure = { signature, at: now };
        this.log('notification_delivery_failed', { reason, status, attempts: sample.attempts, retryStatus });
      }
      return { ok: false, status, error: reason };
    };
    let request: ReturnType<typeof notificationRequest>;
    try {
      request = notificationRequest(url, title, message, priority, tags);
    } catch {
      sample.lastAttempt = new Date().toISOString();
      return fail('Invalid notification destination.', undefined, 'skipped');
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      sample.attempts = attempt;
      sample.lastAttempt = new Date().toISOString();
      save('sending');
      try {
        const response = await safeOutboundFetch(request.url, {
          method: 'POST', headers: request.headers, body: request.body, signal: this.shutdown.signal,
        }, { purpose: 'notification', timeoutMs: 4000, maxRedirects: 0, maxResponseBytes: 64 * 1024 });
        if (response.ok) {
          sample.lastSuccess = new Date().toISOString();
          save('succeeded');
          return { ok: true, status: response.status };
        }
        if (response.status === 429 && attempt < 3) {
          const retryAfter = response.headers.get('retry-after');
          const delay = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : attempt * 300;
          if (Number.isFinite(delay) && delay <= 2000) {
            fail('Notification service rate limited delivery.', 429, 'scheduled');
            await wait(Math.max(delay, attempt * 300), undefined, { signal: this.shutdown.signal });
            continue;
          }
        }
        const reason = authRejected.includes(response.status) ? 'Notification service rejected authentication.'
          : response.status === 429 ? 'Notification service rate limited delivery.'
          : `Notification service returned HTTP ${response.status}.`;
        return fail(reason, response.status, response.status === 429 ? 'exhausted' : 'skipped');
      } catch (error) {
        if (this.shutdown.signal.aborted) return fail('Delivery interrupted by server shutdown.', undefined, 'interrupted');
        const cause = (error as { cause?: { code?: string } }).cause?.code;
        // A refused connection never reached the destination. A timeout or broken response may have.
        if (cause === 'ECONNREFUSED' && attempt < 3) {
          fail('Notification service refused the connection.', undefined, 'scheduled');
          try {
            await wait(attempt * 300, undefined, { signal: this.shutdown.signal });
            continue;
          } catch {
            return fail('Delivery interrupted by server shutdown.', undefined, 'interrupted');
          }
        }
        return fail('Notification destination is unreachable, blocked, or delivery could not be confirmed.', undefined,
          cause === 'ECONNREFUSED' ? 'exhausted' : 'skipped');
      }
    }
    return fail('Notification retries exhausted.', undefined, 'exhausted');
  }
}
