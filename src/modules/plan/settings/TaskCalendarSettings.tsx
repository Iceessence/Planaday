// Prompt 2.4 (UX-24-E1): Task Calendar settings (scheduling contexts, end of day, carry-forward), moved out of the
// Task Calendar screen into its Settings page (formerly the in-tab drawer). Same stored values.

import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../../core/AppContext';
import { createId } from '../../../core/db';
import { useViewFormGuard } from '../../../components/Common/viewSafety';
import type { SchedulingContextDef } from '../../../core/types';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function TaskCalendarSettings(): React.ReactElement {
  const { settings, patchSettings, pushToast } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const [newCtxName, setNewCtxName] = useState('');
  const [newCtxEmoji, setNewCtxEmoji] = useState('🧭');
  const [newCtxStart, setNewCtxStart] = useState('09:00');
  const [newCtxEnd, setNewCtxEnd] = useState('17:00');
  const [newCtxDays, setNewCtxDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const contexts: SchedulingContextDef[] = settings.schedulingContexts ?? [];
  const preferredEndTime = settings.preferredDailyEndTime || '21:00';
  const allowPastEnd = Boolean(settings.allowSchedulePastEndTime);
  const addContext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCtxName.trim()) return;
    const next: SchedulingContextDef = {
      id: createId('ctx'),
      name: newCtxName.trim(),
      emoji: newCtxEmoji || '🧭',
      color: '#3b6ea5',
      days: newCtxDays.length > 0 ? newCtxDays : [0, 1, 2, 3, 4, 5, 6],
      startTime: newCtxStart,
      endTime: newCtxEnd,
    };
    await patchSettings({ schedulingContexts: [...contexts, next] });
    setNewCtxName('');
    pushToast(`Added scheduling context "${next.name}"`);
  };
  return (
    <div className="dp-stack dp-module-settings-panel" style={{ gap: 10 }}>
      <div className="dp-stack" style={{ gap: 10 }}>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.84rem' }}>
          <label className="dp-row" style={{ gap: 6 }}>
            <span className="dp-muted">Preferred Daily End Time:</span>
            <input
              type="time"
              className="dp-input"
              style={{ width: 124 }}
              value={preferredEndTime}
              onChange={(e) => void patchSettings({ preferredDailyEndTime: e.target.value || '21:00' })}
            />
          </label>
          <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={allowPastEnd}
              onChange={(e) => void patchSettings({ allowSchedulePastEndTime: e.target.checked })}
            />
            <span>Allow auto-scheduling past preferred end time</span>
          </label>
          <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.autoCarryOverTasks !== false}
              onChange={(e) => void patchSettings({ autoCarryOverTasks: e.target.checked })}
            />
            <span>Auto-carry unfinished tasks forward</span>
          </label>
        </div>

        <div className="dp-stack" style={{ gap: 6 }}>
          <strong style={{ fontSize: '0.84rem' }}>Scheduling Contexts ({contexts.length})</strong>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {contexts.map((ctx) => (
              <div key={ctx.id} className="dp-pill" style={{ gap: 6, padding: '4px 10px' }}>
                <span>{ctx.emoji} <strong>{ctx.name}</strong></span>
                <span className="dp-muted">
                  {ctx.startTime}–{ctx.endTime} ({ctx.days.map((d) => DAY_LABELS[d]).join(',')})
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${ctx.name}`}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--dp-danger)' }}
                  onClick={() =>
                    void patchSettings({ schedulingContexts: contexts.filter((x) => x.id !== ctx.id) })
                  }
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <form className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }} onSubmit={guardForm('form-1', addContext)}>
            <input
              className="dp-input"
              style={{ width: 46 }}
              value={newCtxEmoji}
              onChange={(e) => setNewCtxEmoji(e.target.value)}
              aria-label="Context emoji"
            />
            <input
              className="dp-input"
              style={{ flex: 1, minWidth: 140 }}
              placeholder="New context (e.g., Lab Bench, Spouse Time, Study)…"
              value={newCtxName}
              onChange={(e) => setNewCtxName(e.target.value)}
            />
            <input type="time" className="dp-input" style={{ width: 112 }} value={newCtxStart} onChange={(e) => setNewCtxStart(e.target.value)} />
            <span>to</span>
            <input type="time" className="dp-input" style={{ width: 112 }} value={newCtxEnd} onChange={(e) => setNewCtxEnd(e.target.value)} />
            <div className="dp-row" style={{ gap: 3 }}>
              {DAY_LABELS.map((lbl, dIdx) => {
                const active = newCtxDays.includes(dIdx);
                return (
                  <button
                    key={lbl}
                    type="button"
                    className={`dp-btn dp-btn-sm ${active ? 'dp-btn-primary' : ''}`}
                    style={{ padding: '2px 6px', fontSize: '0.72rem' }}
                    onClick={() =>
                      setNewCtxDays((prev) =>
                        prev.includes(dIdx) ? prev.filter((x) => x !== dIdx) : [...prev, dIdx].sort()
                      )
                    }
                  >
                    {lbl[0]}
                  </button>
                );
              })}
            </div>
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
              <Plus size={13} /> Add Context
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
