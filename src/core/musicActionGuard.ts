// Single-Flight, Latest-Intent-Wins & Cancelable Async Action Guard for Planaday Music
// - Prevents duplicate queue replacements when tapping Artist Radio, Shuffle, Play All, etc. repeatedly.
// - Cancels superseded in-flight intents within the same lane using AbortController + monotonic sequence numbers.
// - Keeps unrelated lanes independent (e.g., searching or rating never blocks play/pause or downloads).
// - Exposes lightweight reactive snapshot for immediate loading spinners and Cancel buttons.

export type MusicActionLane =
  | 'playback_intent'
  | 'library_load'
  | 'search'
  | 'playlist_mutation'
  | 'server_switch'
  | 'library_index';

export interface ActiveMusicActionInfo {
  lane: MusicActionLane;
  actionKey: string;
  label: string;
  startedAtMs: number;
  cancelable: boolean;
  progressText?: string;
}

interface InternalFlight {
  seq: number;
  actionKey: string;
  label: string;
  startedAtMs: number;
  controller: AbortController;
  promise: Promise<unknown>;
  timeoutId: ReturnType<typeof setTimeout> | null;
  progressText?: string;
}

export interface RunMusicActionOptions {
  lane: MusicActionLane;
  actionKey: string;
  label: string;
  timeoutMs?: number | null;
  /**
   * 'dedupe' (default): If an identical `actionKey` is already running in this lane, ignore duplicate taps
   * and return the in-flight promise. If a DIFFERENT `actionKey` arrives, cancel the previous one (latest-intent-wins).
   * 'replace': Always cancel any previous flight in this lane even if `actionKey` matches.
   */
  policy?: 'dedupe' | 'replace';
}

export interface MusicActionResult<T> {
  status: 'completed' | 'deduped' | 'cancelled' | 'timed_out' | 'error';
  value?: T;
  error?: string;
}

class MusicActionGuard {
  private flights = new Map<MusicActionLane, InternalFlight>();
  private seqCounter = 0;
  private listeners = new Set<() => void>();
  private snapshot: Partial<Record<MusicActionLane, ActiveMusicActionInfo>> = {};

  private emit() {
    const next: Partial<Record<MusicActionLane, ActiveMusicActionInfo>> = {};
    for (const [lane, fl] of this.flights.entries()) {
      next[lane] = {
        lane,
        actionKey: fl.actionKey,
        label: fl.label,
        startedAtMs: fl.startedAtMs,
        cancelable: true,
        progressText: fl.progressText,
      };
    }
    this.snapshot = next;
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // ignore subscriber errors
      }
    }
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public getSnapshot = (): Partial<Record<MusicActionLane, ActiveMusicActionInfo>> => this.snapshot;

  public isPending(lane: MusicActionLane, actionKey?: string): boolean {
    const fl = this.flights.get(lane);
    if (!fl) return false;
    return actionKey ? fl.actionKey === actionKey : true;
  }

  public updateProgress(lane: MusicActionLane, progressText: string): void {
    const fl = this.flights.get(lane);
    if (!fl) return;
    fl.progressText = progressText;
    this.emit();
  }

  public cancel(lane: MusicActionLane, reason = 'Cancelled'): void {
    const existing = this.flights.get(lane);
    if (!existing) return;
    if (existing.timeoutId !== null) {
      clearTimeout(existing.timeoutId);
      existing.timeoutId = null;
    }
    this.flights.delete(lane);
    try {
      existing.controller.abort(reason);
    } catch {
      // ignore
    }
    this.emit();
  }

  public cancelAll(): void {
    for (const lane of Array.from(this.flights.keys())) {
      this.cancel(lane);
    }
  }

  /**
   * Executes an asynchronous music action with single-flight deduplication,
   * latest-intent-wins superseding, AbortSignal propagation, and bounded timeouts.
   */
  public async run<T>(
    opts: RunMusicActionOptions,
    executor: (ctx: { signal: AbortSignal; isCurrent: () => boolean; setProgress: (text: string) => void }) => Promise<T>
  ): Promise<MusicActionResult<T>> {
    const policy = opts.policy ?? 'dedupe';
    const existing = this.flights.get(opts.lane);

    // Identical pending action: single-flight dedupe (tapping Artist Radio 4x runs 1 request!)
    if (existing && policy === 'dedupe' && existing.actionKey === opts.actionKey) {
      return { status: 'deduped' };
    }

    // Different pending intent in the same lane: abort stale request (latest-intent-wins)
    if (existing) {
      if (existing.timeoutId !== null) clearTimeout(existing.timeoutId);
      this.flights.delete(opts.lane);
      try {
        existing.controller.abort('Superseded by newer action');
      } catch {
        // ignore
      }
    }

    const seq = ++this.seqCounter;
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.max(2000, Math.min(180_000, opts.timeoutMs ?? 25_000));

    const isCurrent = () => {
      const cur = this.flights.get(opts.lane);
      return Boolean(cur && cur.seq === seq && !controller.signal.aborted);
    };

    const setProgress = (text: string) => {
      const cur = this.flights.get(opts.lane);
      if (cur && cur.seq === seq) {
        cur.progressText = text;
        this.emit();
      }
    };

    const timeoutId = opts.timeoutMs === null ? null : setTimeout(() => {
      const cur = this.flights.get(opts.lane);
      if (cur && cur.seq === seq) {
        timedOut = true;
        this.flights.delete(opts.lane);
        try {
          controller.abort('Request timed out');
        } catch {
          // ignore
        }
        this.emit();
      }
    }, timeoutMs);

    const runPromise = (async (): Promise<MusicActionResult<T>> => {
      try {
        const value = await executor({ signal: controller.signal, isCurrent, setProgress });
        if (!isCurrent()) {
          return { status: timedOut ? 'timed_out' : 'cancelled' };
        }
        return { status: 'completed', value };
      } catch (err) {
        if (timedOut) {
          return { status: 'timed_out', error: `${opts.label} timed out. Check your Navidrome connection and retry.` };
        }
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return { status: 'cancelled' };
        }
        return {
          status: 'error',
          error: err instanceof Error ? err.message : `${opts.label} failed.`,
        };
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
        const cur = this.flights.get(opts.lane);
        if (cur && cur.seq === seq) {
          this.flights.delete(opts.lane);
          this.emit();
        }
      }
    })();

    this.flights.set(opts.lane, {
      seq,
      actionKey: opts.actionKey,
      label: opts.label,
      startedAtMs: Date.now(),
      controller,
      promise: runPromise,
      timeoutId,
    });
    this.emit();

    return runPromise;
  }

  public __resetForTests(): void {
    this.cancelAll();
    this.seqCounter = 0;
  }
}

export const musicActionGuard = new MusicActionGuard();
