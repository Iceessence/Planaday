import type { SyncDatabase } from './db.js';
import { PushDelivery, type PushPriority } from './pushDelivery.js';
import { PushCredential } from './pushCredential.js';

export interface PushConfig {
  ntfyPushUrl: string;
  timeZone: string;
  notifyTimers: boolean;
  notifyAlarms: boolean;
  notifyEvents: boolean;
  eventLeadMinutes: number;
  notifyChores: boolean;
  choreReminderTime: string;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Background Server Push Scheduler:
 * Runs inside the Docker container even when Chrome/phones are completely closed.
 * Pushes high-priority notifications to user's ntfy.sh or webhook URL for:
 *   1. Active synced Countdown Timers
 *   2. Enabled Smart Alarms
 *   3. Upcoming Calendar Events (configurable lead minutes before start!)
 *   4. Daily Chores Due & Overdue Digest (at configurable HH:MM!)
 */
export class ServerAlarmScheduler {
  private timer: NodeJS.Timeout | null = null;
  private activeTick: Promise<void> | undefined;
  private readonly delivery: PushDelivery;
  private readonly credential: PushCredential;
  private invalidTimeZoneReported = false;
  private stopping = false;

  constructor(private readonly syncDb: SyncDatabase, private readonly log: (event: string, details?: Record<string, unknown>) => void) {
    this.delivery = new PushDelivery(syncDb, log);
    this.credential = new PushCredential(syncDb, log);
  }

  public getConfig(): PushConfig {
    const boolMeta = (k: string, def: boolean) => {
      const v = this.syncDb.getMeta(k);
      if (v === null || v === undefined) return def;
      return v !== 'false';
    };
    const savedLead = this.syncDb.getMeta('push_event_lead_min');
    const leadRaw = savedLead === null || savedLead === undefined ? 15 : Number(savedLead);
    return {
      ntfyPushUrl: this.credential.value,
      timeZone: this.syncDb.getMeta('push_tz') ?? process.env.TZ ?? 'America/Los_Angeles',
      notifyTimers: boolMeta('push_notify_timers', true),
      notifyAlarms: boolMeta('push_notify_alarms', true),
      notifyEvents: boolMeta('push_notify_events', true),
      eventLeadMinutes: Number.isFinite(leadRaw) && leadRaw >= 0 ? leadRaw : 15,
      notifyChores: boolMeta('push_notify_chores', true),
      choreReminderTime: this.syncDb.getMeta('push_chore_time') ?? '09:00',
    };
  }

  public setConfig(cfg: Partial<PushConfig>): PushConfig {
    if (typeof cfg.ntfyPushUrl === 'string') this.credential.save(cfg.ntfyPushUrl.trim());
    if (cfg.timeZone !== undefined && cfg.timeZone.trim()) this.syncDb.setMeta('push_tz', cfg.timeZone.trim());
    if (cfg.notifyTimers !== undefined) this.syncDb.setMeta('push_notify_timers', String(Boolean(cfg.notifyTimers)));
    if (cfg.notifyAlarms !== undefined) this.syncDb.setMeta('push_notify_alarms', String(Boolean(cfg.notifyAlarms)));
    if (cfg.notifyEvents !== undefined) this.syncDb.setMeta('push_notify_events', String(Boolean(cfg.notifyEvents)));
    if (cfg.eventLeadMinutes !== undefined && Number.isFinite(cfg.eventLeadMinutes)) {
      this.syncDb.setMeta('push_event_lead_min', String(Math.max(0, Math.min(180, Math.round(cfg.eventLeadMinutes)))));
    }
    if (cfg.notifyChores !== undefined) this.syncDb.setMeta('push_notify_chores', String(Boolean(cfg.notifyChores)));
    if (cfg.choreReminderTime !== undefined && /^\d{2}:\d{2}$/.test(cfg.choreReminderTime)) {
      this.syncDb.setMeta('push_chore_time', cfg.choreReminderTime);
    }
    return this.getConfig();
  }

