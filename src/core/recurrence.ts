import { addDaysIso, diffDaysIso, getWeekdayIso, resolveAnnualFloatingDate } from './temporal';
import type { ChoreIntervalUnit, ChorePayload, LifeRecord, ModuleCustomizationPrefs, RecurrenceRule } from './types';

export const CHORE_INTERVAL_UNITS: readonly ChoreIntervalUnit[] = ['days', 'weeks', 'months', 'years'];

export const CHORE_INTERVAL_MAX: Record<ChoreIntervalUnit, number> = {
  days: 3650,
  weeks: 520,
  months: 120,
  years: 10,
};

export function isChoreIntervalUnit(value: unknown): value is ChoreIntervalUnit {
  return value === 'days' || value === 'weeks' || value === 'months' || value === 'years';
}

export function formatChoreDuration(value: number, unit: ChoreIntervalUnit): string {
  const n = Math.max(1, Math.round(value));
  const singular: Record<ChoreIntervalUnit, string> = {
    days: 'day',
    weeks: 'week',
    months: 'month',
    years: 'year',
  };
  return `${n} ${n === 1 ? singular[unit] : unit}`;
}

export function formatChoreQuickSnoozeLabel(value: number, unit: ChoreIntervalUnit): string {
  return `Snooze ${formatChoreDuration(value, unit)}`;
}

/**
 * Resolves a chore's explicit recurrence value and unit without silently converting `30 days` to `1 month`
 * or `365 days` to `1 year`. Pre-5.1.6 chores lacking `intervalUnit`/`intervalValue` stay in `'days'`.
 */
export function normalizeChoreInterval(
  chore: Pick<ChorePayload, 'intervalDays' | 'intervalValue' | 'intervalUnit'>
): { value: number; unit: ChoreIntervalUnit; configured: boolean } {
  const unit: ChoreIntervalUnit = isChoreIntervalUnit(chore.intervalUnit) ? chore.intervalUnit : 'days';
  const max = CHORE_INTERVAL_MAX[unit];
  if (typeof chore.intervalValue === 'number' && Number.isFinite(chore.intervalValue) && chore.intervalValue >= 1) {
    return { value: Math.max(1, Math.min(max, Math.round(chore.intervalValue))), unit, configured: true };
  }
  const rawDays = Number(chore.intervalDays);
  if (Number.isFinite(rawDays) && rawDays >= 1) {
    return { value: Math.max(1, Math.min(max, Math.round(rawDays))), unit, configured: true };
  }
  return { value: 7, unit: 'days', configured: false };
}

/** Keeps legacy `intervalDays` exact for days/weeks without ever writing 30-day/365-day approximations. */
export function legacyIntervalDaysFor(
  value: number,
  unit: ChoreIntervalUnit,
  previousIntervalDays?: number
): number {
  const max = CHORE_INTERVAL_MAX[unit];
  const n = Math.max(1, Math.min(max, Math.round(value)));
  if (unit === 'days') return n;
  if (unit === 'weeks') return Math.min(3650, n * 7);
  return typeof previousIntervalDays === 'number' && Number.isFinite(previousIntervalDays) && previousIntervalDays >= 0
    ? Math.round(previousIntervalDays)
    : 0;
}

export function formatChoreCadence(
  chore: Pick<ChorePayload, 'intervalDays' | 'intervalValue' | 'intervalUnit'>
): string {
  const { value, unit, configured } = normalizeChoreInterval(chore);
  return configured ? `every ${formatChoreDuration(value, unit)}` : 'interval unconfigured';
}

