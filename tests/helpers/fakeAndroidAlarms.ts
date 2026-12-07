// Test double for the Android side of alarm scheduling. It keeps what AlarmManager and the notification plugin
// would deliver, and follows the same rules as android-native/PlanadayAlarmLedger.java. The Java rules have
// their own tests in tests/native/AlarmLedgerTest.java.

interface RegisteredAlarm {
  alarmId: string;
  entryType?: 'alarm' | 'timer';
  reason?: string;
  revision: string;
  scope: string;
  seq: number;
  active: boolean;
  snoozeAtMs: number;
  occurrences: Array<{ atMs: number; local: string }>;
  firedAtMs: number[];
  snoozeMin: number;
}

type AlarmEvent = {
  alertId: string; action: 'dismiss' | 'snooze' | 'fired' | 'unpin_notification'; timestampMs?: number; handled?: boolean;
};

interface IncomingAlarm {
  alarmId: string;
  revision: string;
  retainOnly?: boolean;
  snoozeMin?: number;
  occurrences: RegisteredAlarm['occurrences'];
}

const notificationId = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h % 2000000000) + 1;
};

export class FakeAndroidAlarms {
  readonly registry = new Map<string, RegisteredAlarm>();
  readonly legacyStream = new Map<string, number>();
  readonly notifications = new Map<number, { title: string; at: number; extra?: Record<string, unknown> }>();
  readonly started: string[] = [];
  readonly calls: string[] = [];
  activeAlertId: string | null = null;
  failInvalidate = 0;
  failReconcile = 0;
  fired: Array<{ alarmId: string; revision: string; atMs: number }> = [];
  timerCalls: string[] = [];
  /** Notification pins, as PlanadayAlarmLedger keeps them (alarm ID to the time the pin was switched on). */
  readonly pinned = new Map<string, number>();
  /** Unpin taps not yet acknowledged by the planner (alarm ID to tap time). */
  readonly pendingUnpins = new Map<string, number>();
  /** Pinned notifications swiped away, by the ring they showed. */
  readonly dismissedPins = new Map<string, number>();
  /** False when Android notifications are blocked for Planaday. */
  pinNotificationsAllowed = true;
  /** The pin list in each reconcile request, or null when a request left the pins unchanged. */
  pinRequests: Array<Array<{ alarmId: string; sinceMs: number }> | null> = [];
  private listeners = new Set<(event: AlarmEvent) => void>();

