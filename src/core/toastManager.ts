// Prompt 2.4.1A1 (OWNER-FIX-03): the one in-app transient notification manager.
//
// Every in-app toast goes through here (pushToast in AppContext). Native Android alarm, timer, stopwatch, playback and
// other operating-system notifications are separate and never pass through this manager, so nothing here can suppress
// them. The manager decides what is shown; ToastStack only draws it.
//
// - Identity and semantic deduplication: a notification with the same key (by default its tone and text) as one on
//   screen or waiting updates that one instead of adding another, so repeating an action never stacks copies.
// - Grouping and coalescing: notifications of one group (for example "tasks.complete") merge into one summary
//   ("5 tasks completed") while the batch's undo stays exact. Failures never merge with successes (tone is part of
//   the group).
// - Priority and bounded display: Phone shows at most one routine or undo notification plus one alert or error;
//   other presentations show at most two. A newer notification replaces an older one of equal or lower priority; a
//   routine message waits (bounded queue, expiring) until an undo notification has been readable for a moment.
// - Exact undo: each notification's Undo is bound to the undo entries its own action wrote, through the operation
//   identifier the action passed or, for older call sites, the newest unclaimed entry committed moments before. Undo
//   shows only while those entries are the newest on the undo stack, and runs through performUndoEntries, which
//   re-checks that in one transaction. It never undoes another action.
// - Bounded memory: at most TOAST_QUEUE_MAX waiting, RECENT_ENTRY_LIMIT remembered undo entries, MAX_UNDO_STEPS
//   entries per batch. Timers are cleared on dismissal and on dispose.

import type { ScopedUndoResult, UndoStackEvent, UndoStackTop } from './repository';

export type ToastTone = 'info' | 'warn' | 'danger' | 'ok';
export type ToastPriority = 'routine' | 'action' | 'alert' | 'critical';

export interface ToastOptions {
  /** Offer Undo for the action this notification reports. */
  canUndo?: boolean;
  tone?: ToastTone;
  /** Semantic identity. A notification with the same key replaces the one shown or waiting. */
  key?: string;
  /** Coalescing group. Notifications of one group (and tone) merge into one summary. */
  group?: string;
  /** Summary text for a group of `count` (2 or more) merged notifications. */
  summary?: (count: number) => string;
  /** The operation identifier the action's writes carry (SaveOptions.operationId); binds Undo exactly. */
  operationId?: string;
  priority?: ToastPriority;
  durationMs?: number;
}

export interface ToastItem {
  id: string;
  message: string;
  tone?: ToastTone;
  /** Undo is available now: the notification's own entries are the newest on the undo stack. */
  canUndo: boolean;
  /** What Undo reverts, for its accessible name. */
  undoLabel?: string;
  undoPending?: boolean;
  count: number;
  priority: ToastPriority;
}

export interface ToastLimits { total: number; standard: number }
/** Phone: one routine or undo notification, plus one alert or error. */
export const PHONE_TOAST_LIMITS: ToastLimits = { total: 2, standard: 1 };
/** Other presentations: two notifications. */
export const DEFAULT_TOAST_LIMITS: ToastLimits = { total: 2, standard: 2 };

export const TOAST_DURATION_MS: Record<ToastPriority, number> = { routine: 4000, action: 7000, alert: 8000, critical: 9000 };
export const TOAST_QUEUE_MAX = 4;
export const TOAST_QUEUE_WAIT_MS = 4000;
/** Alerts and errors never displace one another; they wait this long for a place. */
export const TOAST_ALERT_QUEUE_WAIT_MS = TOAST_DURATION_MS.critical + 1000;
/** An undo notification stays readable at least this long before a routine message replaces it. */
export const TOAST_MIN_VISIBLE_MS = 1500;
/** A notification without an operation identifier claims an undo entry committed at most this long before it. */
export const UNDO_CLAIM_WINDOW_MS = 5000;
export const RECENT_ENTRY_LIMIT = 40;

const RANK: Record<ToastPriority, number> = { routine: 0, action: 1, alert: 2, critical: 3 };
const isStandard = (priority: ToastPriority) => priority === 'routine' || priority === 'action';
const queueWait = (priority: ToastPriority) => (isStandard(priority) ? TOAST_QUEUE_WAIT_MS : TOAST_ALERT_QUEUE_WAIT_MS);