export function resolveGlobalChoreDefaultInterval(
  prefs?: Partial<Pick<ModuleCustomizationPrefs, 'defaultChoreIntervalDays' | 'defaultChoreIntervalValue' | 'defaultChoreIntervalUnit'>>
): { value: number; unit: ChoreIntervalUnit } {
  const unit: ChoreIntervalUnit = isChoreIntervalUnit(prefs?.defaultChoreIntervalUnit) ? prefs.defaultChoreIntervalUnit : 'days';
  const max = CHORE_INTERVAL_MAX[unit];
  const raw = typeof prefs?.defaultChoreIntervalValue === 'number' && Number.isFinite(prefs.defaultChoreIntervalValue) && prefs.defaultChoreIntervalValue >= 1
    ? prefs.defaultChoreIntervalValue
    : (typeof prefs?.defaultChoreIntervalDays === 'number' && Number.isFinite(prefs.defaultChoreIntervalDays) && prefs.defaultChoreIntervalDays >= 1
      ? prefs.defaultChoreIntervalDays
      : 7);
  return { value: Math.max(1, Math.min(max, Math.round(raw))), unit };
}

/** Preserves the historical 2-day global default snooze for existing installations when unset. */
export function resolveGlobalChoreSnooze(
  prefs?: Partial<Pick<ModuleCustomizationPrefs, 'defaultChoreSnoozeValue' | 'defaultChoreSnoozeUnit'>>
): { value: number; unit: ChoreIntervalUnit } {
  const unit: ChoreIntervalUnit = isChoreIntervalUnit(prefs?.defaultChoreSnoozeUnit) ? prefs.defaultChoreSnoozeUnit : 'days';
  const max = CHORE_INTERVAL_MAX[unit];
  const raw = typeof prefs?.defaultChoreSnoozeValue === 'number' && Number.isFinite(prefs.defaultChoreSnoozeValue) && prefs.defaultChoreSnoozeValue >= 1
    ? prefs.defaultChoreSnoozeValue
    : 2;
  return { value: Math.max(1, Math.min(max, Math.round(raw))), unit };
}

/** Resolves the effective quick-snooze duration for a chore (custom override or inherited global default). */
export function resolveEffectiveChoreSnooze(
  chore: Pick<ChorePayload, 'snoozeMode' | 'snoozeValue' | 'snoozeUnit'>,
  globalPrefs?: Partial<Pick<ModuleCustomizationPrefs, 'defaultChoreSnoozeValue' | 'defaultChoreSnoozeUnit'>>
): { value: number; unit: ChoreIntervalUnit; source: 'global' | 'custom' } {
  if (
    chore.snoozeMode === 'custom' &&
    isChoreIntervalUnit(chore.snoozeUnit) &&
    typeof chore.snoozeValue === 'number' &&
    Number.isFinite(chore.snoozeValue) &&
    chore.snoozeValue >= 1
  ) {
    const max = CHORE_INTERVAL_MAX[chore.snoozeUnit];
    return {
      value: Math.max(1, Math.min(max, Math.round(chore.snoozeValue))),
      unit: chore.snoozeUnit,
      source: 'custom',
    };
  }
  const g = resolveGlobalChoreSnooze(globalPrefs);
  return { ...g, source: 'global' };
}

/**
 * Pure UTC calendar arithmetic for ISO dates (YYYY-MM-DD), immune to DST 23h/25h transitions.
 * - `days`: exact calendar days
 * - `weeks`: exact 7-day calendar weeks
 * - `months`: true calendar months with month-end clamping (Jan 31 + 1m -> Feb 28/29; optional `anchorDay` preserves 31st across fixed series)
 * - `years`: true calendar years with leap-day clamping (Feb 29 + 1y -> Feb 28; Feb 29 + 4y -> Feb 29)
 */
export function addCalendarIntervalIso(
  dateIso: string,
  amount: number,
  unit: ChoreIntervalUnit,
  anchorDay?: number
): string {
  const n = Math.trunc(amount);
  if (n === 0) return dateIso;
  if (unit === 'days') return addDaysIso(dateIso, n);
  if (unit === 'weeks') return addDaysIso(dateIso, n * 7);
  const [y, m, d] = dateIso.split('-').map(Number);
  const desiredDay = anchorDay && Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : d;
  if (unit === 'months') {
    const totalMonths = y * 12 + (m - 1) + n;
    const ty = Math.floor(totalMonths / 12);
    const tm = ((totalMonths % 12) + 12) % 12 + 1;
    const td = Math.min(desiredDay, daysInMonth(ty, tm));
    return `${String(ty).padStart(4, '0')}-${String(tm).padStart(2, '0')}-${String(td).padStart(2, '0')}`;
  }
  const ty = y + n;
  const td = Math.min(desiredDay, daysInMonth(ty, m));
  return `${String(ty).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(td).padStart(2, '0')}`;
}

