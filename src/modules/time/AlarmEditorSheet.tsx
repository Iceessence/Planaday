// Prompt 2.1 (Checkpoint E): Tap-to-edit Alarm Editor Sheet.
// Edits a local draft inside a ModalDialog sheet with a sticky Save/Cancel footer.
// Nothing reschedules on a keystroke; Save validates and writes once; dirty drafts prompt on Cancel/Back/swipe;
// concurrent sync updates preserve the user's draft with a warning, and external deletions disable Save (no resurrection).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Square, Upload, Volume2 } from 'lucide-react';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { ConfirmSheet } from '../../components/Common/Mobile';
import { IntegerInput, PercentageInput, SelectInput, TextInput } from '../../components/Common/Fields';
import { AndroidAlarmVolume } from '../../components/Common/AndroidAlarmVolume';
import { ALARM_RINGTONES, ALARM_SOUND_CATEGORIES } from '../../core/audio';
import { audioCoordinator } from '../../core/audioCoordinator';
import { DEFAULT_ALARM_VOLUME, MAX_ALARM_RAMP_SECONDS } from '../../core/alarmVolume';
import { DAY_SHORT_LABELS, normalizeAlarmPayload } from '../../core/alarmSchedule';
import { storeBlob } from '../../core/db';
import type { AppSettings, LifeRecord } from '../../core/types';
import { AlarmPinToggles } from './AlarmPinControls';
import { isAlarmRingMinutes, readAlarmRingingLimit, type AlarmRingMinutes } from '../../../server/alarmOccurrenceState.js';
import { ALARM_RING_DURATION_OPTIONS } from '../../core/registry/settingsRegistry';

export const ALARM_PROFILES = ['Workday', 'Weekend', 'Travel', 'Early Flight', 'Power Nap'] as const;

const ALARM_VOLUME_PRESETS = [
  [0, 'Silent'], [1, 'Extremely quiet'], [2, 'Very quiet'], [5, 'Quiet'], [10, 'Soft'],
  [25, 'Moderate'], [50, 'Medium'], [75, 'Loud'], [100, 'Maximum'],
] as const;

const ALARM_RAMP_PRESETS = [0, 5, 10, 15, 30, 60, 90, 120, 180, 300];
const alarmDurationOptions = [
  { value: 'inherit', label: 'Use global setting' },
  ...ALARM_RING_DURATION_OPTIONS.map(option => ({ ...option, value: String(option.value) })),
];

export interface AlarmDraft {
  title: string;
  time: string;
  profile: string;
  enabled: boolean;
  scheduleType: 'recurring' | 'once';
  repeatDays: number[];
  scheduleDate: string;
  ringtone: string;
  ringtoneName: string;
  volume: number;
  vibrate: boolean;
  challenge: 'none' | 'math' | 'affirmation' | 'memory';
  volumeRampSec: number;
  snoozeMin: number;
  maxRingMinutes?: AlarmRingMinutes | null;
  maxSnoozes: number;
  notes: string;
  /** Prompt 2.4.1A1: this device's two independent pins, saved with the alarm. Never part of the alarm record. */
  pinNotification: boolean;
  pinTopBar: boolean;
}

export function createDefaultAlarmDraft(opts: {
  logicalToday: string;
  defaultRingtone: string;
  defaultRampSec: number;
  defaultSnoozeMin: number;
}): AlarmDraft {
  return {
    title: 'Morning Wake-Up',
    time: '07:00',
    profile: 'Workday',
    enabled: true,
    scheduleType: 'recurring',
    repeatDays: [1, 2, 3, 4, 5],
    scheduleDate: opts.logicalToday,
    ringtone: opts.defaultRingtone,
    ringtoneName: '',
    volume: DEFAULT_ALARM_VOLUME,
    vibrate: true,
    challenge: 'none',
    volumeRampSec: opts.defaultRampSec,
    snoozeMin: opts.defaultSnoozeMin,
    maxRingMinutes: null,
    maxSnoozes: 3,
    notes: '',
    // A new alarm is never pinned unless the user switches a pin on.
    pinNotification: false,
    pinTopBar: false,
  };
}

