// Prompt 2.4 (UX-24-O1): date labels on long Phone lists.
//
// formatDateLocalized formats ISO dates through a cached formatter instead of PlainDate.toLocaleString, which built a
// new Intl formatter on every call. The text must stay exactly what Temporal produced, and Phone day labels, now kept
// per day and date, must still follow the day they are asked for.
import { describe, expect, it } from 'vitest';
import { phoneDayLabel, phoneDayPhrase } from '../src/components/Common/PhoneKit';
import { addDaysIso, computeLogicalDateIso, formatDateLocalized } from '../src/core/temporal';

const OPTIONS: Intl.DateTimeFormatOptions[] = [
  { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' },
  { weekday: 'long' },
  { weekday: 'short', month: 'short', day: 'numeric' },
  { month: 'short', day: 'numeric', year: 'numeric' },
  { month: 'long', year: 'numeric' },
  { day: 'numeric' },
];

describe('formatDateLocalized', () => {
  it('matches Temporal text for every date of a leap year and across locales', () => {
    const Temporal = globalThis.Temporal!;
    let date = '2028-01-01';
    for (let i = 0; i < 366; i += 1, date = addDaysIso(date, 1)) {
      for (const options of OPTIONS) {
        expect(formatDateLocalized(date, 'en-US', options)).toBe(Temporal.PlainDate.from(date).toLocaleString('en-US', options));
      }
    }
    for (const locale of ['en-GB', 'de-DE', 'fr-FR', 'ja-JP', 'pl-PL']) {
      for (const sample of ['0001-01-01', '0099-12-31', '1969-12-31', '1970-01-01', '2026-12-06', '9999-12-31']) {
        expect(formatDateLocalized(sample, locale)).toBe(Temporal.PlainDate.from(sample).toLocaleString(locale, OPTIONS[0]));
      }
    }
  });

  it('still rejects dates that do not exist', () => {
    expect(() => formatDateLocalized('2026-02-30')).toThrow(RangeError);
  });

  it('keeps cached formatters isolated across locales and option orders', () => {
    const en = formatDateLocalized('2026-12-06', 'en-US', { month: 'short', day: 'numeric' });
    const de = formatDateLocalized('2026-12-06', 'de-DE', { month: 'short', day: 'numeric' });
    const pl = formatDateLocalized('2026-12-06', 'pl-PL', { month: 'short', day: 'numeric' });
    expect(formatDateLocalized('2026-12-06', 'en-US', { day: 'numeric', month: 'short' })).toBe(en);
    expect(formatDateLocalized('2026-12-06', 'de-DE', { month: 'short', day: 'numeric' })).toBe(de);
    expect(formatDateLocalized('2026-12-06', 'pl-PL', { month: 'short', day: 'numeric' })).toBe(pl);
    expect(new Set([en, de, pl]).size).toBeGreaterThanOrEqual(2);
  });

  it('handles midnight rollover, dayBoundaryHour and DST transitions without stale cache dates', () => {
    // Spring-forward day in America/Los_Angeles (2026-03-08 02:00 -> 03:00 PDT)
    const beforeBoundary = Date.parse('2026-03-08T10:30:00Z'); // 03:30 PDT (< 4 AM boundary)
    const afterBoundary = Date.parse('2026-03-08T11:05:00Z');  // 04:05 PDT (>= 4 AM boundary)
    expect(computeLogicalDateIso(beforeBoundary, 4, 'America/Los_Angeles')).toBe('2026-03-07');
    expect(computeLogicalDateIso(afterBoundary, 4, 'America/Los_Angeles')).toBe('2026-03-08');
    // Fall-back day in America/Los_Angeles (2026-11-01)
    const beforeMidnight = Date.parse('2026-11-01T06:59:00Z'); // 2026-10-31 23:59 PDT
    const afterMidnight = Date.parse('2026-11-01T07:05:00Z');  // 2026-11-01 00:05 PDT
    expect(computeLogicalDateIso(beforeMidnight, 0, 'America/Los_Angeles')).toBe('2026-10-31');
    expect(computeLogicalDateIso(afterMidnight, 0, 'America/Los_Angeles')).toBe('2026-11-01');
  });
});

describe('phoneDayLabel', () => {
  it('names nearby days and shortens the rest', () => {
    const today = '2026-12-06'; // a Sunday
    expect(phoneDayLabel(today, today)).toBe('Today');
    expect(phoneDayLabel('2026-12-07', today)).toBe('Tomorrow');
    expect(phoneDayLabel('2026-12-05', today)).toBe('Yesterday');
    expect(phoneDayLabel('2026-12-09', today)).toBe('Wednesday');
    expect(phoneDayLabel('2026-12-20', today)).toBe('Sun, Dec 20');
    expect(phoneDayLabel('2027-01-04', today)).toBe('Jan 4, 2027');
    expect(phoneDayLabel('someday', today)).toBe('someday');
    expect(phoneDayPhrase('2026-12-07', today)).toBe('tomorrow');
    expect(phoneDayPhrase('2026-12-09', today)).toBe('Wednesday');
  });

  it('follows the logical day instead of reusing an earlier answer', () => {
    expect(phoneDayLabel('2026-12-07', '2026-12-06')).toBe('Tomorrow');
    expect(phoneDayLabel('2026-12-07', '2026-12-07')).toBe('Today');
    expect(phoneDayLabel('2026-12-07', '2026-12-08')).toBe('Yesterday');
    expect(phoneDayLabel('2026-12-07', '2026-12-06')).toBe('Tomorrow');
  });

  it('stays correct when many dates are labelled', () => {
    const today = '2026-12-06';
    let date = '2026-01-01';
    for (let i = 0; i < 1200; i += 1, date = addDaysIso(date, 1)) phoneDayLabel(date, today);
    expect(phoneDayLabel('2026-12-07', today)).toBe('Tomorrow');
    expect(phoneDayLabel('2026-12-20', today)).toBe('Sun, Dec 20');
  });
});