export function subtractCalendarIntervalIso(
  dateIso: string,
  amount: number,
  unit: ChoreIntervalUnit,
  anchorDay?: number
): string {
  return addCalendarIntervalIso(dateIso, -Math.abs(Math.trunc(amount)), unit, anchorDay);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function getNthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): string | null {
  const totalDays = daysInMonth(year, month);
  const matching: number[] = [];
  for (let d = 1; d <= totalDays; d++) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (getWeekdayIso(iso) === weekday) matching.push(d);
  }
  if (matching.length === 0) return null;
  const chosen = nth < 0 ? matching[matching.length + nth] : matching[nth - 1];
  if (!chosen) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(chosen).padStart(2, '0')}`;
}

function getFirstBusinessDay(year: number, month: number): string {
  for (let d = 1; d <= 7; d++) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const w = getWeekdayIso(iso);
    if (w !== 0 && w !== 6) return iso;
  }
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

/**
 * Generates recurring occurrence dates (YYYY-MM-DD) within [rangeStart, rangeEnd] or up to maxCount.
 * Supports daily/weekly/monthly/yearly, interval N, multiple weekdays, nth/last weekday,
 * first business day, until/count, skip weekends, exceptions (EXDATE), and Feb 29 policy.
 */
export function expandRecurrenceDates(
  startDate: string,
  rule: RecurrenceRule | null | undefined,
  options: { rangeStart?: string; rangeEnd?: string; maxCount?: number } = {}
): string[] {
  const rangeStart = options.rangeStart ?? startDate;
  const rangeEnd = options.rangeEnd ?? addDaysIso(startDate, 366);
  const maxCount = options.maxCount ?? Infinity;
  if (maxCount <= 0 || rangeEnd < rangeStart) return [];

  if (!rule) {
    return startDate >= rangeStart && startDate <= rangeEnd ? [startDate] : [];
  }

  const interval = Math.max(1, Math.floor(Number.isFinite(rule.interval) ? rule.interval : 1));
  const exceptions = new Set(rule.exceptions ?? []);
  const results: string[] = [];
  let generatedTotal = 0;

  const pushCandidate = (iso: string): boolean => {
    if (iso < startDate) return true;
    if (rule.until && iso > rule.until) return false;
    if (rule.count && generatedTotal >= rule.count) return false;

    if (rule.skipWeekends) {
      const w = getWeekdayIso(iso);
      if (w === 0 || w === 6) return true;
    }

    generatedTotal++;
    if (!exceptions.has(iso) && iso >= rangeStart && iso <= rangeEnd) {
      results.push(iso);
    }
    if (results.length >= maxCount) return false;
    if (iso > rangeEnd && !rule.count) return false;
    return true;
  };

  if (rule.freq === 'daily') {
    const offset = rule.count ? 0 : Math.max(0, Math.ceil(diffDaysIso(startDate, rangeStart) / interval));
    let cur = addDaysIso(startDate, offset * interval);
    for (let step = 0; cur <= rangeEnd && step < 1_000_000; step++) {
      if (!pushCandidate(cur)) break;
      if (cur > rangeEnd) break;
      cur = addDaysIso(cur, interval);
    }
    return results;
  }

  if (rule.freq === 'weekly') {
    const weekdays = rule.byWeekday && rule.byWeekday.length > 0 ? Array.from(new Set(rule.byWeekday.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))).sort() : [getWeekdayIso(startDate)];
    const startDow = getWeekdayIso(startDate);
    let weekStart = addDaysIso(startDate, -startDow); // Sunday of start week
    if (!rule.count) weekStart = addDaysIso(weekStart, Math.max(0, Math.floor(diffDaysIso(weekStart, rangeStart) / (7 * interval))) * 7 * interval);
    for (let w = 0; weekStart <= rangeEnd && w < 150_000; w++) {
      let shouldStop = false;
      for (const wd of weekdays) {
        const candidate = addDaysIso(weekStart, wd);
        if (candidate < startDate) continue;
        if (!pushCandidate(candidate)) {
          shouldStop = true;
          break;
        }
      }
      if (shouldStop || weekStart > rangeEnd) break;
      weekStart = addDaysIso(weekStart, 7 * interval);
    }
    return results;
  }

  if (rule.freq === 'monthly') {
    const [sy, sm, sd] = startDate.split('-').map(Number);
    let totalMonths = sy * 12 + (sm - 1);
    const [ry, rm] = rangeStart.split('-').map(Number);
    if (!rule.count) totalMonths += Math.max(0, Math.floor((ry * 12 + rm - 1 - totalMonths) / interval)) * interval;
    for (let i = 0; i < 120_000; i++) {
      const y = Math.floor(totalMonths / 12);
      const m = (totalMonths % 12) + 1;
      if (`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01` > rangeEnd || y > 9999) break;
      let candidate: string | null = null;
      if (rule.firstBusinessDay) {
        candidate = getFirstBusinessDay(y, m);
      } else if (rule.bySetPos && rule.byWeekday?.length) {
        candidate = getNthWeekdayOfMonth(y, m, rule.byWeekday[0], rule.bySetPos);
      } else {
        const clamped = Math.min(sd, daysInMonth(y, m));
        candidate = `${y}-${String(m).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
      }
      if (candidate && !pushCandidate(candidate)) break;
      if (candidate && candidate > rangeEnd) break;
      totalMonths += interval;
    }
    return results;
  }

  if (rule.freq === 'yearly') {
    const [sy, sm, sd] = startDate.split('-').map(Number);
    const firstYear = rule.count ? sy : sy + Math.max(0, Math.floor((Number(rangeStart.slice(0, 4)) - sy) / interval)) * interval;
    for (let y = firstYear; y <= Number(rangeEnd.slice(0, 4)); y += interval) {
      const candidate = resolveAnnualFloatingDate(sm, sd, y, rule.feb29Policy ?? 'feb28');
      if (candidate) {
        if (!pushCandidate(candidate)) break;
        if (candidate > rangeEnd) break;
      }
    }
    return results;
  }

  return results;
}