export function alarmRecordToDraft(
  record: LifeRecord,
  logicalToday: string,
  pins: { notification: boolean; topBar: boolean } = { notification: false, topBar: false },
): AlarmDraft {
  const p = normalizeAlarmPayload(record.payload as Record<string, unknown>);
  return {
    title: record.title,
    time: p.time,
    profile: p.profile,
    enabled: p.enabled,
    scheduleType: p.scheduleType ?? 'recurring',
    repeatDays: p.repeatDays ? [...p.repeatDays] : [],
    scheduleDate: p.scheduleDate || logicalToday,
    ringtone: p.ringtone || 'sunrise_harp',
    ringtoneName: p.ringtoneName || '',
    volume: p.volume ?? DEFAULT_ALARM_VOLUME,
    vibrate: p.vibrate !== false,
    challenge: p.challenge,
    volumeRampSec: p.volumeRampSec,
    snoozeMin: p.snoozeMin,
    maxRingMinutes: readAlarmRingingLimit((record.payload as Record<string, unknown>).ringingLimitV1)?.minutes ?? null,
    maxSnoozes: p.maxSnoozes,
    notes: p.notes || '',
    pinNotification: pins.notification,
    pinTopBar: pins.topBar,
  };
}

export function validateAlarmDraft(draft: AlarmDraft, now: Date = new Date()): string | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time)) {
    return 'Enter a valid alarm time (HH:MM).';
  }
  if (draft.scheduleType === 'recurring') {
    if (!draft.repeatDays || draft.repeatDays.length === 0) {
      return 'Choose at least one day for a repeating alarm, or switch to Specific Date.';
    }
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.scheduleDate)) {
      return 'Choose a date for this one-time alarm.';
    }
    const [y, m, d] = draft.scheduleDate.split('-').map(Number);
    const [hh, mm] = draft.time.split(':').map(Number);
    const target = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (!Number.isFinite(target.getTime()) || target.getTime() <= now.getTime()) {
      return 'Choose a future date and time for a one-time alarm.';
    }
  }
  if (!Number.isFinite(draft.volume) || draft.volume < 0 || draft.volume > 100) {
    return 'Alarm volume must be between 0% and 100%.';
  }
  if (!Number.isFinite(draft.volumeRampSec) || draft.volumeRampSec < 0 || draft.volumeRampSec > MAX_ALARM_RAMP_SECONDS) {
    return `Gradual ramp must be between 0 and ${MAX_ALARM_RAMP_SECONDS} seconds.`;
  }
  if (!Number.isFinite(draft.snoozeMin) || draft.snoozeMin < 1 || draft.snoozeMin > 60) {
    return 'Snooze length must be between 1 and 60 minutes.';
  }
  if (!Number.isFinite(draft.maxSnoozes) || draft.maxSnoozes < 0 || draft.maxSnoozes > 20) {
    return 'Max snoozes must be between 0 and 20.';
  }
  return null;
}

function alarmSoundOptions(describe = false) {
  return ALARM_SOUND_CATEGORIES.map((category) => (
    <optgroup key={category} label={category}>
      {ALARM_RINGTONES.filter((sound) => sound.category === category).map((sound) => (
        <option key={sound.id} value={sound.id}>
          {sound.emoji} {sound.name}{describe ? ` — ${sound.description}` : ''}
        </option>
      ))}
    </optgroup>
  ));
}

function serializeDraft(d: AlarmDraft): string {
  return JSON.stringify({
    ...d,
    repeatDays: [...d.repeatDays].sort((a, b) => a - b),
  });
}

function recordFingerprint(record: LifeRecord | null): string {
  if (!record) return 'deleted';
  return JSON.stringify([record.updatedAt, record.status, record.title, record.payload]);
}

export interface AlarmEditorSheetProps {
  open: boolean;
  mode: 'create' | 'edit';
  editingAlarmId: string | null;
  /** The initial draft snapshot created when the sheet opened. */
  initialDraft: AlarmDraft;
  /** Live record from Dexie/AppContext so concurrent sync edits and external deletions are detected. */
  currentRecord: LifeRecord | null;
  /** Fingerprint of the record at the moment the sheet opened (for edit mode). */
  openedFingerprint: string | null;
  settings: AppSettings;
  logicalToday: string;
  onPatchSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onSave: (draft: AlarmDraft, editingId: string | null) => Promise<void>;
  onClose: () => void;
  pushToast: (msg: string, opts?: { tone?: 'info' | 'ok' | 'warn' | 'danger'; canUndo?: boolean }) => void;
}

