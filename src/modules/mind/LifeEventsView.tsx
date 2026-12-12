import { trashWithFeedback } from '../../components/Common/trashAction';
import { requireViewText, useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useRef, useState } from 'react';
import { Cake, Edit3, Gift, Hourglass, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, updateRecord } from '../../core/repository';
import { diffDaysIso, resolveAnnualFloatingDate } from '../../core/temporal';
import { DialogActions, ProtectedDialog } from '../../components/Common/PhoneLayout';
import { IntegerInput, SuggestInput } from '../../components/Common/Fields';
import type { LifeRecord } from '../../core/types';

const OCCASION_CATEGORIES = [
  'Birthday',
  'Wedding Anniversary',
  'Dating Anniversary',
  'Memorial',
  'Work Milestone',
  'Holiday',
  'Family Gathering',
  'Graduation',
  'Other',
];

function validMonthDay(month: number, day: number): boolean {
  return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(day) && day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate();
}

export const LifeEventsView: React.FC<{ initialTab?: 'occasions' | 'countdowns' }> = ({ initialTab = 'occasions' }) => {
  const { settings, records, logicalToday, pushToast } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const [tab, setTab] = useState<'occasions' | 'countdowns'>(initialTab);
  const [catFilter, setCatFilter] = useState('All');
  // Prompt 2.2: month, day and year drafts that are invalid hold their form (keys "add:*" and "edit:*").
  const [numInvalid, setNumInvalid] = useState<Record<string, boolean>>({});
  const markNum = (key: string) => (ok: boolean) => setNumInvalid((prev) => (prev[key] === !ok ? prev : { ...prev, [key]: !ok }));
  const formInvalid = (prefix: 'add' | 'edit') => Object.entries(numInvalid).some(([key, bad]) => bad && key.startsWith(`${prefix}:`));
  const occasionOriginal = useRef('');
  const countdownOriginal = useRef('');

  // Occasion creator
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Birthday');
  const [month, setMonth] = useState(12);
  const [day, setDay] = useState(15);
  const [birthYear, setBirthYear] = useState<number | null>(null);
  const [feb29Policy, setFeb29Policy] = useState<'feb28' | 'mar1' | 'skip'>('feb28');
  const [giftIdeas, setGiftIdeas] = useState('');

  // Standalone countdown creator
  const [cdTitle, setCdTitle] = useState('');
  const [cdDate, setCdDate] = useState(logicalToday);

  // Edit modals for Occasions & Countdowns
  const [editingOccasion, setEditingOccasion] = useState<{
    id: string;
    title: string;
    category: string;
    month: number;
    day: number;
    birthYear: number | null;
    feb29Policy: 'feb28' | 'mar1' | 'skip';
    giftIdeas: string;
  } | null>(null);
  const [editingCountdown, setEditingCountdown] = useState<{ id: string; title: string; targetDate: string } | null>(null);

  const lifeEvents = useMemo(() => records.filter((r) => r.type === 'life_event'), [records]);
  const standaloneCountdowns = useMemo(() => records.filter((r) => r.type === 'countdown'), [records]);

  const currentYear = Number(logicalToday.slice(0, 4));

  const enrichedOccasions = useMemo(() => {
    return lifeEvents
      .map((ev) => {
        const p = ev.payload as {
          month: number;
          day: number;
          birthYear?: number | null;
          feb29Policy?: 'feb28' | 'mar1' | 'skip';
          muted?: boolean;
          giftIdeas?: string;
          rsvpCount?: number;
          budget?: number;
        };
        let nextIso: string | null = null;
        for (let year = currentYear; validMonthDay(p.month || 1, p.day || 1) && year <= currentYear + 8; year++) {
          const candidate = resolveAnnualFloatingDate(p.month || 1, p.day || 1, year, p.feb29Policy ?? 'feb28');
          if (candidate && candidate >= logicalToday) { nextIso = candidate; break; }
        }
        const daysAway = nextIso ? diffDaysIso(logicalToday, nextIso) : 999;
        // Optional birth year — NEVER invent ages when birthYear is omitted! (Section 12.04)
        const turningAge =
          p.birthYear && nextIso && p.birthYear <= Number(nextIso.slice(0, 4)) ? Number(nextIso.slice(0, 4)) - p.birthYear : null;
        return { ev, p, nextIso, daysAway, turningAge };
      })
      .sort((a, b) => a.daysAway - b.daysAway);
  }, [lifeEvents, currentYear, logicalToday]);

  const nextBirthday = enrichedOccasions.find((x) => x.ev.category === 'Birthday' && !x.p.muted);

  // Derived Countdowns from Trips, Goals, Life Events + Standalone (Section 12.04)
  const derivedCountdowns = useMemo(() => {
    const out: Array<{ id: string; title: string; targetDate: string; source: string; standalone: boolean }> = [];
    for (const cd of standaloneCountdowns) {
      out.push({
        id: cd.id,
        title: cd.title,
        targetDate: String((cd.payload as { targetDate?: string }).targetDate ?? logicalToday),
        source: 'Countdown',
        standalone: true,
      });
    }
    for (const occ of enrichedOccasions) {
      if (occ.nextIso && !occ.p.muted) {
        out.push({ id: `der-${occ.ev.id}`, title: occ.ev.title, targetDate: occ.nextIso, source: occ.ev.category || 'Occasion', standalone: false });
      }
    }
    for (const g of records.filter((r) => r.type === 'goal' && r.status === 'active')) {
      const td = (g.payload as { targetDate?: string }).targetDate;
      if (td) out.push({ id: `der-${g.id}`, title: g.title, targetDate: td, source: 'Goal', standalone: false });
    }
    for (const tr of records.filter((r) => r.type === 'trip')) {
      const sd = (tr.payload as { startDate?: string }).startDate;
      if (sd) out.push({ id: `der-${tr.id}`, title: tr.title, targetDate: sd, source: 'Trip', standalone: false });
    }
    return out.sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  }, [standaloneCountdowns, enrichedOccasions, records, logicalToday]);

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>Life Events, Birthdays, Anniversaries & Countdowns</h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Timezone-independent floating local dates · Optional birth year (never invents ages)
          </p>
        </div>
        <div className="dp-row">
          <button type="button" className={`dp-btn dp-btn-sm ${tab === 'occasions' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('occasions')}>
            <Cake size={14} /> Occasions
          </button>
          <button type="button" className={`dp-btn dp-btn-sm ${tab === 'countdowns' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('countdowns')}>
            <Hourglass size={14} /> Countdowns ({derivedCountdowns.length})
          </button>
        </div>
      </div>

      {tab === 'occasions' ? (
        <>
          {nextBirthday && (
            <div className="dp-card dp-between" style={{ background: 'var(--dp-highlight)', color: 'var(--dp-on-highlight)', padding: 14 }}>
              <div>
                <strong>🎂 Next Birthday Spotlight: {nextBirthday.ev.title}</strong>
                <div style={{ fontSize: '0.86rem' }}>
                  {nextBirthday.nextIso} ({nextBirthday.daysAway === 0 ? 'Today!' : `in ${nextBirthday.daysAway} days`})
                  {nextBirthday.turningAge !== null ? ` · Turning ${nextBirthday.turningAge}` : ''}
                </div>
              </div>
              {nextBirthday.p.giftIdeas && <span className="dp-pill">🎁 {nextBirthday.p.giftIdeas}</span>}
            </div>
          )}

          <form data-action="events.create"
            className="dp-card dp-stack"
            style={{ padding: 12 }}
            onSubmit={guardForm('form-1', async (e) => {
              e.preventDefault();
              requireViewText(e.currentTarget, 'recordTitle', 'Enter an occasion.');
              if (formInvalid('add')) return;
              if (!validMonthDay(month, day) || (birthYear !== null && (birthYear < 1 || birthYear > currentYear))) { pushToast('Enter a valid month, day and optional year.', { tone: 'warn' }); return; }
              await createRecord(
                'life_event',
                title.trim(),
                {
                  month,
                  day,
                  birthYear,
                  feb29Policy,
                  giftIdeas: giftIdeas.trim() || undefined,
                  muted: false,
                },
                { category }
              );
              setTitle('');
              setBirthYear(null);
              setGiftIdeas('');
              pushToast('Saved life event', { canUndo: true });
            })}
          >
            <div className="dp-row">
              <input className="dp-input" style={{ flex: 2 }} aria-label="Occasion" placeholder="Occasion (e.g., Maya's Birthday)" name="recordTitle" aria-required="true" value={title} onChange={(e) => setTitle(e.target.value)} />
              <SuggestInput suggestions={OCCASION_CATEGORIES} aria-label="Category" className="dp-input" style={{ width: 155 }} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category (pick or type)…" />
              <IntegerInput className="dp-field-inline dp-field-xs" label="Month" min={1} max={12} value={month}
                onCommit={(next) => { if (next !== null) setMonth(next); }} onValidityChange={markNum('add:month')} />
              <IntegerInput className="dp-field-inline dp-field-xs" label="Day" min={1} max={31} value={day}
                onCommit={(next) => { if (next !== null) setDay(next); }} onValidityChange={markNum('add:day')} />
              <button type="submit" className="dp-btn dp-btn-primary" disabled={formInvalid('add')}>
                <Plus size={14} /> Add
              </button>
            </div>
            <details className="dp-details">
              <summary>More options (Optional Birth Year, Feb 29 Policy, Gift Ideas)</summary>
              <div className="dp-row" style={{ marginTop: 8 }}>
                <IntegerInput className="dp-field-inline dp-field-compact" label="Birth year (optional)" hideLabel placeholder="Birth year (optional)" allowEmpty
                  min={1} max={currentYear} value={birthYear} onCommit={setBirthYear} onValidityChange={markNum('add:year')} />
                <select aria-label="Feb 29 policy" className="dp-select" style={{ width: 'auto' }} value={feb29Policy} onChange={(e) => setFeb29Policy(e.target.value as 'feb28' | 'mar1' | 'skip')}>
                  <option value="feb28">Feb 29 → Feb 28 on non-leap years</option>
                  <option value="mar1">Feb 29 → Mar 1 on non-leap years</option>
                  <option value="skip">Feb 29 → Skip non-leap years</option>
                </select>
                <input className="dp-input" style={{ flex: 1 }} aria-label="Gift ideas" placeholder="Gift ideas…" value={giftIdeas} onChange={(e) => setGiftIdeas(e.target.value)} />
              </div>
            </details>
          </form>

          <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Filter by category">
            {['All', ...OCCASION_CATEGORIES].map((c) => (
              <button key={c} type="button" className={`dp-btn dp-btn-sm ${catFilter === c ? 'dp-btn-primary' : ''}`} onClick={() => setCatFilter(c)}>
                {c}
              </button>
            ))}
          </div>

          <div className="dp-stack">
            {enrichedOccasions
              .filter((x) => catFilter === 'All' || x.ev.category === catFilter)
              .map(({ ev, p, nextIso, daysAway, turningAge }) => (
                <div key={ev.id} className="dp-card dp-between" style={{ padding: 12, opacity: p.muted ? 0.55 : 1 }}>
                  <div>
                    <strong>{ev.title}</strong>
                    <div className="dp-row" style={{ marginTop: 4 }}>
                      <span className="dp-pill">{ev.category}</span>
                      <span className="dp-pill">{nextIso} ({daysAway}d)</span>
                      {turningAge !== null && <span className="dp-pill highlight">Age {turningAge}</span>}
                      {p.giftIdeas && <span className="dp-muted" style={{ fontSize: '0.82rem' }}><Gift size={12} /> {p.giftIdeas}</span>}
                    </div>
                  </div>
                  <div className="dp-row">
                    <button
                      type="button"
                      className="dp-icon-btn"
                      title="Edit occasion"
                      aria-label={`Edit ${ev.title}`}
                      onClick={() => {
                        const next = {
                          id: ev.id,
                          title: ev.title,
                          category: ev.category || 'Birthday',
                          month: p.month || 1,
                          day: p.day || 1,
                          birthYear: p.birthYear ?? null,
                          feb29Policy: p.feb29Policy ?? 'feb28',
                          giftIdeas: p.giftIdeas || '',
                        };
                        occasionOriginal.current = JSON.stringify(next);
                        setEditingOccasion(next);
                      }}
                    >
                      <Edit3 size={14} />
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => void updateRecord(ev.id, (c: LifeRecord) => ({ ...c, payload: { ...c.payload, muted: !p.muted } }))}
                    >
                      {p.muted ? 'Unmute' : 'Gentle Mute'}
                    </button>
                    <button aria-label="Move occasion to Trash" title="Move occasion to Trash" type="button" className="dp-icon-btn" onClick={() => void trashWithFeedback(ev.id, pushToast)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </>
      ) : (
        <div className="dp-stack">
          <form data-action="countdown.create"
            className="dp-row"
            onSubmit={guardForm('form-2', async (e) => {
              e.preventDefault();
              requireViewText(e.currentTarget, 'cdTitle', 'Enter a countdown title.');
              await createRecord('countdown', cdTitle.trim(), { targetDate: cdDate });
              setCdTitle('');
              pushToast('Countdown created', { canUndo: true });
            })}
          >
            <input className="dp-input" style={{ flex: 2 }} aria-label="Countdown title" placeholder="Standalone countdown title…" name="cdTitle" aria-required="true" value={cdTitle} onChange={(e) => setCdTitle(e.target.value)} />
            <input type="date" aria-label="Countdown date" className="dp-input" style={{ width: 'auto' }} value={cdDate} onChange={(e) => setCdDate(e.target.value)} />
            <button type="submit" className="dp-btn dp-btn-primary">Add Countdown</button>
          </form>

          <div className="dp-grid-3">
            {derivedCountdowns.map((c) => {
              const days = diffDaysIso(logicalToday, c.targetDate);
              return (
                <div key={c.id} className="dp-card dp-stack" style={{ padding: 14, gap: 6 }}>
                  <div className="dp-between">
                    <span className="dp-pill">{c.source}</span>
                    {c.standalone && (
                      <div className="dp-row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="dp-icon-btn"
                          title="Edit countdown"
                          aria-label={`Edit ${c.title}`}
                          onClick={() => {
                            const next = { id: c.id, title: c.title, targetDate: c.targetDate };
                            countdownOriginal.current = JSON.stringify(next);
                            setEditingCountdown(next);
                          }}
                        >
                          <Edit3 size={13} />
                        </button>
                        <button aria-label="Move countdown to Trash" title="Move countdown to Trash" type="button" className="dp-icon-btn" onClick={() => void trashWithFeedback(c.id, pushToast)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  <strong>{c.title}</strong>
                  <div className="dp-kpi-value">
                    {days === 0 ? 'Today!' : days > 0 ? `${days} days` : `${Math.abs(days)}d ago`}
                  </div>
                  <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Target: {c.targetDate}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <ProtectedDialog open={Boolean(editingOccasion)} onClose={() => setEditingOccasion(null)} title="Edit Life Event / Occasion"
        dirty={Boolean(editingOccasion) && JSON.stringify(editingOccasion) !== occasionOriginal.current} discardTitle="Discard changes to this occasion?"
        footer={(close) => <DialogActions formId="dp-occasion-edit-form" onCancel={close} saveLabel="Save Occasion" saveDisabled={!editingOccasion?.title.trim() || formInvalid('edit')} />}>
        {editingOccasion && (
          <form
            id="dp-occasion-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingOccasion.title.trim() || formInvalid('edit')) return;
              if (!validMonthDay(editingOccasion.month, editingOccasion.day)) {
                pushToast('Enter a valid month and day.', { tone: 'warn' });
                return;
              }
              await updateRecord(editingOccasion.id, (cur) => ({
                ...cur,
                title: editingOccasion.title.trim(),
                category: editingOccasion.category.trim() || 'Other',
                payload: {
                  ...cur.payload,
                  month: editingOccasion.month,
                  day: editingOccasion.day,
                  birthYear: editingOccasion.birthYear,
                  feb29Policy: editingOccasion.feb29Policy,
                  giftIdeas: editingOccasion.giftIdeas.trim() || undefined,
                },
              }));
              setEditingOccasion(null);
              pushToast('Updated occasion', { canUndo: true });
            }}
          >
            <input className="dp-input" aria-label="Occasion title" value={editingOccasion.title} onChange={(e) => setEditingOccasion({ ...editingOccasion, title: e.target.value })} placeholder="Title" />
            <div className="dp-row">
              <SuggestInput suggestions={OCCASION_CATEGORIES} aria-label="Occasion category" className="dp-input" style={{ flex: 1 }} value={editingOccasion.category} onChange={(e) => setEditingOccasion({ ...editingOccasion, category: e.target.value })} placeholder="Category" />
              <IntegerInput className="dp-field-inline dp-field-xs" label="Month" min={1} max={12} value={editingOccasion.month}
                onCommit={(next) => { if (next !== null) setEditingOccasion((cur) => (cur ? { ...cur, month: next } : cur)); }} onValidityChange={markNum('edit:month')} />
              <IntegerInput className="dp-field-inline dp-field-xs" label="Day" min={1} max={31} value={editingOccasion.day}
                onCommit={(next) => { if (next !== null) setEditingOccasion((cur) => (cur ? { ...cur, day: next } : cur)); }} onValidityChange={markNum('edit:day')} />
            </div>
            <div className="dp-row">
              <IntegerInput className="dp-field-inline dp-field-compact" label="Birth year (optional)" hideLabel placeholder="Birth year (optional)" allowEmpty
                min={1} max={currentYear} value={editingOccasion.birthYear}
                onCommit={(next) => setEditingOccasion((cur) => (cur ? { ...cur, birthYear: next } : cur))} onValidityChange={markNum('edit:year')} />
              <select className="dp-select" style={{ width: 'auto', flex: 1 }} value={editingOccasion.feb29Policy} onChange={(e) => setEditingOccasion({ ...editingOccasion, feb29Policy: e.target.value as 'feb28' | 'mar1' | 'skip' })}>
                <option value="feb28">Feb 29 → Feb 28</option>
                <option value="mar1">Feb 29 → Mar 1</option>
                <option value="skip">Feb 29 → Skip</option>
              </select>
            </div>
            <input className="dp-input" aria-label="Gift ideas" placeholder="Gift ideas…" value={editingOccasion.giftIdeas} onChange={(e) => setEditingOccasion({ ...editingOccasion, giftIdeas: e.target.value })} />
          </form>
        )}
      </ProtectedDialog>

      <ProtectedDialog open={Boolean(editingCountdown)} onClose={() => setEditingCountdown(null)} title="Edit Countdown"
        dirty={Boolean(editingCountdown) && JSON.stringify(editingCountdown) !== countdownOriginal.current} discardTitle="Discard changes to this countdown?"
        footer={(close) => <DialogActions formId="dp-countdown-edit-form" onCancel={close} saveLabel="Save Countdown" saveDisabled={!editingCountdown?.title.trim()} />}>
        {editingCountdown && (
          <form
            id="dp-countdown-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingCountdown.title.trim()) return;
              await updateRecord(editingCountdown.id, (cur) => ({
                ...cur,
                title: editingCountdown.title.trim(),
                payload: { ...cur.payload, targetDate: editingCountdown.targetDate },
              }));
              setEditingCountdown(null);
              pushToast('Updated countdown', { canUndo: true });
            }}
          >
            <input className="dp-input" aria-label="Countdown title" value={editingCountdown.title} onChange={(e) => setEditingCountdown({ ...editingCountdown, title: e.target.value })} placeholder="Countdown title" />
            <input type="date" aria-label="Countdown date" className="dp-input" value={editingCountdown.targetDate} onChange={(e) => setEditingCountdown({ ...editingCountdown, targetDate: e.target.value })} />
          </form>
        )}
      </ProtectedDialog>
    </div>
  );
};