export function previewNextOccurrences(startDate: string, rule: RecurrenceRule, count = 5): string[] {
  return expandRecurrenceDates(startDate, rule, {
    rangeStart: startDate,
    rangeEnd: addDaysIso(startDate, 365 * 6),
    maxCount: count,
  });
}

// --- Completion-Based Chore Engine (Section 09.02) ---

export function getSeasonForDate(dateIso: string): 'spring' | 'summer' | 'fall' | 'winter' {
  const m = Number(dateIso.slice(5, 7));
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'fall';
  return 'winter';
}

/**
 * Signature completion-based chore engine:
 * Completing a chore late recalculates the next due date from the ACTUAL completion date!
 * Example: due Monday, done Wednesday on a 2-day interval -> next due Friday.
 */
export function computeNextChoreDueDate(
  chore: ChorePayload,
  completionDateIso: string
): string {
  const { value, unit } = normalizeChoreInterval(chore);

  switch (chore.choreMode) {
    case 'after_completion':
      return addCalendarIntervalIso(completionDateIso, value, unit);
    case 'fixed': {
      const base = chore.nextDueDate || completionDateIso;
      if (unit === 'days' || unit === 'weeks') {
        const stepDays = unit === 'weeks' ? value * 7 : value;
        return addDaysIso(base, Math.max(1, Math.floor(diffDaysIso(base, completionDateIso) / stepDays) + 1) * stepDays);
      }
      const anchorDay = chore.recurrenceAnchorDay ?? Number(base.slice(8, 10));
      let step = 1;
      let cand = addCalendarIntervalIso(base, value, unit, anchorDay);
      // Advance strictly past completionDateIso without losing the original calendar anchor day (e.g. 31st).
      while (cand <= completionDateIso && step < 2400) {
        step++;
        cand = addCalendarIntervalIso(base, step * value, unit, anchorDay);
      }
      return cand;
    }
    case 'weekdays': {
      let cand = addDaysIso(completionDateIso, 1);
      while ([0, 6].includes(getWeekdayIso(cand))) {
        cand = addDaysIso(cand, 1);
      }
      return cand;
    }
    case 'monthly_nth': {
      const [y, m] = completionDateIso.split('-').map(Number);
      const nextM = m === 12 ? 1 : m + 1;
      const nextY = m === 12 ? y + 1 : y;
      return getNthWeekdayOfMonth(nextY, nextM, 6, -1) ?? addCalendarIntervalIso(completionDateIso, 1, 'months');
    }
    case 'usage_counter':
      return addCalendarIntervalIso(completionDateIso, value, unit);
    case 'elapsed_hours': {
      const days = Math.max(1, Math.ceil((chore.elapsedHoursTarget ?? 48) / 24));
      return addDaysIso(completionDateIso, days);
    }
    case 'seasonal': {
      let cand = addCalendarIntervalIso(completionDateIso, value, unit);
      if (chore.activeSeasons && chore.activeSeasons.length > 0) {
        for (let i = 0; i < 366; i++) {
          if (chore.activeSeasons.includes(getSeasonForDate(cand))) break;
          cand = addDaysIso(cand, 1);
        }
      }
      return cand;
    }
    default:
      return addCalendarIntervalIso(completionDateIso, value, unit);
  }
}