interface Entry {
  id: string;
  message: string;
  baseMessage: string;
  tone?: ToastTone;
  priority: ToastPriority;
  wantsUndo: boolean;
  key?: string;
  group?: string;
  summary?: (count: number) => string;
  count: number;
  ops: string[];
  entryIds: string[];
  durationMs: number;
  shownAt: number | null;
  expiresAt: number | null;
  pausedRemaining: number | null;
  queuedAt: number | null;
  readyAt: number | null;
  undoPending: boolean;
}

interface RecentEntry { entryId: string; opKey: string; at: number; claimed: boolean }

export interface ToastManagerStats { pushed: number; deduplicated: number; merged: number; replaced: number; queued: number; expiredInQueue: number }

export interface ToastManagerOptions {
  getLimits?: () => ToastLimits;
  undoEntries?: (entryIds: string[], label: string) => Promise<ScopedUndoResult>;
  maxUndoEntries?: number;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  createId?: () => string;
}

const opKeyOf = (top: UndoStackTop) => top.operationId ?? top.entryId;

const UNDO_FAILURE: Record<Exclude<ScopedUndoResult, { ok: true }>['reason'], string> = {
  empty: 'Nothing to undo for this notification.',
  'not-latest': 'Can’t undo from here: newer changes were made since. Use Undo in the menu to step back.',
  changed: 'Can’t undo: these items changed since (on this device or from sync).',
  unavailable: 'Can’t undo: an item is now read-only or unavailable.',
};

export class ToastManager {
  private visible: Entry[] = [];
  private queue: Entry[] = [];
  private recent: RecentEntry[] = [];
  private top: UndoStackTop | null = null;
  private listeners = new Set<() => void>();
  private snapshot: ToastItem[] = [];
  private timer: unknown = null;
  private disposed = false;
  private counter = 0;
  readonly stats: ToastManagerStats = { pushed: 0, deduplicated: 0, merged: 0, replaced: 0, queued: 0, expiredInQueue: 0 };
  private readonly getLimits: () => ToastLimits;
  private readonly undoEntries?: ToastManagerOptions['undoEntries'];
  private readonly maxUndoEntries: number;
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly createId: () => string;