export const AlarmEditorSheet: React.FC<AlarmEditorSheetProps> = ({
  open,
  mode,
  editingAlarmId,
  initialDraft,
  currentRecord,
  openedFingerprint,
  settings,
  logicalToday,
  onPatchSettings,
  onSave,
  onClose,
  pushToast,
}) => {
  const [draft, setDraft] = useState<AlarmDraft>(initialDraft);
  const [baselineSig, setBaselineSig] = useState<string>(() => serializeDraft(initialDraft));
  const [customRamp, setCustomRamp] = useState<boolean>(() => !ALARM_RAMP_PRESETS.includes(initialDraft.volumeRampSec));
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [previewStatus, setPreviewStatus] = useState('');
  const [acknowledgedSyncFp, setAcknowledgedSyncFp] = useState<string | null>(openedFingerprint);
  const [fieldValidity, setFieldValidity] = useState({
    volume: true,
    ramp: true,
    snooze: true,
    maxSnoozes: true,
  });
  const previewAttempt = useRef(0);
  const savingLock = useRef(false);

  // Reset local draft only when the sheet opens (or switches to a different alarm id).
  const openKey = `${open}:${mode}:${editingAlarmId ?? 'new'}`;
  useEffect(() => {
    if (!open) return;
    setDraft(initialDraft);
    setBaselineSig(serializeDraft(initialDraft));
    setCustomRamp(!ALARM_RAMP_PRESETS.includes(initialDraft.volumeRampSec));
    setSaving(false);
    savingLock.current = false;
    setValidationError(null);
    setConfirmDiscardOpen(false);
    setPreviewStatus('');
    setAcknowledgedSyncFp(openedFingerprint);
    setFieldValidity({ volume: true, ramp: true, snooze: true, maxSnoozes: true });
    return () => {
      previewAttempt.current++;
      audioCoordinator.stopAlarmPreview();
    };
    // Intentionally keyed only on opening transition so parent live-sync re-renders NEVER wipe local draft!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  const stopPreview = () => {
    previewAttempt.current++;
    audioCoordinator.stopAlarmPreview();
    setPreviewStatus('');
  };

  const previewAlarm = async (ramp: number) => {
    const attempt = ++previewAttempt.current;
    const volume = settings.notificationPrefs.soundEnabled === false ? 0 : draft.volume / 100;
    setPreviewStatus('Starting preview…');
    const started = await audioCoordinator.startAlarmPreview(draft.ringtone, volume, ramp);
    if (attempt !== previewAttempt.current) return;
    setPreviewStatus(
      started
        ? volume === 0
          ? 'Silent preview'
          : ramp
            ? `Preview includes the full ${ramp}-second ramp.`
            : 'Preview at the selected volume for up to 15 seconds.'
        : 'Preview unavailable while an alarm is active or audio cannot start.',
    );
  };

  const isDirty = useMemo(() => serializeDraft(draft) !== baselineSig, [draft, baselineSig]);
  const currentFp = useMemo(() => recordFingerprint(currentRecord), [currentRecord]);
  const deletedElsewhere = mode === 'edit' && (!currentRecord || Boolean(currentRecord.deletedAt) || currentRecord.status !== 'active');
  const updatedElsewhere =
    mode === 'edit' &&
    !deletedElsewhere &&
    acknowledgedSyncFp !== null &&
    currentFp !== acknowledgedSyncFp;

  const allNumericValid = fieldValidity.volume && fieldValidity.ramp && fieldValidity.snooze && fieldValidity.maxSnoozes;

  const requestClose = () => {
    if (saving || savingLock.current) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    stopPreview();
    onClose();
  };

  const confirmDiscard = () => {
    setConfirmDiscardOpen(false);
    stopPreview();
    onClose();
  };

  const handleReloadLatest = () => {
    if (!currentRecord) return;
    // The pins belong to this device, not the record, so another device's edit never changes them.
    const fresh = { ...alarmRecordToDraft(currentRecord, logicalToday), pinNotification: draft.pinNotification, pinTopBar: draft.pinTopBar };
    setDraft(fresh);
    setBaselineSig(serializeDraft(fresh));
    setCustomRamp(!ALARM_RAMP_PRESETS.includes(fresh.volumeRampSec));
    setAcknowledgedSyncFp(currentFp);
    setValidationError(null);
  };

  const handleSave = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (savingLock.current || saving || deletedElsewhere) return;
    if (!allNumericValid) {
      setValidationError('Fix the highlighted number fields before saving.');
      return;
    }
    const err = validateAlarmDraft(draft, new Date());
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    savingLock.current = true;
    setSaving(true);
    stopPreview();
    try {
      await onSave(draft, mode === 'edit' ? editingAlarmId : null);
      onClose();
    } catch (e) {
      setValidationError(e instanceof Error ? e.message : 'Could not save alarm.');
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  };

  const updateDraft = (patch: Partial<AlarmDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    if (validationError) setValidationError(null);
  };

  return (
    <>
      <ModalDialog
        open={open}
        onClose={requestClose}
        sheet
        wide
        dismissible={!saving}
        backProtected={saving}
        title={mode === 'edit' ? 'Edit Alarm' : 'New Alarm'}
        footer={
          <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
            <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
              {deletedElsewhere
                ? 'Deleted elsewhere'
                : saving
                  ? 'Saving alarm…'
                  : isDirty
                    ? 'Unsaved changes'
                    : 'No unsaved changes'}
            </span>
            <div className="dp-row" style={{ gap: 8 }}>
              <button type="button" className="dp-btn" disabled={saving} onClick={requestClose}>
                Cancel
              </button>
              <button
                type="submit"
                form="dp-alarm-editor-form"
                className="dp-btn dp-btn-primary"
                disabled={saving || deletedElsewhere || !allNumericValid}
                data-testid="alarm-editor-save"
              >
                {saving ? 'Saving…' : mode === 'edit' ? 'Save Alarm' : 'Create Alarm'}
              </button>
            </div>
          </div>
        }
      >
        <form id="dp-alarm-editor-form" className="dp-stack" style={{ gap: 12 }} onSubmit={(e) => void handleSave(e)}>
          {deletedElsewhere && (
            <div className="dp-banner danger" role="alert" data-testid="alarm-deleted-elsewhere-banner">
              <span>
                This alarm was deleted on another device or moved to Trash. Saving is disabled so it will not be recreated.
              </span>
            </div>
          )}

          {updatedElsewhere && (
            <div className="dp-banner" role="status" data-testid="alarm-sync-conflict-banner">
              <span>
                This alarm was updated elsewhere while you were editing. Your unsaved draft is kept below; Save replaces those changes.
              </span>
              <button type="button" className="dp-btn dp-btn-sm" onClick={handleReloadLatest}>
                Reload latest
              </button>
            </div>
          )}

          {validationError && (
            <div className="dp-banner danger" role="alert" data-testid="alarm-editor-error">
              <span>{validationError}</span>
            </div>
          )}

          {/* Core time, label & profile */}
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-field-label">Alarm time</span>
              <input
                type="time"
                aria-label="Alarm time"
                className="dp-input"
                style={{ minWidth: 176, width: 'auto', fontWeight: 700, fontSize: '1.2rem', fontFamily: 'var(--dp-font-mono)' }}
                value={draft.time}
                onChange={(e) => updateDraft({ time: e.target.value })}
              />
            </label>
            <div style={{ flex: '2 1 180px' }}>
              <TextInput
                label="Alarm label"
                placeholder="Morning Wake-Up, Early Flight, Meds…"
                value={draft.title}
                onChange={(v) => updateDraft({ title: v })}
              />
            </div>
            <div style={{ flex: '1 1 130px' }}>
              <TextInput
                label="Profile"
                placeholder="Workday"
                value={draft.profile}
                onChange={(v) => updateDraft({ profile: v })}
              />
            </div>
          </div>

          <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap' }}>
            <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Profile presets:</span>
            {ALARM_PROFILES.map((prof) => (
              <button
                key={prof}
                type="button"
                className={`dp-chip ${draft.profile === prof ? 'active' : ''}`}
                onClick={() => updateDraft({ profile: prof })}
              >
                {prof}
              </button>
            ))}
          </div>

          {/* Schedule Selector: Repeat Days vs Specific Date */}
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 8, background: 'var(--dp-surface-2)' }}>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong style={{ fontSize: '0.86rem' }}>Schedule</strong>
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${draft.scheduleType === 'recurring' ? 'dp-btn-primary' : ''}`}
                aria-pressed={draft.scheduleType === 'recurring'}
                onClick={() => updateDraft({ scheduleType: 'recurring' })}
              >
                Repeating Days
              </button>
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${draft.scheduleType === 'once' ? 'dp-btn-primary' : ''}`}
                aria-pressed={draft.scheduleType === 'once'}
                onClick={() => updateDraft({ scheduleType: 'once' })}
              >
                Specific Date (One-Time)
              </button>
            </div>

            {draft.scheduleType === 'recurring' ? (
              <div className="dp-stack" style={{ gap: 6 }}>
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 5 }} role="group" aria-label="Repeat weekdays">
                  {DAY_SHORT_LABELS.map((lbl, idx) => {
                    const on = draft.repeatDays.includes(idx);
                    return (
                      <button
                        key={lbl}
                        type="button"
                        aria-pressed={on}
                        className={`dp-btn dp-btn-sm ${on ? 'dp-btn-primary' : ''}`}
                        style={{ minWidth: 44 }}
                        onClick={() => {
                          setDraft((prev) => {
                            const has = prev.repeatDays.includes(idx);
                            return {
                              ...prev,
                              repeatDays: has
                                ? prev.repeatDays.filter((d) => d !== idx)
                                : [...prev.repeatDays, idx].sort((a, b) => a - b),
                            };
                          });
                          if (validationError) setValidationError(null);
                        }}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Quick presets:</span>
                  <button type="button" className="dp-chip" onClick={() => updateDraft({ repeatDays: [0, 1, 2, 3, 4, 5, 6] })}>
                    Every Day
                  </button>
                  <button type="button" className="dp-chip" onClick={() => updateDraft({ repeatDays: [1, 2, 3, 4, 5] })}>
                    Weekdays (Mon–Fri)
                  </button>
                  <button type="button" className="dp-chip" onClick={() => updateDraft({ repeatDays: [0, 6] })}>
                    Weekends (Sat–Sun)
                  </button>
                </div>
              </div>
            ) : (
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <label className="dp-row" style={{ gap: 6 }}>
                  <span className="dp-muted" style={{ fontSize: '0.84rem' }}>Date to ring:</span>
                  <input
                    type="date"
                    aria-label="Alarm date"
                    className="dp-input"
                    style={{ width: 'auto' }}
                    value={draft.scheduleDate}
                    onChange={(e) => updateDraft({ scheduleDate: e.target.value })}
                  />
                </label>
                <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Auto-disables after ringing on {draft.scheduleDate || logicalToday}.
                </span>
              </div>
            )}
          </div>

          {/* Subpanel 1: Sound, Volume, Gradual Ramp & Vibration */}
          <details className="dp-details dp-alarm-subpanel" open>
            <summary>Sound, Volume, Gradual Ramp &amp; Vibration</summary>
            <div className="dp-stack" style={{ gap: 10, marginTop: 10 }}>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <select
                  aria-label="Alarm ringtone"
                  className="dp-select"
                  style={{ flex: '1 1 200px', width: 'auto' }}
                  value={draft.ringtone}
                  onChange={(e) => {
                    const val = e.target.value;
                    const custom = (settings.customRingtones ?? []).find((c) => `blob:${c.hash}` === val);
                    stopPreview();
                    updateDraft({ ringtone: val, ringtoneName: custom?.name ?? '' });
                  }}
                >
                  {alarmSoundOptions(true)}
                  {(settings.customRingtones ?? []).length > 0 && (
                    <optgroup label="Imported audio">
                      {(settings.customRingtones ?? []).map((cr) => (
                        <option key={cr.hash} value={`blob:${cr.hash}`}>
                          🎶 {cr.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <label className="dp-btn dp-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={13} /> Upload MP3/WAV
                  <input
                    type="file"
                    accept="audio/*"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const stored = await storeBlob(f, f.name);
                        const existing = settings.customRingtones ?? [];
                        if (!existing.some((x) => x.hash === stored.hash)) {
                          await onPatchSettings({
                            customRingtones: [...existing, { hash: stored.hash, name: f.name }],
                          });
                        }
                        stopPreview();
                        updateDraft({ ringtone: `blob:${stored.hash}`, ringtoneName: f.name });
                        pushToast(`Uploaded & selected custom ringtone "${f.name}"`);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void previewAlarm(0)}>
                  <Play size={13} /> Preview selected volume
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  disabled={draft.volumeRampSec === 0}
                  onClick={() => void previewAlarm(draft.volumeRampSec)}
                >
                  <Play size={13} /> Preview gradual ramp
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={stopPreview}>
                  <Square size={13} /> Stop preview
                </button>
              </div>
              {previewStatus && <span className="dp-muted" role="status">{previewStatus}</span>}

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                <label className="dp-stack" style={{ gap: 4, flex: '1 1 160px' }}>
                  <span className="dp-field-label">
                    <Volume2 size={13} style={{ verticalAlign: '-2px' }} /> Individual alarm volume ({draft.volume}%)
                  </span>
                  <input
                    aria-label="Individual alarm volume slider"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={draft.volume}
                    onChange={(e) => updateDraft({ volume: Number(e.target.value) })}
                  />
                </label>
                <div style={{ width: 120 }}>
                  <PercentageInput
                    label="Individual alarm volume percent"
                    hideLabel
                    min={0}
                    max={100}
                    value={draft.volume}
                    onValidityChange={(valid) => setFieldValidity((prev) => ({ ...prev, volume: valid }))}
                    onCommit={(next) => { if (next !== null) updateDraft({ volume: next }); }}
                  />
                </div>
                <select
                  aria-label="Alarm volume preset"
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={ALARM_VOLUME_PRESETS.some(([val]) => val === draft.volume) ? draft.volume : ''}
                  onChange={(e) => updateDraft({ volume: Number(e.target.value) })}
                >
                  <option value="" disabled>Volume presets</option>
                  {ALARM_VOLUME_PRESETS.map(([val, lbl]) => (
                    <option key={val} value={val}>{lbl} ({val}%)</option>
                  ))}
                </select>
                <label className="dp-row" style={{ gap: 6, minHeight: 40 }}>
                  <input
                    type="checkbox"
                    checked={draft.vibrate}
                    onChange={(e) => updateDraft({ vibrate: e.target.checked })}
                  />
                  <span>Vibrate</span>
                </label>
              </div>

              {settings.notificationPrefs.vibrateEnabled === false && (
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Vibration is off in Settings.</span>
              )}
              {(draft.volume === 0 || settings.notificationPrefs.soundEnabled === false) && (
                <span role="status" style={{ fontSize: '0.82rem' }}>This alarm is silent and may not wake you.</span>
              )}

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-field-label">Gradual volume</span>
                  <select
                    aria-label="Gradual volume duration"
                    className="dp-select"
                    style={{ width: 'auto' }}
                    value={customRamp ? 'custom' : draft.volumeRampSec}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setCustomRamp(true);
                      } else {
                        setCustomRamp(false);
                        updateDraft({ volumeRampSec: Number(e.target.value) });
                      }
                    }}
                  >
                    {ALARM_RAMP_PRESETS.map((duration) => (
                      <option key={duration} value={duration}>{duration ? `${duration} sec` : 'Off'}</option>
                    ))}
                    <option value="custom">Custom</option>
                  </select>
                </label>
                {customRamp && (
                  <div style={{ width: 150 }}>
                    <IntegerInput
                      label="Custom alarm ramp seconds"
                      min={0}
                      max={MAX_ALARM_RAMP_SECONDS}
                      unit="sec"
                      value={draft.volumeRampSec}
                      onValidityChange={(valid) => setFieldValidity((prev) => ({ ...prev, ramp: valid }))}
                      onCommit={(next) => { if (next !== null) updateDraft({ volumeRampSec: next }); }}
                    />
                  </div>
                )}
              </div>
              {draft.volumeRampSec > 0 && (
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Starts at 0% and reaches {draft.volume}% in {draft.volumeRampSec} seconds.
                </span>
              )}
              <AndroidAlarmVolume />
            </div>
          </details>

          {/* Prompt 2.4.1A1 (OWNER-FIX-04): two independent pins, on this device */}
          <fieldset className="dp-alarm-subpanel dp-stack" style={{ gap: 8, border: '1px solid var(--dp-border)', borderRadius: 'var(--dp-radius-md)', padding: 10, margin: 0 }}>
            <legend className="dp-field-label" style={{ padding: '0 4px' }}>Pinning on this device</legend>
            <AlarmPinToggles
              alarmId={mode === 'edit' ? editingAlarmId : null}
              title={draft.title.trim() || 'this alarm'}
              values={{ notification: draft.pinNotification, topBar: draft.pinTopBar }}
              onChange={(surface, pinned) => updateDraft(surface === 'notification' ? { pinNotification: pinned } : { pinTopBar: pinned })}
            />
          </fieldset>

          {/* Subpanel 2: Snooze, Dismiss Challenge & Notes */}
          <details className="dp-details dp-alarm-subpanel">
            <summary>Snooze, Wake-Up Challenge &amp; Notes</summary>
            <div className="dp-stack" style={{ gap: 10, marginTop: 10 }}>
              <div className="dp-grid-3" style={{ gap: 10 }}>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-field-label">Dismiss challenge</span>
                  <select
                    aria-label="Dismiss challenge"
                    className="dp-select"
                    value={draft.challenge}
                    onChange={(e) => updateDraft({ challenge: e.target.value as AlarmDraft['challenge'] })}
                  >
                    <option value="none">No dismiss challenge</option>
                    <option value="math">Math Puzzle Challenge</option>
                    <option value="affirmation">Affirmation Typing Challenge</option>
                    <option value="memory">Memory Code Challenge</option>
                  </select>
                </label>
                <IntegerInput
                  label="Snooze (min)"
                  min={1}
                  max={60}
                  unit="min"
                  value={draft.snoozeMin}
                  onValidityChange={(valid) => setFieldValidity((prev) => ({ ...prev, snooze: valid }))}
                  onCommit={(next) => { if (next !== null) updateDraft({ snoozeMin: next }); }}
                />
                <IntegerInput
                  label="Max snoozes"
                  min={0}
                  max={20}
                  value={draft.maxSnoozes}
                  onValidityChange={(valid) => setFieldValidity((prev) => ({ ...prev, maxSnoozes: valid }))}
                  onCommit={(next) => { if (next !== null) updateDraft({ maxSnoozes: next }); }}
                />
              </div>
              <SelectInput label="Maximum ringing duration" options={alarmDurationOptions}
                value={draft.maxRingMinutes == null ? 'inherit' : String(draft.maxRingMinutes)}
                onChange={(value) => {
                  const minutes = Number(value);
                  if (value === 'inherit') updateDraft({ maxRingMinutes: null });
                  else if (isAlarmRingMinutes(minutes)) updateDraft({ maxRingMinutes: minutes });
                }} />
              <TextInput
                label="Wake-up note"
                placeholder="Optional wake-up note shown when ringing…"
                value={draft.notes}
                onChange={(v) => updateDraft({ notes: v })}
              />
            </div>
          </details>
        </form>
      </ModalDialog>

      <ConfirmSheet
        open={confirmDiscardOpen}
        title="Discard alarm changes?"
        message="Your unsaved changes to this alarm will be discarded. The existing alarm schedule will stay unchanged."
        confirmLabel="Discard"
        cancelLabel="Keep Editing"
        tone="danger"
        onConfirm={confirmDiscard}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
};