/**
 * Computes visual Freshness (0..100%) for a chore on any targetDate (supports Historical Date Replay!).
 */
export function computeChoreFreshnessAtDate(chore: ChorePayload, asOfDateIso: string): {
  freshnessPct: number;
  status: 'fresh' | 'due_soon' | 'due_today' | 'overdue' | 'paused';
  effectiveDueDate: string;
  explanation: string;
} {
  if (chore.paused) {
    return {
      freshnessPct: 100,
      status: 'paused',
      effectiveDueDate: chore.nextDueDate,
      explanation: 'Paused — excluded from active overdue alerts',
    };
  }

  // Usage-counter chores trigger due_today immediately once usageCount reaches usageTarget!
  if (chore.choreMode === 'usage_counter') {
    const target = Math.max(1, chore.usageTarget ?? 5);
    const current = Math.max(0, chore.usageCount ?? 0);
    if (current >= target) {
      return {
        freshnessPct: 15,
        status: 'due_today',
        effectiveDueDate: asOfDateIso,
        explanation: `Usage target reached (${current}/${target} uses)`,
      };
    }
    const pct = Math.min(100, Math.max(25, Math.round(((target - current) / target) * 100)));
    return {
      freshnessPct: pct,
      status: target - current === 1 ? 'due_soon' : 'fresh',
      effectiveDueDate: chore.nextDueDate,
      explanation: `${current}/${target} uses logged (${target - current} remaining)`,
    };
  }

  // Reconstruct historical state strictly from completion ledger entries on/before asOfDateIso
  const lastDone = (chore.completions ?? []).reduce<string | null>((latest, c) => c.completedDate <= asOfDateIso && (!latest || c.completedDate > latest) ? c.completedDate : latest, chore.lastCompletedDate && chore.lastCompletedDate <= asOfDateIso ? chore.lastCompletedDate : null);
  const { value: intervalVal, unit: intervalUnit, configured: hasInterval } = normalizeChoreInterval(chore);
  const cadenceLabel = hasInterval ? `every ${formatChoreDuration(intervalVal, intervalUnit)}` : 'scheduled';

  const nextCompletion = (chore.completions ?? []).reduce<ChorePayload['completions'][number] | undefined>(
    (next, c) => c.completedDate > asOfDateIso && (!next || c.completedAt < next.completedAt) ? c : next, undefined);
  let effectiveDue = nextCompletion?.scheduledDueDate ?? chore.nextDueDate;
  if (nextCompletion && !nextCompletion.scheduledDueDate && lastDone && chore.choreMode !== 'fixed') {
    effectiveDue = computeNextChoreDueDate(chore, lastDone);
  }
  if (!nextCompletion && chore.snoozedUntil && chore.snoozedUntil > effectiveDue) effectiveDue = chore.snoozedUntil;

  // Compute the true calendar cycle length in days for Room Health & freshness decay (no 30d/365d approximations).
  const cycleStart = lastDone && lastDone < effectiveDue
    ? lastDone
    : subtractCalendarIntervalIso(effectiveDue, intervalVal, intervalUnit, chore.recurrenceAnchorDay);
  const cycleDays = Math.max(1, diffDaysIso(cycleStart, effectiveDue));

  const daysUntilDue = diffDaysIso(asOfDateIso, effectiveDue);
  if (daysUntilDue < 0) {
    const overdueDays = Math.abs(daysUntilDue);
    const overdueFraction = Math.min(1, overdueDays / cycleDays);
    return {
      freshnessPct: Math.max(0, Math.round(25 * (1 - overdueFraction))),
      status: 'overdue',
      effectiveDueDate: effectiveDue,
      explanation: `${overdueDays}d past due (${hasInterval ? cadenceLabel : 'interval unconfigured'}${lastDone ? `, last done ${lastDone}` : ', never completed yet'})`,
    };
  }
  if (daysUntilDue === 0) {
    return {
      freshnessPct: 30,
      status: 'due_today',
      effectiveDueDate: effectiveDue,
      explanation: `Due today (${cadenceLabel}${lastDone ? `, last done ${lastDone}` : ', first cycle'})`,
    };
  }
  const pct = Math.min(100, Math.max(35, Math.round((daysUntilDue / cycleDays) * 100)));
  return {
    freshnessPct: pct,
    status: daysUntilDue <= 1 ? 'due_soon' : 'fresh',
    effectiveDueDate: effectiveDue,
    explanation: `Due in ${daysUntilDue}d (${cadenceLabel}${lastDone ? `, last done ${lastDone}` : ', awaiting first completion'})`,
  };
}