  constructor(options: ToastManagerOptions = {}) {
    this.getLimits = options.getLimits ?? (() => DEFAULT_TOAST_LIMITS);
    this.undoEntries = options.undoEntries;
    this.maxUndoEntries = options.maxUndoEntries ?? 20;
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.createId = options.createId ?? (() => `toast_${Date.now().toString(36)}_${(this.counter++).toString(36)}`);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = (): ToastItem[] => this.snapshot;

  /** Number of notifications waiting for a free place (bounded by TOAST_QUEUE_MAX). */
  get queuedCount(): number { return this.queue.length; }
  get rememberedEntries(): number { return this.recent.length; }

  // --- Undo stack ---

  /** Feed from subscribeUndoStack: which entries exist and which one is newest. */
  handleUndoStackEvent = (event: UndoStackEvent): void => {
    if (this.disposed) return;
    if (event.kind === 'push') {
      const opKey = event.operationId ?? event.entryId;
      const owner = [...this.visible, ...this.queue].find(entry => entry.ops.includes(opKey));
      this.recent.push({ entryId: event.entryId, opKey, at: this.now(), claimed: Boolean(owner) });
      if (this.recent.length > RECENT_ENTRY_LIMIT) this.recent.splice(0, this.recent.length - RECENT_ENTRY_LIMIT);
      if (owner && !owner.entryIds.includes(event.entryId)) owner.entryIds.push(event.entryId);
    }
    this.top = event.top;
    this.publish();
  };

  private undoAvailable(entry: Entry): boolean {
    return Boolean(
      this.undoEntries && this.top && entry.ops.length > 0 && entry.entryIds.length > 0 &&
      entry.entryIds.length <= this.maxUndoEntries && entry.ops.includes(opKeyOf(this.top)),
    );
  }

  /** Binds an action's undo entries: by operation identifier, or the newest unclaimed entry committed just before. */
  private claim(options: ToastOptions): { ops: string[]; entryIds: string[] } {
    if (!options.canUndo) return { ops: [], entryIds: [] };
    if (options.operationId) {
      const mine = this.recent.filter(item => item.opKey === options.operationId);
      for (const item of mine) item.claimed = true;
      return { ops: [options.operationId], entryIds: mine.map(item => item.entryId) };
    }
    const cutoff = this.now() - UNDO_CLAIM_WINDOW_MS;
    for (let i = this.recent.length - 1; i >= 0; i--) {
      const item = this.recent[i];
      if (item.at < cutoff) break;
      if (item.claimed) continue;
      // Claim every unclaimed entry of that operation (an action may write several).
      const mine = this.recent.filter(other => other.opKey === item.opKey);
      for (const other of mine) other.claimed = true;
      return { ops: [item.opKey], entryIds: mine.map(other => other.entryId) };
    }
    return { ops: [], entryIds: [] };
  }

  /** True when every undo entry committed after `entry`'s first one belongs to `entry` or to `incomingOps`. */
  private contiguous(entry: Entry, incomingOps: string[]): boolean {
    const first = this.recent.findIndex(item => entry.entryIds.includes(item.entryId));
    if (first < 0) return false;
    const allowed = new Set([...entry.ops, ...incomingOps]);
    return this.recent.slice(first).every(item => allowed.has(item.opKey));
  }

  // --- Notifications ---

  push(message: string, options: ToastOptions = {}): string {
    if (this.disposed) return '';
    this.stats.pushed++;
    const now = this.now();
    const tone = options.tone;
    const bound = this.claim(options);
    const priority = options.priority ?? (tone === 'danger' ? 'critical' : bound.ops.length ? 'action' : 'routine');
    const durationMs = options.durationMs ?? TOAST_DURATION_MS[priority];
    const key = options.key ?? (options.group ? undefined : `${tone ?? 'info'}|${message}`);
    const pending = [...this.visible, ...this.queue];

    // 1. The same notification again: update it in place.
    const same = key ? pending.find(entry => entry.key === key && !entry.undoPending) : undefined;
    if (same) {
      this.stats.deduplicated++;
      same.message = message;
      same.baseMessage = message;
      same.count++;
      if (bound.ops.length) { same.ops = bound.ops; same.entryIds = bound.entryIds; }
      same.priority = RANK[priority] > RANK[same.priority] ? priority : same.ops.length ? 'action' : same.priority;
      same.durationMs = Math.max(same.durationMs, durationMs);
      this.restart(same, now);
      this.publish();
      return same.id;
    }

    // 2. One more of a group: merge into the summary while the batch can still be undone together.
    const groupKey = options.group ? `${options.group}|${tone ?? 'info'}` : undefined;
    const sibling = groupKey ? pending.find(entry => entry.group === groupKey && !entry.undoPending) : undefined;
    if (sibling) {
      const canMerge = (sibling.ops.length === 0 && bound.ops.length === 0) ||
        (sibling.ops.length > 0 && bound.ops.length > 0 && this.contiguous(sibling, bound.ops) &&
          sibling.entryIds.length + bound.entryIds.length <= this.maxUndoEntries);
      if (canMerge) {
        this.stats.merged++;
        sibling.count++;
        sibling.ops.push(...bound.ops);
        for (const id of bound.entryIds) if (!sibling.entryIds.includes(id)) sibling.entryIds.push(id);
        sibling.message = options.summary ? options.summary(sibling.count) : message;
        this.restart(sibling, now);
        this.publish();
        return sibling.id;
      }
    }

    // 3. A new notification.
    const entry: Entry = {
      id: this.createId(),
      message,
      baseMessage: message,
      tone,
      priority,
      wantsUndo: Boolean(options.canUndo),
      key,
      group: groupKey,
      summary: options.summary,
      count: 1,
      ops: bound.ops,
      entryIds: bound.entryIds,
      durationMs,
      shownAt: null,
      expiresAt: null,
      pausedRemaining: null,
      queuedAt: null,
      readyAt: null,
      undoPending: false,
    };
    // A group that could not merge starts again; its predecessor is stale.
    if (sibling) this.remove(sibling.id);
    this.place(entry, now);
    this.publish();
    return entry.id;
  }

  /** Where a notification can go now: a free place, replacing a lower (or long enough shown) one, or waiting. */
  private decide(entry: Entry, now: number): { show: true; victim: Entry | null } | { show: false; readyAt: number | null } {
    const limits = this.getLimits();
    const standard = isStandard(entry.priority);
    let candidates: Entry[] | null = null;
    if (standard && this.visible.filter(item => isStandard(item.priority)).length >= Math.max(1, limits.standard)) {
      candidates = this.visible.filter(item => isStandard(item.priority));
    } else if (this.visible.length >= Math.max(1, limits.total)) {
      candidates = [...this.visible];
    }
    if (!candidates || !candidates.length) return { show: true, victim: null };
    const victim = candidates
      .filter(item => !item.undoPending)
      .sort((a, b) => RANK[a.priority] - RANK[b.priority] || (a.shownAt ?? 0) - (b.shownAt ?? 0))[0];
    if (!victim) return { show: false, readyAt: null };
    // A newer routine or undo notification replaces an older one of equal priority; alerts and errors only replace
    // lower priorities, so two reminders or two errors are both seen.
    const outranks = standard ? RANK[entry.priority] >= RANK[victim.priority] : RANK[entry.priority] > RANK[victim.priority];
    const bothStandard = standard && isStandard(victim.priority);
    const readAt = (victim.shownAt ?? now) + TOAST_MIN_VISIBLE_MS;
    if (outranks || (bothStandard && now >= readAt)) return { show: true, victim };
    return { show: false, readyAt: bothStandard ? readAt : null };
  }

  private place(entry: Entry, now: number): void {
    const decision = this.decide(entry, now);
    if (decision.show) {
      if (decision.victim) { this.stats.replaced++; this.remove(decision.victim.id, false); }
      this.show(entry, now);
    } else {
      this.enqueue(entry, now, decision.readyAt);
    }
  }

  private show(entry: Entry, now: number): void {
    entry.shownAt = now;
    entry.queuedAt = null;
    entry.readyAt = null;
    entry.expiresAt = now + entry.durationMs;
    entry.pausedRemaining = null;
    this.visible.push(entry);
  }

  private enqueue(entry: Entry, now: number, readyAt: number | null): void {
    this.stats.queued++;
    entry.queuedAt = now;
    entry.readyAt = readyAt;
    this.queue.push(entry);
    if (this.queue.length > TOAST_QUEUE_MAX) {
      // Drop the oldest of the lowest priority.
      const drop = [...this.queue].sort((a, b) => RANK[a.priority] - RANK[b.priority] || (a.queuedAt ?? 0) - (b.queuedAt ?? 0))[0];
      this.queue = this.queue.filter(item => item !== drop);
    }
  }

  private restart(entry: Entry, now: number): void {
    if (entry.shownAt === null) { entry.queuedAt = now; return; }
    if (entry.pausedRemaining !== null) entry.pausedRemaining = entry.durationMs;
    else entry.expiresAt = now + entry.durationMs;
  }

  dismiss = (id: string): void => {
    if (this.remove(id)) this.publish();
  };

  private remove(id: string, promote = true): boolean {
    const before = this.visible.length + this.queue.length;
    this.visible = this.visible.filter(entry => entry.id !== id);
    this.queue = this.queue.filter(entry => entry.id !== id);
    const removed = this.visible.length + this.queue.length !== before;
    if (removed && promote) this.promote(this.now());
    return removed;
  }

  /** Pauses expiry while the person points at or focuses a notification (WCAG 2.2.1). */
  pause = (id: string): void => {
    const entry = this.visible.find(item => item.id === id);
    if (!entry || entry.pausedRemaining !== null || entry.expiresAt === null) return;
    entry.pausedRemaining = Math.max(1000, entry.expiresAt - this.now());
    entry.expiresAt = null;
    this.schedule();
  };

  resume = (id: string): void => {
    const entry = this.visible.find(item => item.id === id);
    if (!entry || entry.pausedRemaining === null) return;
    entry.expiresAt = this.now() + entry.pausedRemaining;
    entry.pausedRemaining = null;
    this.schedule();
  };

  /** Runs expiry and the queue now (timers in a backgrounded app may have been delayed). */
  sweep = (): void => {
    if (this.disposed) return;
    const now = this.now();
    const before = this.visible.length + this.queue.length;
    this.visible = this.visible.filter(entry => entry.expiresAt === null || entry.expiresAt > now);
    this.promote(now);
    if (this.visible.length + this.queue.length !== before) this.publish();
    else this.schedule();
  };

  private promote(now: number): void {
    const waiting = this.queue.length;
    this.queue = this.queue.filter(entry => {
      const expired = now - (entry.queuedAt ?? now) > queueWait(entry.priority);
      if (expired) this.stats.expiredInQueue++;
      return !expired;
    });
    if (!waiting) return;
    const order = [...this.queue].sort((a, b) => RANK[b.priority] - RANK[a.priority] || (a.queuedAt ?? 0) - (b.queuedAt ?? 0));
    for (const entry of order) {
      if (entry.readyAt !== null && now < entry.readyAt) continue;
      const decision = this.decide(entry, now);
      if (!decision.show) { entry.readyAt = decision.readyAt; continue; }
      this.queue = this.queue.filter(item => item !== entry);
      if (decision.victim) { this.stats.replaced++; this.remove(decision.victim.id, false); }
      this.show(entry, now);
    }
  }

  private schedule(): void {
    if (this.timer !== null) { this.clearTimer(this.timer); this.timer = null; }
    if (this.disposed) return;
    const now = this.now();
    const deadlines: number[] = [];
    for (const entry of this.visible) if (entry.expiresAt !== null) deadlines.push(entry.expiresAt);
    for (const entry of this.queue) {
      deadlines.push((entry.queuedAt ?? now) + queueWait(entry.priority) + 1);
      if (entry.readyAt !== null) deadlines.push(entry.readyAt);
    }
    if (!deadlines.length) return;
    const wait = Math.max(0, Math.min(...deadlines) - now);
    this.timer = this.setTimer(() => { this.timer = null; this.sweep(); }, wait);
  }

  private publish(): void {
    this.snapshot = this.visible.map(entry => {
      const canUndo = this.undoAvailable(entry);
      return {
        id: entry.id,
        message: entry.message,
        tone: entry.tone,
        canUndo,
        undoLabel: canUndo ? entry.message : undefined,
        undoPending: entry.undoPending || undefined,
        count: entry.count,
        priority: entry.priority,
      };
    });
    this.schedule();
    for (const listener of this.listeners) {
      try { listener(); } catch (error) { console.error('Toast listener failed', error); }
    }
  }

  /** Undoes exactly this notification's action (or batch). Runs once; a second press while it runs does nothing. */
  async undo(id: string): Promise<ScopedUndoResult | null> {
    const entry = this.visible.find(item => item.id === id);
    if (!entry || entry.undoPending || !this.undoEntries || !this.undoAvailable(entry)) return null;
    entry.undoPending = true;
    entry.pausedRemaining = entry.pausedRemaining ?? Math.max(1000, (entry.expiresAt ?? this.now()) - this.now());
    entry.expiresAt = null;
    this.publish();
    let result: ScopedUndoResult;
    try {
      result = await this.undoEntries([...entry.entryIds], entry.message);
    } catch {
      result = { ok: false, reason: 'changed' };
    }
    entry.undoPending = false;
    if (result.ok) {
      this.remove(entry.id);
      this.push(`Undone: ${entry.message}`, { key: 'undo-result', tone: 'info' });
    } else {
      // The notification can no longer undo; keep it readable briefly and explain why.
      entry.ops = [];
      entry.entryIds = [];
      entry.priority = 'routine';
      if (entry.pausedRemaining !== null) { entry.expiresAt = this.now() + entry.pausedRemaining; entry.pausedRemaining = null; }
      this.push(UNDO_FAILURE[result.reason], { key: 'undo-result', tone: 'warn' });
    }
    this.publish();
    return result;
  }

  /** Lifecycle cleanup: clears timers and listeners. */
  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.visible = [];
    this.queue = [];
    this.recent = [];
    this.snapshot = [];
    this.listeners.clear();
  }
}
