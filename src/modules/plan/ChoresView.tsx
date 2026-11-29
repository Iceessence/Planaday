import { useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useState } from 'react';
import { CalendarPlus, Check, Copy, Download, Pause, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { RelatedRecordsPanel } from '../../components/Common/RelatedRecordsPanel';
import { useApp } from '../../core/AppContext';
import { hasAdvancedFeature, isSimpleMode } from '../../core/interfaceMode';
import { DEFAULT_MODULE_PREFS } from '../../core/db';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { computeChoreFreshnessAtDate, computeRoomHealthSummary } from '../../core/recurrence';
import { completeActionAtomically, computeChorePunctualityStats, scheduleActionOnCalendar } from '../../core/planActions';
import { recordsToCsv, triggerBrowserDownload } from '../../core/backup';
import { addDaysIso } from '../../core/temporal';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { TabSettingsDrawer } from '../../components/Common/TabSettingsDrawer';
import { SafeInput } from '../../components/Common/SafeTextEditor';
import type { ChorePayload, ItemTitleClickAction, LifeRecord, ModuleCustomizationPrefs } from '../../core/types';

export const ChoresView: React.FC = () => {
  const { settings, patchSettings, records, logicalToday, activeDate, pushToast } = useApp();
  const simpleMode = isSimpleMode(settings);
  const showChoreAnalytics = hasAdvancedFeature(settings, 'chore_analytics');
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const mp = useMemo<ModuleCustomizationPrefs>(
    () => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }),
    [settings.modulePrefs]
  );
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  const [title, setTitle] = useState('');
  const [room, setRoom] = useState(mp.defaultChoreRoom || 'Kitchen');
  const [intervalDays, setIntervalDays] = useState(mp.defaultChoreIntervalDays || 3);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleDraft, setEditingTitleDraft] = useState('');
  const [choreMode, setChoreMode] = useState<ChorePayload['choreMode']>('after_completion');
  const [difficulty, setDifficulty] = useState<1 | 2 | 3 | 4 | 5>(2);
  const [estimateMin, setEstimateMin] = useState(15);
  const [energy, setEnergy] = useState<'low' | 'medium' | 'high'>('low');
  const [supplies, setSupplies] = useState('');
  const [choreNotify, setChoreNotify] = useState(true);
  const [choreReminderTime, setChoreReminderTime] = useState('');
  const [shareFamily, setShareFamily] = useState(true);
  const [markImportant, setMarkImportant] = useState(false);
  const [energyFilter, setEnergyFilter] = useState<'all' | 'low' | 'medium' | 'high'>('all');
  const [maxMinFilter, setMaxMinFilter] = useState(120);
  const [choreSearch, setChoreSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState('all');
  const [dueFilter, setDueFilter] = useState<'all' | 'overdue' | 'due_today' | 'fresh'>('all');
  const [sortBy, setSortBy] = useState<'custom' | 'due' | 'freshness' | 'room' | 'difficulty' | 'title'>('due');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [replayDate, setReplayDate] = useState(activeDate);
  const [editingChoreId, setEditingChoreId] = useState<string | null>(null);
  const [dragChoreId, setDragChoreId] = useState<string | null>(null);
  const [logChoreMin, setLogChoreMin] = useState<Record<string, number>>({});
  const [logChoreDistracted, setLogChoreDistracted] = useState<Record<string, boolean>>({});
  const [supplyDeductOverrides, setSupplyDeductOverrides] = useState<Record<string, boolean>>({});

  const shouldDeductSupplies = (choreId: string) =>
    supplyDeductOverrides[choreId] !== undefined ? supplyDeductOverrides[choreId] : Boolean(mp.autoDeductSuppliesDefault);

  const commitInlineTitleEdit = async (c: LifeRecord<ChorePayload>) => {
    const trimmed = editingTitleDraft.trim();
    setEditingTitleId(null);
    if (!trimmed || trimmed === c.title) return;
    await updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, title: trimmed }));
    pushToast(`Renamed chore to "${trimmed}"`, { canUndo: true });
  };

  const completeChoreToday = async (c: LifeRecord<ChorePayload>) => {
    const mins = logChoreMin[c.id] ?? c.estimateMin ?? 15;
    const dist = Boolean(logChoreDistracted[c.id]);
    await completeActionAtomically(c.id, { completedDateIso: logicalToday });
    await updateRecord<ChorePayload>(
      c.id,
      (cur) => {
        const comps = [...(cur.payload.completions ?? [])];
        if (comps.length > 0) {
          comps[comps.length - 1] = {
            ...comps[comps.length - 1],
            minutesSpent: mins,
            distracted: dist,
          };
        }
        return { ...cur, payload: { ...cur.payload, completions: comps } };
      },
      { skipUndo: true }
    );
    let supplySummary = '';
    if (shouldDeductSupplies(c.id) && c.payload.linkedSupplies?.length) {
      let deducted = 0;
      const lots = records.filter((r) => r.type === 'pantry_lot' && !r.deletedAt);
      for (const sup of c.payload.linkedSupplies) {
        const supLow = sup.trim().toLowerCase();
        const match = lots.find((l) => l.title.toLowerCase().includes(supLow));
        if (match) {
          const curQty = Number((match.payload as { quantity?: number }).quantity ?? 0);
          if (curQty > 0) {
            await updateRecord(match.id, (cur) => ({
              ...cur,
              payload: { ...cur.payload, quantity: Math.max(0, Number((cur.payload as { quantity?: number }).quantity ?? 0) - 1) },
            }));
            deducted++;
          }
        }
      }
      if (deducted > 0) supplySummary = ` · ${deducted} pantry supply deducted`;
    }
    pushToast(`Completed "${c.title}" (${mins}m${dist ? ', distracted' : ''})${supplySummary} — next due recalculated`, { canUndo: true });
  };

  const chores = useMemo(
    () => records.filter((r) => r.type === 'chore') as Array<LifeRecord<ChorePayload>>,
    [records]
  );

  const roomHealth = useMemo(() => computeRoomHealthSummary(chores, replayDate), [chores, replayDate]);
  const punctuality = useMemo(() => computeChorePunctualityStats(chores), [chores]);
  const punctualityById = useMemo(() => new Map(punctuality.perChore.map((x) => [x.choreId, x])), [punctuality]);

  const freshnessById = useMemo(() => new Map(chores.map(c => [c.id, computeChoreFreshnessAtDate(c.payload, replayDate)])), [chores, replayDate]);
  const filtered = useMemo(() => {
    const q = choreSearch.trim().toLowerCase();
    const list = chores.filter((c) => {
      if (energyFilter !== 'all' && c.energy !== energyFilter) return false;
      if ((c.estimateMin ?? 15) > maxMinFilter) return false;
      if (roomFilter !== 'all' && c.payload.room !== roomFilter) return false;
      const st = freshnessById.get(c.id)!;
      if (dueFilter === 'overdue' && st.status !== 'overdue') return false;
      if (dueFilter === 'due_today' && st.status !== 'due_today' && st.status !== 'overdue') return false;
      if (dueFilter === 'fresh' && st.status !== 'fresh') return false;
      if (q) {
        const hay = `${c.title} ${c.payload.room} ${(c.payload.linkedSupplies ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'custom') {
        const oa = a.payload.sortOrder ?? Number.MAX_SAFE_INTEGER;
        const ob = b.payload.sortOrder ?? Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return (oa - ob) * dir;
        return a.title.localeCompare(b.title) * dir;
      }
      if (sortBy === 'title') return a.title.localeCompare(b.title) * dir;
      if (sortBy === 'room') return a.payload.room.localeCompare(b.payload.room) * dir;
      if (sortBy === 'difficulty') return ((a.payload.difficulty || 1) - (b.payload.difficulty || 1)) * dir;
      if (sortBy === 'freshness') {
        const fa = freshnessById.get(a.id)!.freshnessPct;
        const fb = freshnessById.get(b.id)!.freshnessPct;
        return (fa - fb) * dir;
      }
      return (a.payload.nextDueDate || '9999').localeCompare(b.payload.nextDueDate || '9999') * dir;
    });
  }, [chores, energyFilter, maxMinFilter, choreSearch, roomFilter, dueFilter, freshnessById, sortBy, sortDir]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await createRecord<ChorePayload>(
      'chore',
      title.trim(),
      {
        room: room.trim() || 'General',
        choreMode,
        intervalDays: Math.max(1, Math.min(3650, intervalDays)),
        usageTarget: choreMode === 'usage_counter' ? 5 : undefined,
        usageCount: 0,
        elapsedHoursTarget: choreMode === 'elapsed_hours' ? 48 : undefined,
        difficulty,
        checklist: [],
        linkedSupplies: supplies
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        nextDueDate: logicalToday,
        notifyEnabled: choreNotify,
        customReminderTime: choreReminderTime || null,
        completions: [],
      },
      {
        estimateMin,
        energy,
        category: room.trim() || 'General',
        sharedWithAll: shareFamily,
        isImportant: markImportant,
      }
    );
    setTitle('');
    setSupplies('');
    setChoreReminderTime('');
    setChoreNotify(true);
    setMarkImportant(false);
    pushToast('Chore created', { canUndo: true });
  };

  const handleExportCsv = () => {
    const csv = recordsToCsv(
      ['Title', 'Room', 'Mode', 'IntervalDays', 'LastCompleted', 'NextDue', 'TotalCompletions'],
      chores.map((c) => [
        c.title,
        c.payload.room,
        c.payload.choreMode,
        c.payload.intervalDays,
        c.payload.lastCompletedDate ?? '',
        c.payload.nextDueDate,
        c.payload.completions?.length ?? 0,
      ])
    );
    triggerBrowserDownload(csv, `planaday-chores-${logicalToday}.csv`, 'text/csv');
    pushToast('Exported chores CSV');
  };

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>{simpleMode ? 'Chores' : 'Completion-Based Chores & Room Health'}</h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            {simpleMode
              ? 'Compact checklist with chore name, due date, and one-tap completion.'
              : (
                <>
                  Completing a chore late recalculates the next due date from your actual completion date.
                  {punctuality.onTimePct !== null && (
                    <>
                      {' '}· Overall On-Time Rate: <strong>{punctuality.onTimePct}%</strong> ({punctuality.onTimeCount}/{punctuality.totalTracked} completed on time)
                    </>
                  )}
                </>
              )}
          </p>
        </div>
        {showChoreAnalytics && (
        <div className="dp-row">
          <label className="dp-row" style={{ fontSize: '0.82rem' }}>
            <span className="dp-muted">Historical Replay Date:</span>
            <input
              type="date"
              className="dp-input"
              style={{ width: 'auto', padding: '4px 8px' }}
              value={replayDate}
              onChange={(e) => e.target.value && setReplayDate(e.target.value)}
            />
          </label>
          <button type="button" className="dp-btn dp-btn-sm" onClick={handleExportCsv}>
            <Download size={14} /> CSV
          </button>
        </div>
        )}
      </div>

      {/* In-Tab Chore Reminder & Display Settings Drawer */}
      <TabSettingsDrawer
        title="Chore Click, Reminder & Display Settings"
        subtitle="Decide what clicking a chore's name does, set default room & interval, and configure reminders & card display."
      >
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
          <label className="dp-row" style={{ gap: 6 }}>
            <span className="dp-muted">Clicking chore name:</span>
            <select
              aria-label="When clicking chore title"
              className="dp-select"
              style={{ width: 'auto' }}
              value={mp.choreTitleClickAction}
              onChange={(e) => patchModulePrefs({ choreTitleClickAction: e.target.value as ItemTitleClickAction })}
            >
              <option value="edit_title">Edit title inline (won&apos;t mark done)</option>
              <option value="open_details">Open chore details</option>
              <option value="toggle_done">Mark done today</option>
            </select>
          </label>
          <label className="dp-row" style={{ gap: 6 }}>
            <span className="dp-muted">Default room:</span>
            <input
              list="dp-chore-rooms"
              aria-label="Default chore room"
              className="dp-input"
              style={{ width: 120 }}
              value={mp.defaultChoreRoom}
              onChange={(e) => {
                const next = e.target.value;
                patchModulePrefs({ defaultChoreRoom: next });
                if (!title.trim()) setRoom(next);
              }}
            />
          </label>
          <label className="dp-row" style={{ gap: 6 }}>
            <span className="dp-muted">Default interval:</span>
            <select
              aria-label="Default chore interval days"
              className="dp-select"
              style={{ width: 'auto' }}
              value={mp.defaultChoreIntervalDays}
              onChange={(e) => {
                const next = Number(e.target.value) || 7;
                patchModulePrefs({ defaultChoreIntervalDays: next });
                if (!title.trim()) setIntervalDays(next);
              }}
            >
              {[1, 2, 3, 5, 7, 14, 30].map((d) => (
                <option key={d} value={d}>Every {d}d</option>
              ))}
            </select>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mp.showChoreFreshnessBar}
              onChange={(e) => patchModulePrefs({ showChoreFreshnessBar: e.target.checked })}
            />
            <span>Show freshness bar</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mp.showChoreExplanation}
              onChange={(e) => patchModulePrefs({ showChoreExplanation: e.target.checked })}
            />
            <span>Show schedule explanation</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mp.autoDeductSuppliesDefault}
              onChange={(e) => patchModulePrefs({ autoDeductSuppliesDefault: e.target.checked })}
            />
            <span>Auto-deduct supplies</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.notificationPrefs.notifyChores}
              onChange={(e) =>
                void patchSettings({
                  notificationPrefs: { ...settings.notificationPrefs, notifyChores: e.target.checked },
                })
              }
            />
            <span>Enable Chore Reminders</span>
          </label>
          <label className="dp-row" style={{ gap: 6 }}>
            <span className="dp-muted">Daily Digest Time:</span>
            <input
              type="time"
              className="dp-input"
              style={{ width: 126 }}
              value={settings.notificationPrefs.choreReminderTime}
              onChange={(e) =>
                void patchSettings({
                  notificationPrefs: { ...settings.notificationPrefs, choreReminderTime: e.target.value || '09:00' },
                })
              }
            />
          </label>
        </div>
      </TabSettingsDrawer>

      {/* Room Health & Freshness Decay Bars (Advanced Mode) */}
      {showChoreAnalytics && roomHealth.length > 0 && (
        <div className="dp-grid-3">
          {roomHealth.map((rh) => (
            <div key={rh.room} className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
              <div className="dp-between">
                <strong>{rh.room}</strong>
                <span className="dp-pill">{rh.healthPct}% fresh</span>
              </div>
              <div className="dp-progress-track">
                <div
                  className="dp-progress-fill"
                  style={{
                    width: `${rh.healthPct}%`,
                    background: rh.healthPct < 40 ? 'var(--dp-danger)' : rh.healthPct < 70 ? 'var(--dp-warn)' : 'var(--dp-ok)',
                  }}
                />
              </div>
              <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                {rh.overdueCount} overdue · {rh.dueTodayCount} due today · {rh.total} total
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Add Chore Form */}
      <form className="dp-card dp-stack" style={{ padding: 12 }} onSubmit={guardForm('form-1', handleAdd)}>
        <div className="dp-row">
          <input className="dp-input" style={{ flex: 2 }} placeholder="New chore (e.g., Wash bedsheets)…" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input list="dp-chore-rooms" className="dp-input" style={{ flex: 1 }} placeholder="Room / Zone (pick or type)…" value={room} onChange={(e) => setRoom(e.target.value)} />
          <datalist id="dp-chore-rooms">
            {['Kitchen', 'Bathroom', 'Bedroom', 'Living Room', 'Laundry', 'Garage', 'Yard', 'Office', 'Car', 'Entryway', 'Home'].map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
          <label className="dp-row">
            <span className="dp-muted">Every</span>
            <input type="number" min={1} max={3650} className="dp-input" style={{ width: 68 }} value={intervalDays} onChange={(e) => setIntervalDays(Number(e.target.value) || 1)} />
            <span className="dp-muted">days</span>
          </label>
          <button type="submit" className="dp-btn dp-btn-primary">
            <Plus size={15} /> Add
          </button>
        </div>
        {showChoreAnalytics && (
        <details className="dp-details">
          <summary>More options (7 Recurrence Modes, Difficulty, Energy, Time, Linked Supplies)</summary>
          <div className="dp-row" style={{ marginTop: 10 }}>
            <select aria-label="Chore recurrence mode" className="dp-select" style={{ width: 'auto' }} value={choreMode} onChange={(e) => setChoreMode(e.target.value as ChorePayload['choreMode'])}>
              <option value="after_completion">After Completion (1–3650d)</option>
              <option value="fixed">Fixed Schedule</option>
              <option value="weekdays">Weekdays Only</option>
              <option value="monthly_nth">Monthly / Last Weekend</option>
              <option value="usage_counter">Usage Counter (Log use)</option>
              <option value="elapsed_hours">Elapsed Hours</option>
              <option value="seasonal">Active Seasons</option>
            </select>
            <select aria-label="Energy" className="dp-select" style={{ width: 'auto' }} value={energy} onChange={(e) => setEnergy(e.target.value as typeof energy)}>
              <option value="low">Low Energy</option>
              <option value="medium">Medium Energy</option>
              <option value="high">High Energy</option>
            </select>
            <label className="dp-row">
              <span className="dp-muted">Min:</span>
              <input type="number" min={2} max={240} className="dp-input" style={{ width: 64 }} value={estimateMin} onChange={(e) => setEstimateMin(Number(e.target.value) || 10)} />
            </label>
            <label className="dp-row">
              <span className="dp-muted">Diff (1-5):</span>
              <input type="number" min={1} max={5} className="dp-input" style={{ width: 56 }} value={difficulty} onChange={(e) => setDifficulty(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)} />
            </label>
            <input className="dp-input" style={{ flex: 1 }} placeholder="Linked supplies (comma separated)" value={supplies} onChange={(e) => setSupplies(e.target.value)} />
            <label className="dp-row" style={{ fontSize: '0.82rem', gap: 5 }}>
              <input type="checkbox" checked={choreNotify} onChange={(e) => setChoreNotify(e.target.checked)} />
              <span>🔔 Notify</span>
            </label>
            <label className="dp-row" style={{ fontSize: '0.82rem', gap: 4 }}>
              <span className="dp-muted">Specific Time (opt):</span>
              <input
                type="time"
                aria-label="Per-chore reminder time"
                className="dp-input"
                style={{ width: 118 }}
                value={choreReminderTime}
                onChange={(e) => setChoreReminderTime(e.target.value)}
              />
            </label>
            <label className="dp-row" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={shareFamily} onChange={(e) => setShareFamily(e.target.checked)} />
              <span>🏡 Share w/ Family</span>
            </label>
            <label className="dp-row" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={markImportant} onChange={(e) => setMarkImportant(e.target.checked)} />
              <span>★ Important</span>
            </label>
          </div>
        </details>
        )}
      </form>

      {/* 1-Click Starter Chore Templates (Advanced Mode) */}
      {showChoreAnalytics && (
      <div className="dp-row" style={{ fontSize: '0.8rem', gap: 5 }}>
        <span className="dp-muted">Quick Templates:</span>
        {[
          { t: 'Wash Bedsheets', r: 'Bedroom', d: 7, m: 15 },
          { t: 'Bathroom Reset', r: 'Bathroom', d: 7, m: 20 },
          { t: 'Kitchen Counters & Sink', r: 'Kitchen', d: 1, m: 10 },
          { t: 'Vacuum / Sweep Floors', r: 'Living Room', d: 4, m: 20 },
          { t: 'Change Air Filter', r: 'Home', d: 90, m: 10 },
        ].map((tpl) => (
          <button
            key={tpl.t}
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => {
              setTitle(tpl.t);
              setRoom(tpl.r);
              setIntervalDays(tpl.d);
              setEstimateMin(tpl.m);
            }}
          >
            + {tpl.t} ({tpl.d}d)
          </button>
        ))}
      </div>
      )}

      {/* Easy Sort & Filter Bar */}
      {showChoreAnalytics ? (
      <>
      <SortFilterBar
        search={choreSearch}
        onSearchChange={setChoreSearch}
        searchPlaceholder="Search chores, rooms, supplies…"
        sortBy={sortBy}
        onSortByChange={(v) => setSortBy(v as typeof sortBy)}
        sortOptions={[
          { value: 'custom', label: 'Custom Drag Order' },
          { value: 'due', label: 'Next Due Date' },
          { value: 'freshness', label: 'Room Freshness %' },
          { value: 'room', label: 'Room' },
          { value: 'difficulty', label: 'Difficulty' },
          { value: 'title', label: 'Title (A–Z)' },
        ]}
        sortDir={sortDir}
        onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        chips={[
          { value: 'all', label: 'All' },
          { value: 'overdue', label: 'Overdue' },
          { value: 'due_today', label: 'Due Today & Overdue' },
          { value: 'fresh', label: 'Fresh' },
        ]}
        activeChip={dueFilter}
        onChipChange={(v) => setDueFilter(v as typeof dueFilter)}
        extraFilters={[
          {
            label: 'Filter by room',
            value: roomFilter,
            onChange: setRoomFilter,
            options: [
              { value: 'all', label: 'All Rooms' },
              ...Array.from(new Set(chores.map((c) => c.payload.room))).sort().map((r) => ({ value: r, label: r })),
            ],
          },
          {
            label: 'Filter by energy',
            value: energyFilter,
            onChange: (v) => setEnergyFilter(v as typeof energyFilter),
            options: [
              { value: 'all', label: 'All Energy' },
              { value: 'low', label: 'Low Energy' },
              { value: 'medium', label: 'Medium Energy' },
              { value: 'high', label: 'High Energy' },
            ],
          },
        ]}
        totalCount={chores.length}
        shownCount={filtered.length}
        onReset={() => {
          setChoreSearch('');
          setRoomFilter('all');
          setDueFilter('all');
          setEnergyFilter('all');
          setMaxMinFilter(120);
        }}
      />
      <div className="dp-row" style={{ fontSize: '0.8rem' }}>
        <label className="dp-row">
          <span className="dp-muted">Max time: ≤ {maxMinFilter} min</span>
          <input type="range" min={5} max={120} step={5} value={maxMinFilter} onChange={(e) => setMaxMinFilter(Number(e.target.value))} />
        </label>
      </div>
      </>
      ) : (
        <div className="dp-row" style={{ gap: 6 }}>
          <input
            type="search"
            className="dp-input"
            style={{ flex: 1 }}
            placeholder="Search chores…"
            value={choreSearch}
            onChange={(e) => setChoreSearch(e.target.value)}
          />
          <button type="button" className={`dp-btn dp-btn-sm ${dueFilter === 'all' ? 'dp-btn-primary' : ''}`} onClick={() => setDueFilter('all')}>All</button>
          <button type="button" className={`dp-btn dp-btn-sm ${dueFilter === 'due_today' ? 'dp-btn-primary' : ''}`} onClick={() => setDueFilter('due_today')}>Due</button>
        </div>
      )}

      {/* Chores List */}
      <div className="dp-stack">
        {filtered.map((c) => {
          const state = freshnessById.get(c.id)!;
          return (
            <div
              key={c.id}
              draggable={editingTitleId !== c.id}
              onDragStart={() => setDragChoreId(c.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => {
                e.preventDefault();
                if (!dragChoreId || dragChoreId === c.id) return;
                const ids = filtered.map((x) => x.id);
                const from = ids.indexOf(dragChoreId);
                const to = ids.indexOf(c.id);
                if (from >= 0 && to >= 0) {
                  ids.splice(from, 1);
                  ids.splice(to, 0, dragChoreId);
                  for (let i = 0; i < ids.length; i++) {
                    await updateRecord<ChorePayload>(ids[i], (cur) => ({ ...cur, payload: { ...cur.payload, sortOrder: i } }), { skipUndo: true });
                  }
                  setSortBy('custom');
                  pushToast('Saved custom chore order!');
                }
                setDragChoreId(null);
              }}
              className="dp-card dp-stack"
              style={{ padding: 12, gap: 8 }}
            >
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  {editingTitleId === c.id ? (
                    <div className="dp-row" style={{ gap: 4 }}>
                      <input
                        autoFocus
                        className="dp-input"
                        style={{ flex: 1, padding: '4px 8px', fontSize: '0.9rem' }}
                        aria-label={`Rename chore ${c.title}`}
                        value={editingTitleDraft}
                        onChange={(e) => setEditingTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitInlineTitleEdit(c);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditingTitleId(null);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="dp-icon-btn dp-btn-primary"
                        aria-label="Save chore title"
                        title="Save title"
                        onClick={() => void commitInlineTitleEdit(c)}
                      >
                        <Check size={13} />
                      </button>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        aria-label="Cancel renaming chore"
                        title="Cancel"
                        onClick={() => setEditingTitleId(null)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ) : (
                    <div className="dp-row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="dp-btn dp-btn-ghost"
                        style={{
                          padding: '2px 4px',
                          fontWeight: 700,
                          border: 'none',
                          textAlign: 'start',
                          justifyContent: 'flex-start',
                        }}
                        title={
                          mp.choreTitleClickAction === 'edit_title'
                            ? 'Click to edit chore title'
                            : mp.choreTitleClickAction === 'open_details'
                              ? 'Click to open chore details'
                              : 'Click to mark done today'
                        }
                        onClick={() => {
                          if (mp.choreTitleClickAction === 'edit_title') {
                            setEditingTitleId(c.id);
                            setEditingTitleDraft(c.title);
                          } else if (mp.choreTitleClickAction === 'open_details') {
                            setEditingChoreId(editingChoreId === c.id ? null : c.id);
                          } else {
                            void completeChoreToday(c);
                          }
                        }}
                      >
                        {c.isImportant ? '★ ' : ''}
                        {c.title}
                      </button>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        title="Edit chore title"
                        aria-label={`Edit title for ${c.title}`}
                        onClick={() => {
                          setEditingTitleId(c.id);
                          setEditingTitleDraft(c.title);
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                    </div>
                  )}
                  <div className="dp-row" style={{ marginTop: 4 }}>
                    {showChoreAnalytics && <span className="dp-pill">{c.payload.room}</span>}
                    {(c.sharedWithAll || (c.sharedWithProfileIds?.length ?? 0) > 0) && (
                      <span className="dp-pill highlight">🏡 Family</span>
                    )}
                    {showChoreAnalytics && <span className="dp-pill">{state.freshnessPct}% fresh</span>}
                    <span
                      className="dp-pill"
                      style={{ color: state.status === 'overdue' ? 'var(--dp-danger)' : undefined }}
                    >
                      Due: {state.effectiveDueDate}
                    </span>
                    {showChoreAnalytics && <span className="dp-pill">{c.payload.choreMode.replace('_', ' ')}</span>}
                    {showChoreAnalytics && punctualityById.get(c.id)?.onTimePct !== null && punctualityById.get(c.id)?.onTimePct !== undefined && (
                      <span className="dp-pill highlight">
                        On-time: {punctualityById.get(c.id)!.onTimePct}% ({punctualityById.get(c.id)!.onTime}/{punctualityById.get(c.id)!.total})
                      </span>
                    )}
                    {showChoreAnalytics && c.payload.linkedSupplies?.length > 0 && (
                      <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                        Supplies: {c.payload.linkedSupplies.join(', ')}
                      </span>
                    )}
                  </div>
                  {showChoreAnalytics && mp.showChoreFreshnessBar && (
                    <div className="dp-progress-track" style={{ height: 4, marginTop: 6, maxWidth: 260 }}>
                      <div
                        className="dp-progress-fill"
                        style={{
                          width: `${state.freshnessPct}%`,
                          background: state.freshnessPct < 40 ? 'var(--dp-danger)' : state.freshnessPct < 70 ? 'var(--dp-warn)' : 'var(--dp-ok)',
                        }}
                      />
                    </div>
                  )}
                  {showChoreAnalytics && mp.showChoreExplanation && (
                    <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: 3 }}>
                      {state.explanation}
                    </div>
                  )}
                </div>
                <div className="dp-row">
                  {showChoreAnalytics && c.payload.choreMode === 'usage_counter' && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() =>
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: { ...cur.payload, usageCount: (cur.payload.usageCount ?? 0) + 1 },
                        }))
                      }
                    >
                      Log use ({c.payload.usageCount ?? 0}/{c.payload.usageTarget ?? 5})
                    </button>
                  )}
                  {showChoreAnalytics && (
                  <>
                  <label className="dp-row" style={{ gap: 3, fontSize: '0.76rem' }} title="Optional actual minutes taken">
                    <input
                      type="number"
                      min={1}
                      max={300}
                      className="dp-input"
                      style={{ width: 54, padding: '2px 5px', fontSize: '0.76rem' }}
                      value={logChoreMin[c.id] ?? c.estimateMin ?? 15}
                      onChange={(e) => setLogChoreMin((p) => ({ ...p, [c.id]: Number(e.target.value) || 10 }))}
                    />
                    <span className="dp-muted">m</span>
                  </label>
                  <label className="dp-row" style={{ gap: 3, fontSize: '0.75rem', cursor: 'pointer' }} title="Mark if distracted while doing this chore">
                    <input
                      type="checkbox"
                      checked={Boolean(logChoreDistracted[c.id])}
                      onChange={(e) => setLogChoreDistracted((p) => ({ ...p, [c.id]: e.target.checked }))}
                    />
                    <span className="dp-muted">Distracted</span>
                  </label>
                  {c.payload.linkedSupplies?.length > 0 && (
                    <label className="dp-row" style={{ gap: 3, fontSize: '0.74rem', cursor: 'pointer' }} title="Deduct 1 unit of linked supplies from Pantry on completion">
                      <input
                        type="checkbox"
                        checked={shouldDeductSupplies(c.id)}
                        onChange={(e) => {
                          setSupplyDeductOverrides((prev) => ({ ...prev, [c.id]: e.target.checked }));
                        }}
                      />
                      <span className="dp-muted">Deduct supply</span>
                    </label>
                  )}
                  </>
                  )}
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    onClick={() => void completeChoreToday(c)}
                  >
                    <Check size={14} /> {simpleMode ? 'Done' : 'Done Today'}
                  </button>
                  {showChoreAnalytics && (
                  <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const base = c.payload.nextDueDate > logicalToday ? c.payload.nextDueDate : logicalToday;
                      const nextSnooze = addDaysIso(base, 2);
                      await updateRecord<ChorePayload>(c.id, (cur) => ({
                        ...cur,
                        payload: {
                          ...cur.payload,
                          snoozedUntil: nextSnooze,
                          snoozeReason: 'Snoozed +2d',
                        },
                      }));
                      pushToast(`Snoozed "${c.title}" until ${nextSnooze}`, { canUndo: true });
                    }}
                  >
                    Snooze +2d
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title={c.payload.paused ? 'Resume chore' : 'Pause chore'}
                    onClick={() =>
                      void updateRecord<ChorePayload>(c.id, (cur) => ({
                        ...cur,
                        payload: { ...cur.payload, paused: !cur.payload.paused },
                      }))
                    }
                  >
                    {c.payload.paused ? <Play size={14} /> : <Pause size={14} />}
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Schedule on Calendar"
                    onClick={async () => {
                      await scheduleActionOnCalendar(c.id, logicalToday, '16:00', c.estimateMin ?? 15);
                      pushToast(`Scheduled "${c.title}" on Calendar`, { canUndo: true });
                    }}
                  >
                    <CalendarPlus size={14} />
                  </button>
                  </>
                  )}
                  <button
                    type="button"
                    className={`dp-btn dp-btn-sm ${editingChoreId === c.id ? 'dp-btn-primary' : ''}`}
                    title="Open chore details"
                    aria-label={editingChoreId === c.id ? `Hide details for ${c.title}` : `Open details for ${c.title}`}
                    onClick={() => setEditingChoreId(editingChoreId === c.id ? null : c.id)}
                  >
                    {editingChoreId === c.id ? 'Hide Details' : 'Details'}
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    title="Duplicate chore"
                    onClick={async () => {
                      await createRecord<ChorePayload>(
                        'chore',
                        `${c.title} (Copy)`,
                        { ...c.payload, completions: [], lastCompletedDate: null, snoozedUntil: null },
                        { estimateMin: c.estimateMin, energy: c.energy, category: c.category, sharedWithAll: c.sharedWithAll, isImportant: c.isImportant }
                      );
                      pushToast(`Duplicated "${c.title}"`, { canUndo: true });
                    }}
                  >
                    <Copy size={13} /> Duplicate
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-danger dp-btn-sm"
                    onClick={async () => {
                      await softDeleteRecord(c.id);
                      pushToast(`Moved "${c.title}" to Trash`, { canUndo: true });
                    }}
                  >
                    Trash
                  </button>
                </div>
              </div>
              {editingChoreId === c.id && (
                <div className="dp-stack" style={{ gap: 8, padding: 10, borderRadius: 8, background: 'var(--dp-surface-muted)' }}>
                  <strong style={{ fontSize: '0.82rem' }}>✏️ Edit Chore Settings</strong>
                  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <SafeInput
                      className="dp-input"
                      recordKey={`${c.id}:title`}
                      externalValue={c.title}
                      onCommit={(val) => {
                        const trimmed = val.trim();
                        if (trimmed && trimmed !== c.title) {
                          void updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, title: trimmed }));
                        }
                      }}
                      style={{ flex: 2, minWidth: 160 }}
                      placeholder="Chore name…"
                      aria-label="Edit chore title"
                    />
                    <SafeInput
                      className="dp-input"
                      recordKey={`${c.id}:room`}
                      externalValue={c.payload.room}
                      onCommit={(val) => {
                        const trimmed = val.trim() || 'General';
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          category: trimmed,
                          payload: { ...cur.payload, room: trimmed },
                        }));
                      }}
                      style={{ flex: 1, minWidth: 120 }}
                      placeholder="Room / Zone…"
                      aria-label="Edit chore room"
                    />
                    <label className="dp-row" style={{ gap: 4, fontSize: '0.82rem' }}>
                      <span className="dp-muted">Every</span>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        className="dp-input"
                        style={{ width: 68 }}
                        value={c.payload.intervalDays}
                        onChange={(e) =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: { ...cur.payload, intervalDays: Math.max(1, Math.min(3650, Number(e.target.value) || 1)) },
                          }))
                        }
                      />
                      <span className="dp-muted">days</span>
                    </label>
                  </div>
                  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem' }}>
                    <select
                      aria-label="Edit chore recurrence mode"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={c.payload.choreMode}
                      onChange={(e) =>
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: { ...cur.payload, choreMode: e.target.value as ChorePayload['choreMode'] },
                        }))
                      }
                    >
                      <option value="after_completion">After Completion</option>
                      <option value="fixed">Fixed Schedule</option>
                      <option value="weekdays">Weekdays Only</option>
                      <option value="monthly_nth">Monthly / Last Weekend</option>
                      <option value="usage_counter">Usage Counter</option>
                      <option value="elapsed_hours">Elapsed Hours</option>
                      <option value="seasonal">Active Seasons</option>
                    </select>
                    {c.payload.choreMode === 'usage_counter' && (
                      <label className="dp-row" style={{ gap: 4 }}>
                        <span className="dp-muted">Target uses:</span>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          className="dp-input"
                          style={{ width: 64 }}
                          value={c.payload.usageTarget ?? 5}
                          onChange={(e) =>
                            void updateRecord<ChorePayload>(c.id, (cur) => ({
                              ...cur,
                              payload: { ...cur.payload, usageTarget: Math.max(1, Number(e.target.value) || 1) },
                            }))
                          }
                        />
                      </label>
                    )}
                    {c.payload.choreMode === 'elapsed_hours' && (
                      <label className="dp-row" style={{ gap: 4 }}>
                        <span className="dp-muted">Every:</span>
                        <input
                          type="number"
                          min={1}
                          max={720}
                          className="dp-input"
                          style={{ width: 64 }}
                          value={c.payload.elapsedHoursTarget ?? 48}
                          onChange={(e) =>
                            void updateRecord<ChorePayload>(c.id, (cur) => ({
                              ...cur,
                              payload: { ...cur.payload, elapsedHoursTarget: Math.max(1, Number(e.target.value) || 24) },
                            }))
                          }
                        />
                        <span className="dp-muted">hrs</span>
                      </label>
                    )}
                    {c.payload.choreMode === 'seasonal' && (
                      <div className="dp-row" style={{ gap: 4 }}>
                        {(['spring', 'summer', 'fall', 'winter'] as const).map((season) => {
                          const active = (c.payload.activeSeasons ?? []).includes(season);
                          return (
                            <button
                              key={season}
                              type="button"
                              className={`dp-chip ${active ? 'active' : ''}`}
                              style={{ textTransform: 'capitalize' }}
                              onClick={() =>
                                void updateRecord<ChorePayload>(c.id, (cur) => {
                                  const prev = cur.payload.activeSeasons ?? [];
                                  const next = prev.includes(season) ? prev.filter((s) => s !== season) : [...prev, season];
                                  return { ...cur, payload: { ...cur.payload, activeSeasons: next } };
                                })
                              }
                            >
                              {season}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <select
                      aria-label="Edit chore energy"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={c.energy ?? 'low'}
                      onChange={(e) =>
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          energy: e.target.value as LifeRecord['energy'],
                        }))
                      }
                    >
                      <option value="low">Low Energy</option>
                      <option value="medium">Medium Energy</option>
                      <option value="high">High Energy</option>
                    </select>
                    <label className="dp-row" style={{ gap: 4 }}>
                      <span className="dp-muted">Est:</span>
                      <input
                        type="number"
                        min={2}
                        max={240}
                        className="dp-input"
                        style={{ width: 64 }}
                        value={c.estimateMin ?? 15}
                        onChange={(e) =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            estimateMin: Math.max(2, Number(e.target.value) || 10),
                          }))
                        }
                      />
                      <span className="dp-muted">min</span>
                    </label>
                    <label className="dp-row" style={{ gap: 4 }}>
                      <span className="dp-muted">Diff:</span>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        className="dp-input"
                        style={{ width: 54 }}
                        value={c.payload.difficulty}
                        onChange={(e) =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: {
                              ...cur.payload,
                              difficulty: Math.max(1, Math.min(5, Number(e.target.value) || 1)) as 1 | 2 | 3 | 4 | 5,
                            },
                          }))
                        }
                      />
                    </label>
                    <label className="dp-row" style={{ gap: 4 }}>
                      <span className="dp-muted">Next Due:</span>
                      <input
                        type="date"
                        className="dp-input"
                        style={{ width: 'auto' }}
                        value={c.payload.nextDueDate}
                        onChange={(e) =>
                          e.target.value &&
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: { ...cur.payload, nextDueDate: e.target.value },
                          }))
                        }
                      />
                    </label>
                    <SafeInput
                      className="dp-input"
                      recordKey={`${c.id}:supplies`}
                      externalValue={(c.payload.linkedSupplies ?? []).join(', ')}
                      onCommit={(val) =>
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: {
                            ...cur.payload,
                            linkedSupplies: val
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          },
                        }))
                      }
                      style={{ flex: 1, minWidth: 140 }}
                      placeholder="Supplies (comma separated)…"
                      aria-label="Edit linked supplies"
                    />
                    <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={c.payload.notifyEnabled !== false}
                        onChange={(e) =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: { ...cur.payload, notifyEnabled: e.target.checked },
                          }))
                        }
                      />
                      <span>🔔 Notify</span>
                    </label>
                    <input
                      type="time"
                      aria-label="Edit per-chore reminder time"
                      className="dp-input"
                      style={{ width: 118 }}
                      value={c.payload.customReminderTime ?? ''}
                      onChange={(e) =>
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: { ...cur.payload, customReminderTime: e.target.value || null },
                        }))
                      }
                    />
                    <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(c.sharedWithAll)}
                        onChange={(e) =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, sharedWithAll: e.target.checked }))
                        }
                      />
                      <span>🏡 Family</span>
                    </label>
                    <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(c.isImportant)}
                        onChange={(e) =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, isImportant: e.target.checked }))
                        }
                      />
                      <span>★ Important</span>
                    </label>
                  </div>
                  {/* Interactive Chore Checklist Steps */}
                  <div className="dp-stack" style={{ gap: 5, borderTop: '1px dotted var(--dp-border)', paddingTop: 8 }}>
                    <strong style={{ fontSize: '0.8rem' }}>Checklist Steps ({(c.payload.checklist ?? []).filter((s) => s.done).length}/{(c.payload.checklist ?? []).length})</strong>
                    {(c.payload.checklist ?? []).map((step) => (
                      <div key={step.id} className="dp-between" style={{ fontSize: '0.84rem' }}>
                        <label className="dp-row" style={{ cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={step.done}
                            onChange={() =>
                              void updateRecord<ChorePayload>(c.id, (cur) => ({
                                ...cur,
                                payload: {
                                  ...cur.payload,
                                  checklist: (cur.payload.checklist ?? []).map((x) => (x.id === step.id ? { ...x, done: !x.done } : x)),
                                },
                              }))
                            }
                          />
                          <span style={{ textDecoration: step.done ? 'line-through' : undefined }}>{step.text}</span>
                        </label>
                        <button
                          type="button"
                          className="dp-icon-btn"
                          style={{ width: 22, height: 22 }}
                          aria-label={`Remove step ${step.text}`}
                          onClick={() =>
                            void updateRecord<ChorePayload>(c.id, (cur) => ({
                              ...cur,
                              payload: {
                                ...cur.payload,
                                checklist: (cur.payload.checklist ?? []).filter((x) => x.id !== step.id),
                              },
                            }))
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    <div className="dp-row" style={{ gap: 6 }}>
                      <input
                        className="dp-input"
                        style={{ flex: 1, fontSize: '0.82rem', padding: '4px 8px' }}
                        placeholder="Add checklist step and press Enter…"
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          e.preventDefault();
                          const val = e.currentTarget.value.trim();
                          if (!val) return;
                          e.currentTarget.value = '';
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: {
                              ...cur.payload,
                              checklist: [...(cur.payload.checklist ?? []), { id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text: val, done: false }],
                            },
                          }));
                        }}
                      />
                    </div>
                  </div>
                  <RelatedRecordsPanel record={c} compact />
                </div>
              )}
              <div className="dp-progress-track">
                <div
                  className="dp-progress-fill"
                  style={{
                    width: `${state.freshnessPct}%`,
                    background: state.status === 'paused' ? 'var(--dp-muted)' : state.status === 'overdue' ? 'var(--dp-danger)' : state.status === 'due_today' ? 'var(--dp-warn)' : 'var(--dp-ok)',
                  }}
                />
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="dp-empty">
            <strong>No chores match these filters</strong>
            <span className="dp-muted">Add a recurring chore above or reset filters to view all rooms.</span>
          </div>
        )}
      </div>
    </div>
  );
};