  install() {
    const alarmAudio = {
      getAudioDiagnostics: async () => ({}),
      drainPendingEvents: async () => ({ events: [] }),
      addListener: (_: string, listener: (event: AlarmEvent) => void) => {
        this.listeners.add(listener);
        return { remove: () => { this.listeners.delete(listener); } };
      },
      startAlarm: async (opts: { alertId: string }) => {
        this.started.push(opts.alertId);
        this.activeAlertId = opts.alertId;
        return { ok: true };
      },
      stopAlarm: async (opts?: { alertId?: string }) => {
        if (!opts?.alertId || opts.alertId === this.activeAlertId) this.activeAlertId = null;
        return { ok: true };
      },
      playOnce: async () => ({ ok: true }),
      scheduleNativeAlarm: async (opts: { alertId: string; fireAtMs: number }) => {
        this.legacyStream.set(opts.alertId, opts.fireAtMs);
        return { ok: true, exact: true };
      },
      cancelNativeAlarm: async (opts: { alertId: string }) => {
        this.legacyStream.delete(opts.alertId);
        return { ok: true };
      },
      reconcileAlarms: async (opts: {
        scope: string; seq: number; knownIds: string[]; alarms: IncomingAlarm[]; timerIds?: string[];
        pinnedAlarms?: Array<{ alarmId: string; sinceMs: number }>;
      }) => {
        this.calls.push('reconcile');
        if (this.failReconcile > 0) {
          this.failReconcile--;
          throw new Error('bridge unavailable');
        }
        const wanted = new Set(opts.alarms.map(alarm => alarm.alarmId));
        const cancelled: string[] = [];
        const runningTimers = Array.isArray(opts.timerIds) ? new Set(opts.timerIds) : null;
        for (const entry of this.registry.values()) {
          if (entry.entryType === 'timer') {
            // PlanadayAlarmLedger.apply: a timer the planner no longer runs stops. Without a list, timers are left alone.
            if (!runningTimers || !entry.active || runningTimers.has(entry.alarmId) || entry.seq > opts.seq) continue;
            entry.active = false;
            entry.reason = 'timer_not_running';
            entry.seq = opts.seq;
            cancelled.push(entry.alarmId);
            if (this.activeAlertId === entry.alarmId) this.activeAlertId = null;
            continue;
          }
          if (!entry.active || wanted.has(entry.alarmId) || entry.seq > opts.seq) continue;
          entry.active = false;
          entry.snoozeAtMs = 0;
          entry.seq = opts.seq;
          cancelled.push(entry.alarmId);
          if (this.activeAlertId === entry.alarmId) this.activeAlertId = null;
        }
        const results: Array<Record<string, unknown>> = [];
        for (const alarm of opts.alarms) {
          const prior = this.registry.get(alarm.alarmId);
          if (prior && prior.seq > opts.seq) {
            results.push({ alarmId: alarm.alarmId, armed: false, error: 'stale' });
            continue;
          }
          const same = Boolean(prior?.active && prior.revision === alarm.revision);
          if (alarm.retainOnly && !prior?.active) {
            continue;
          }
          this.registry.set(alarm.alarmId, {
            alarmId: alarm.alarmId, revision: alarm.revision, scope: opts.scope, seq: opts.seq, active: true,
            snoozeAtMs: same ? prior!.snoozeAtMs : 0, occurrences: alarm.occurrences,
            firedAtMs: same ? prior!.firedAtMs : [], snoozeMin: alarm.snoozeMin ?? 9,
          });
          results.push({ alarmId: alarm.alarmId, armed: alarm.occurrences.length > 0, exact: true, atMs: alarm.occurrences[0]?.atMs });
        }
        for (const id of opts.knownIds) {
          this.legacyStream.delete(id);
          this.legacyStream.delete(`snooze-${id}`);
        }
        this.pinRequests.push(Array.isArray(opts.pinnedAlarms) ? opts.pinnedAlarms.map(pin => ({ ...pin })) : null);
        if (Array.isArray(opts.pinnedAlarms)) this.setPinned(opts.pinnedAlarms);
        return {
          ok: true, results, cancelled, fired: this.fired,
          pendingUnpins: [...this.pendingUnpins].map(([alarmId, atMs]) => ({ alarmId, atMs })),
          pinnedNotifications: { allowed: this.pinNotificationsAllowed, shown: this.pinNotificationsAllowed ? this.shownPins() : [] },
        };
      },
      invalidateAlarm: async (opts: { alarmId: string; seq: number; reason?: string }) => {
        this.calls.push(`invalidate:${opts.alarmId}`);
        if (this.failInvalidate > 0) {
          this.failInvalidate--;
          throw new Error('bridge unavailable');
        }
        const prior = this.registry.get(opts.alarmId);
        this.registry.set(opts.alarmId, {
          alarmId: opts.alarmId, entryType: prior?.entryType, reason: opts.reason, revision: prior?.revision ?? '', scope: prior?.scope ?? '', active: false, snoozeAtMs: 0,
          seq: Math.max(opts.seq, prior?.seq ?? 0), occurrences: [], firedAtMs: prior?.firedAtMs ?? [], snoozeMin: prior?.snoozeMin ?? 9,
        });
        this.legacyStream.delete(opts.alarmId);
        this.legacyStream.delete(`snooze-${opts.alarmId}`);
        if (this.activeAlertId === opts.alarmId) this.activeAlertId = null;
        return { ok: true };
      },
      snoozeAlarm: async (opts: { alarmId: string; atMs: number }) => {
        const entry = this.registry.get(opts.alarmId);
        if (!entry?.active) return { ok: false };
        entry.snoozeAtMs = opts.atMs;
        return { ok: true };
      },
      claimOccurrence: async (opts: { alarmId: string; atMs: number }) => ({ claimed: this.claim(opts.alarmId, opts.atMs) }),
      scheduleNativeTimer: async (opts: { timerId: string; seq: number; remainingMs: number; targetWallMs: number }) => {
        this.timerCalls.push(`schedule:${opts.timerId}`);
        const prior = this.registry.get(opts.timerId);
        this.registry.set(opts.timerId, {
          alarmId: opts.timerId, entryType: 'timer', reason: '', revision: `timer|${opts.targetWallMs}|${opts.remainingMs}`,
          scope: 'timer', seq: Math.max(opts.seq, prior?.seq ?? 0), active: true, snoozeAtMs: 0,
          occurrences: [{ atMs: opts.targetWallMs, local: '' }], firedAtMs: [], snoozeMin: 0,
        });
        return { ok: true, exact: true, scheduleApi: 'setExactAndAllowWhileIdle' };
      },
      cancelNativeTimer: async (opts: { timerId: string; seq: number; reason?: string }) => {
        this.timerCalls.push(`cancel:${opts.timerId}`);
        const prior = this.registry.get(opts.timerId);
        this.registry.set(opts.timerId, {
          alarmId: opts.timerId, entryType: 'timer', reason: opts.reason ?? 'cancelled', revision: prior?.revision ?? '',
          scope: 'timer', seq: Math.max(opts.seq, prior?.seq ?? 0), active: false, snoozeAtMs: 0, occurrences: [],
          firedAtMs: prior?.firedAtMs ?? [], snoozeMin: 0,
        });
        if (this.activeAlertId === opts.timerId) this.activeAlertId = null;
        return { ok: true };
      },
      getAlarmRegistry: async () => ({
        initialized: true, activeAlertId: this.activeAlertId, entries: [...this.registry.values()], events: [],
      }),
    };
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        PlanadayAlarmAudio: alarmAudio,
        LocalNotifications: {
          requestPermissions: async () => ({ display: 'granted' }),
          checkPermissions: async () => ({ display: 'granted' }),
          createChannel: async () => undefined,
          schedule: async (opts: { notifications: Array<{ id: number; title: string; schedule?: { at: Date }; extra?: Record<string, unknown> }> }) => {
            for (const item of opts.notifications) {
              if (item.schedule) this.notifications.set(item.id, { title: item.title, at: item.schedule.at.getTime(), extra: item.extra });
            }
          },
          cancel: async (opts: { notifications: Array<{ id: number }> }) => {
            for (const item of opts.notifications) this.notifications.delete(item.id);
          },
          getPending: async () => ({
            notifications: [...this.notifications].map(([id, item]) => ({
              id, title: item.title, extra: item.extra, schedule: { at: new Date(item.at) },
            })),
          }),
        },
      },
    };
  }

  uninstall() {
    this.listeners.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  }

  /** PlanadayAlarmLedger.setPinned: a pin switched on after an Unpin tap clears the tap; a stale one does not. */
  private setPinned(incoming: Array<{ alarmId: string; sinceMs: number }>) {
    const next = new Map<string, number>();
    for (const pin of incoming) if (pin?.alarmId && next.size < 100) next.set(pin.alarmId, Math.max(0, pin.sinceMs));
    for (const [alarmId, atMs] of [...this.pendingUnpins]) {
      const since = next.get(alarmId);
      if (since === undefined || since > atMs) this.pendingUnpins.delete(alarmId);
    }
    for (const alarmId of [...this.dismissedPins.keys()]) if (!next.has(alarmId)) this.dismissedPins.delete(alarmId);
    this.pinned.clear();
    for (const [alarmId, since] of next) this.pinned.set(alarmId, since);
  }

  /** The next ring of an alarm Android holds, as PlanadayAlarmLedger.nextAtMs: the snooze when it comes first. */
  nextRingMs(id: string): number {
    const entry = this.registry.get(id);
    if (!entry?.active || entry.entryType === 'timer') return 0;
    const now = Date.now();
    const next = entry.occurrences.map(item => item.atMs).filter(atMs => atMs > now && !entry.firedAtMs.includes(atMs)).sort((a, b) => a - b)[0] ?? 0;
    if (entry.snoozeAtMs > now && (next === 0 || entry.snoozeAtMs < next)) return entry.snoozeAtMs;
    return next;
  }

  /** PlanadayAlarmLedger.computePinned: the alarm IDs whose pinned notification is in the shade now, in ring order. */
  shownPins(): string[] {
    const shown: Array<{ alarmId: string; atMs: number }> = [];
    for (const alarmId of this.pinned.keys()) {
      if (this.pendingUnpins.has(alarmId)) continue;
      const atMs = this.nextRingMs(alarmId);
      if (atMs <= 0 || this.dismissedPins.get(alarmId) === atMs) continue;
      shown.push({ alarmId, atMs });
    }
    return shown.sort((a, b) => a.atMs - b.atMs || a.alarmId.localeCompare(b.alarmId)).map(item => item.alarmId);
  }

  /** The user taps Unpin on a pinned notification (PlanadayAlarmReceiver, then PlanadayAlarmLedger.unpin). */
  tapUnpin(alarmId: string, atMs = Date.now()): boolean {
    if (!this.pinned.has(alarmId) || this.pendingUnpins.has(alarmId)) return false;
    this.pendingUnpins.set(alarmId, atMs);
    this.dismissedPins.delete(alarmId);
    this.emit({ alertId: alarmId, action: 'unpin_notification', timestampMs: atMs, handled: true });
    return true;
  }

  /** The user swipes a pinned notification away. Only that ring is hidden; the pin stays. */
  swipePin(alarmId: string): boolean {
    const atMs = this.nextRingMs(alarmId);
    if (!this.pinned.has(alarmId) || atMs <= 0) return false;
    this.dismissedPins.set(alarmId, atMs);
    return true;
  }

  emit(event: AlarmEvent) {
    for (const listener of this.listeners) listener(event);
  }

  /** Same checks, in the same order, as PlanadayAlarmLedger.claim: the open planner asks to ring one occurrence. */
  claim(id: string, atMs: number): boolean {
    const entry = this.registry.get(id);
    if (entry?.firedAtMs.includes(atMs)) return false;
    if (!entry || !entry.active) return true;
    entry.firedAtMs.push(atMs);
    if (entry.entryType === 'timer') {
      entry.active = false;
      entry.reason = 'completed';
    }
    return true;
  }

  /** Android delivers a countdown timer (PlanadayAlarmLedger.decide for KIND_TIMER). True when it rings. */
  fireTimer(id: string): boolean {
    const entry = this.registry.get(id);
    const atMs = entry?.occurrences[0]?.atMs;
    if (!entry || entry.entryType !== 'timer' || !entry.active || atMs === undefined || entry.firedAtMs.includes(atMs)) return false;
    entry.firedAtMs.push(atMs);
    entry.active = false;
    entry.reason = 'completed';
    this.activeAlertId = id;
    this.started.push(id);
    return true;
  }

  isTimerArmed(id: string) {
    const entry = this.registry.get(id);
    return Boolean(entry?.entryType === 'timer' && entry.active);
  }

  private managedArmed(id: string) {
    const entry = this.registry.get(id);
    return Boolean(entry?.active && (entry.occurrences.some(item => item.atMs > Date.now()) || entry.snoozeAtMs > Date.now()));
  }

  isArmed(id: string) {
    return this.managedArmed(id) || this.legacyStream.has(id);
  }

  hasSnooze(id: string) {
    const entry = this.registry.get(id);
    return Boolean(entry?.active && entry.snoozeAtMs > Date.now()) ||
      this.legacyStream.has(`snooze-${id}`) || this.notifications.has(notificationId(`snooze-${id}`));
  }

  /** True when any registration could still ring, vibrate or notify for this alarm. */
  wouldAlert(id: string) {
    return this.isArmed(id) || this.hasSnooze(id) || this.notifications.has(notificationId(id)) || this.activeAlertId === id;
  }

  audibleSchedulers(id: string) {
    return Number(this.managedArmed(id)) + Number(this.legacyStream.has(id)) + Number(this.notifications.has(notificationId(id)));
  }

  seedLegacy(id: string, atMs: number) {
    this.legacyStream.set(id, atMs);
    this.notifications.set(notificationId(id), { title: 'Planaday Alarm: earlier version', at: atMs });
  }

  /** Android delivers the alarm, then the user taps Snooze on the notification. */
  async ringAndSnooze(id: string) {
    const entry = this.registry.get(id);
    this.activeAlertId = null;
    if (entry?.active) {
      entry.snoozeAtMs = Date.now() + entry.snoozeMin * 60_000;
      this.emit({ alertId: id, action: 'snooze', timestampMs: Date.now(), handled: true });
    } else {
      this.emit({ alertId: id, action: 'snooze', timestampMs: Date.now() });
    }
  }
}