/**
 * Room Health: the average freshness of a room's active chores as of `asOfDateIso`, using only completions on or
 * before that date. Paused chores are left out (Prompt 1.3A): a paused chore is not being kept up, so counting it as
 * 100% fresh made neglected rooms look healthy. A room whose chores are all paused reports 100% with total 0.
 */
export function computeRoomHealthSummary(
  chores: Array<LifeRecord<ChorePayload>>,
  asOfDateIso: string
): Array<{ room: string; healthPct: number; overdueCount: number; dueTodayCount: number; total: number }> {
  const byRoom = new Map<string, Array<LifeRecord<ChorePayload>>>();
  for (const ch of chores) {
    if (ch.deletedAt) continue;
    const room = ch.payload.room || 'General';
    if (ch.payload.paused) {
      if (!byRoom.has(room)) byRoom.set(room, []);
      continue;
    }
    const arr = byRoom.get(room) ?? [];
    arr.push(ch);
    byRoom.set(room, arr);
  }

  return Array.from(byRoom.entries())
    .map(([room, list]) => {
      let sum = 0;
      let overdueCount = 0;
      let dueTodayCount = 0;
      for (const item of list) {
        const state = computeChoreFreshnessAtDate(item.payload, asOfDateIso);
        sum += state.freshnessPct;
        if (state.status === 'overdue') overdueCount++;
        if (state.status === 'due_today') dueTodayCount++;
      }
      return {
        room,
        healthPct: list.length ? Math.round(sum / list.length) : 100,
        overdueCount,
        dueTodayCount,
        total: list.length,
      };
    })
    .sort((a, b) => a.healthPct - b.healthPct);
}