  public start(): void {
    if (this.timer || this.stopping) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => this.log('notification_scheduler_failed'));
    }, 15000);
  }

  public async stop(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer ?? undefined);
    this.timer = null;
    await this.delivery.stop()?.catch(() => this.log('notification_scheduler_failed'));
    await this.activeTick?.catch(() => this.log('notification_scheduler_failed'));
  }

  public diagnostics() {
    return { ...this.delivery.diagnostics(this.credential.value), credentialStorage: this.credential.storage };
  }

  public publicConfig() {
    const { ntfyPushUrl, ...config } = this.getConfig();
    return { ...config, destinationConfigured: Boolean(ntfyPushUrl), credentialStorage: this.credential.storage };
  }

  public testDelivery() {
    const url = this.getConfig().ntfyPushUrl;
    if (!url) return { ok: false, error: 'Configure a notification destination first.' };
    return this.delivery.send(url, 'Planaday Push Test', 'Background notifications from Planaday are connected.', 'high', ['white_check_mark']);
  }

  private async sendPush(title: string, message: string, priority: PushPriority): Promise<void> {
    const { ntfyPushUrl } = this.getConfig();
    if (ntfyPushUrl) await this.delivery.send(ntfyPushUrl, title, message, priority, ['alarm_clock', 'calendar']);
  }

  public tick(now = new Date()): Promise<void> {
    if (this.stopping) return Promise.resolve();
    this.activeTick ??= this.deliverDue(now).finally(() => { this.activeTick = undefined; });
    return this.activeTick;
  }

  private async deliverDue(now: Date): Promise<void> {
    const cfg = this.getConfig();
    if (!cfg.ntfyPushUrl) return;

    const nowMs = now.getTime();
    this.syncDb.pruneNotificationOccurrences(nowMs);
    const claim = (key: string) => !this.stopping && this.syncDb.claimNotificationOccurrence(key, nowMs + 48 * 60 * 60 * 1000);

    // 1. Active synced countdown timers
    if (cfg.notifyTimers) {
      const timers = this.syncDb.getActiveRecordsByType('timer');
      for (const t of timers) {
        if (t.status !== 'active') continue;
        const payload = (t.payload ?? {}) as { targetEndMs?: number | null };
        if (typeof payload.targetEndMs === 'number' && payload.targetEndMs <= nowMs && nowMs - payload.targetEndMs < 90_000) {
          const key = `timer:${t.id}:${payload.targetEndMs}`;
          if (claim(key)) {
            await this.sendPush(`Timer Finished: ${t.title}`, `Your Planaday timer "${t.title}" has completed!`, 'high');
          }
        }
      }
    }

    // Resolve current local date, weekday (0=Sun..6=Sat), & HH:MM in user's configured timezone
    let currentHHMM = '';
    let currentDate = '';
    let currentWeekday = 0;
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: cfg.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
      currentDate = `${get('year')}-${get('month')}-${get('day')}`;
      const h = get('hour') === '24' ? '00' : get('hour');
      currentHHMM = `${h}:${get('minute')}`;
      const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      currentWeekday = wdMap[get('weekday')] ?? now.getDay();
      this.invalidTimeZoneReported = false;
    } catch {
      if (!this.invalidTimeZoneReported) this.log('notification_schedule_configuration_invalid');
      this.invalidTimeZoneReported = true;
      return;
    }
    const nowMin = hhmmToMinutes(currentHHMM);

    // 2. Enabled Smart Alarms (respects scheduled one-time dates & repeat days of week!)
    if (cfg.notifyAlarms) {
      const alarms = this.syncDb.getActiveRecordsByType('alarm');
      for (const a of alarms) {
        const p = (a.payload ?? {}) as {
          time?: string;
          enabled?: boolean;
          skipNext?: boolean;
          skippedOccurrences?: Array<{ key?: string; skippedAtMs?: number; revision?: string }>;
          unskippedOccurrences?: Array<{ key?: string; restoredAtMs?: number }>;
          profile?: string;
          scheduleType?: 'recurring' | 'once';
          scheduleDate?: string | null;
          repeatDays?: number[];
        };
        if (a.status !== 'active' || !p.enabled || p.skipNext || !p.time) continue;
        if (p.time !== currentHHMM) continue;
        if (p.scheduleType === 'once' && p.scheduleDate && p.scheduleDate !== currentDate) continue;
        if (p.scheduleType !== 'once' && Array.isArray(p.repeatDays) && p.repeatDays.length > 0 && !p.repeatDays.includes(currentWeekday)) {
          continue;
        }
        const occKey = `${currentDate}T${currentHHMM}`;
        const curRev = [
          p.scheduleType === 'once' ? 'once' : 'recurring',
          p.time,
          p.scheduleType === 'once' ? (p.scheduleDate ?? 'next') : (Array.isArray(p.repeatDays) ? [...new Set(p.repeatDays)].sort((x, y) => x - y) : [0, 1, 2, 3, 4, 5, 6]).join(''),
          '',
        ].join('|');
        if (Array.isArray(p.skippedOccurrences)) {
          const skipHit = p.skippedOccurrences.find(
            s => s && s.key === occKey && (!s.revision || s.revision === curRev)
          );
          if (skipHit) {
            const skipStamp = typeof skipHit.skippedAtMs === 'number' ? skipHit.skippedAtMs : 0;
            const restoreHit = Array.isArray(p.unskippedOccurrences)
              ? p.unskippedOccurrences.find(u => u && u.key === occKey && typeof u.restoredAtMs === 'number' && u.restoredAtMs > skipStamp)
              : undefined;
            if (!restoreHit) continue;
          }
        }
        const key = `alarm:${a.id}:${currentDate}:${currentHHMM}`;
        // Earlier pushes in this pass can give an alarm time to be deleted or switched off.
        const current = this.syncDb.getRecordById(a.id);
        if (!current || current.deletedAt || current.status !== 'active' ||
          !(current.payload as { enabled?: boolean } | undefined)?.enabled) continue;
        if (claim(key)) {
          await this.sendPush(
            `Planaday Alarm: ${a.title}`,
            `${p.time} (${p.profile || 'Alarm'}) — Open Planaday to start your day.`,
            'urgent'
          );
        }
      }
    }

    // 3. Upcoming Calendar Events (configurable lead minutes before start)
    if (cfg.notifyEvents) {
      const events = this.syncDb.getActiveRecordsByType('event');
      for (const ev of events) {
        if (ev.status !== 'active') continue;
        const p = (ev.payload ?? {}) as {
          startDate?: string;
          startTime?: string;
          allDay?: boolean;
          remindersMin?: number[];
          location?: string;
        };
        if (p.allDay || !p.startTime || p.startDate !== currentDate) continue;
        const startMin = hhmmToMinutes(p.startTime);
        const leads = p.remindersMin?.length ? p.remindersMin : [cfg.eventLeadMinutes];
        for (const lead of leads) {
          if (startMin - lead === nowMin) {
            const key = `event:${ev.id}:${currentDate}:${lead}`;
            if (claim(key)) {
              const when = lead === 0 ? 'starting now' : `in ${lead} min (${p.startTime})`;
              await this.sendPush(
                `Upcoming Event: ${ev.title}`,
                `${ev.title} is ${when}${p.location ? ` · ${p.location}` : ''}`,
                'high'
              );
            }
          }
        }
      }
    }

    // 4. Daily Due / Overdue Chores Reminder
    if (cfg.notifyChores && currentHHMM === cfg.choreReminderTime) {
      const key = `chores:${currentDate}:${cfg.choreReminderTime}`;
      const chores = this.syncDb.getActiveRecordsByType('chore');
      const due = chores.filter((c) => {
        const p = (c.payload ?? {}) as { nextDueDate?: string; paused?: boolean };
        return c.status === 'active' && !p.paused && p.nextDueDate && p.nextDueDate <= currentDate;
      });
      if (due.length > 0 && claim(key)) {
        const names = due.slice(0, 4).map((c) => c.title).join(', ');
        await this.sendPush(
          `Planaday Chores Due (${due.length})`,
          `Due or overdue today: ${names}${due.length > 4 ? ` +${due.length - 4} more` : ''}`,
          'default'
        );
      }
    }

    // 5. Scheduled Medication Reminders
    if (cfg.notifyAlarms) {
      const meds = this.syncDb.getActiveRecordsByType('medication');
      for (const m of meds) {
        if (m.status !== 'active') continue;
        const p = (m.payload ?? {}) as {
          dose?: string;
          timeOfDay?: string;
          secondTimeOfDay?: string;
          reminderEnabled?: boolean;
          skippedLog?: Array<{ date: string }>;
        };
        if (p.reminderEnabled === false) continue;
        if ((p.skippedLog ?? []).some((s) => s.date === currentDate)) continue;
        const times = [p.timeOfDay, p.secondTimeOfDay].filter((t): t is string => Boolean(t));
        for (const t of times) {
          if (t === currentHHMM) {
            const key = `med:${m.id}:${currentDate}:${t}`;
            if (claim(key)) {
              await this.sendPush(
                `Medication Reminder: ${m.title}`,
                `Time to take ${m.title} (${p.dose || 'scheduled dose'}) at ${t}`,
                'high'
              );
            }
          }
        }
      }
    }

  }
}
