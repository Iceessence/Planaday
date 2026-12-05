import React, { useRef, useState } from 'react';
import { ModalDialog } from '../Common/ModalDialog';
import { useApp } from '../../core/AppContext';
import { applyOnboardingPreset, ONBOARDING_PRESETS, type OnboardingPreset } from '../../data/sampleData';
import { getBuildDistributionChannel } from '../../core/entitlements';
import { presentationPlatform, selectablePresentationModes, type PresentationModeId } from '../../core/presentationMode';

export const OnboardingModal: React.FC = () => {
  const { ready, settings, patchSettings, logicalToday, pushToast, setPresentationMode } = useApp();
  // Prompt 2.1 (PHONE-02): a new Android installation starts with Phone selected as a recommendation; the user confirms
  // or changes it here, and can switch at any time in Settings.
  const [interfaceMode, setInterfaceMode] = useState<PresentationModeId>(
    () => (getBuildDistributionChannel() === 'play_store' ? 'simple'
      : presentationPlatform() === 'android' ? 'phone' : (settings.interfaceMode ?? 'advanced'))
  );
  const [selected, setSelected] = useState<OnboardingPreset['id']>('tactile-paper');
  const [loadSamples, setLoadSamples] = useState(true);
  const [dayBoundary, setDayBoundary] = useState(ONBOARDING_PRESETS.find((p) => p.id === 'tactile-paper')?.dayBoundaryHour ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  if (!ready || settings.onboardingCompleted) return null;

  const finish = async (skip = false) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await setPresentationMode(interfaceMode);
      if (skip) await patchSettings({ onboardingCompleted: true });
      else {
        await applyOnboardingPreset(selected, { loadSamples, dayBoundaryHour: dayBoundary, logicalToday });
        pushToast(`Welcome to Planaday (${interfaceMode === 'simple' ? 'Simple Planner' : interfaceMode === 'phone' ? 'Phone' : 'Advanced OS'} Mode)!`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Setup could not finish. Please try again.';
      setError(message);
      pushToast(message, { tone: 'warn' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={!settings.onboardingCompleted}
      onClose={() => { if (!lock.current) void finish(true); }}
      dismissible={!busy}
      title="Welcome to Planaday — 30-Second Setup"
      wide
    >
      <div className="dp-stack" style={{ gap: 6 }}>
        <strong style={{ fontSize: '0.88rem' }}>1. Choose Your Experience (switch anytime without losing data)</strong>
        <div className="dp-grid-2">
          <button
            type="button"
            className="dp-card"
            disabled={busy}
            aria-pressed={interfaceMode === 'simple'}
            style={{
              textAlign: 'start',
              cursor: 'pointer',
              borderColor: interfaceMode === 'simple' ? 'var(--dp-accent)' : undefined,
              borderWidth: interfaceMode === 'simple' ? 2 : 1,
            }}
            onClick={() => setInterfaceMode('simple')}
          >
            <strong>🌿 Simple Planner Mode</strong>
            <p className="dp-muted" style={{ margin: '6px 0 0', fontSize: '0.82rem' }}>
              Clean, fast everyday planner with Calendar, Today, Notes, Tasks, Chores &amp; Diary. Enable individual advanced tools anytime.
            </p>
          </button>
          <button
            type="button"
            className="dp-card"
            disabled={busy}
            aria-pressed={interfaceMode === 'advanced'}
            style={{
              textAlign: 'start',
              cursor: 'pointer',
              borderColor: interfaceMode === 'advanced' ? 'var(--dp-accent)' : undefined,
              borderWidth: interfaceMode === 'advanced' ? 2 : 1,
            }}
            onClick={() => setInterfaceMode('advanced')}
          >
            <strong>⚡ Advanced Personal OS Mode</strong>
            <p className="dp-muted" style={{ margin: '6px 0 0', fontSize: '0.82rem' }}>
              Everything unlocked: Kitchen, Time Suite, Automations, Smart Home, PDF Studio, Laboratory, Analytics &amp; deep customization.
            </p>
          </button>
          <button
            type="button"
            className="dp-card"
            disabled={busy}
            aria-pressed={interfaceMode === 'phone'}
            style={{
              textAlign: 'start',
              cursor: 'pointer',
              borderColor: interfaceMode === 'phone' ? 'var(--dp-accent)' : undefined,
              borderWidth: interfaceMode === 'phone' ? 2 : 1,
            }}
            onClick={() => setInterfaceMode('phone')}
          >
            <strong>📱 Phone Mode{presentationPlatform() === 'android' ? ' (recommended on this phone)' : ''}</strong>
            <p className="dp-muted" style={{ margin: '6px 0 0', fontSize: '0.82rem' }}>
              {selectablePresentationModes().find((mode) => mode.id === 'phone')?.description}
            </p>
          </button>
        </div>
      </div>

      <p className="dp-muted" style={{ margin: 0 }}>
        2. Pick your starting tactile theme preset. Every theme, paper surface, and module can be customized anytime in one click.
      </p>

      <div className="dp-grid-2">
        {ONBOARDING_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="dp-card"
            disabled={busy}
            aria-pressed={selected === preset.id}
            style={{
              textAlign: 'start',
              cursor: 'pointer',
              borderColor: selected === preset.id ? 'var(--dp-accent)' : undefined,
              borderWidth: selected === preset.id ? 2 : 1,
            }}
            onClick={() => {
              setSelected(preset.id);
              setDayBoundary(preset.dayBoundaryHour);
            }}
          >
            <strong>{preset.name}</strong>
            <p className="dp-muted" style={{ margin: '6px 0 0', fontSize: '0.84rem' }}>
              {preset.tagline}
            </p>
          </button>
        ))}
      </div>

      <div className="dp-between" style={{ paddingTop: 4 }}>
        <label className="dp-row">
          <input type="checkbox" disabled={busy} checked={loadSamples} onChange={(e) => setLoadSamples(e.target.checked)} />
          <span>Load removable starter sample data (1-click clean wipe anytime)</span>
        </label>
        <label className="dp-row">
          <span className="dp-muted">Day starts at:</span>
          <select
            className="dp-select"
            style={{ width: 'auto' }}
            disabled={busy}
            value={dayBoundary}
            onChange={(e) => setDayBoundary(Number(e.target.value))}
          >
            <option value={0}>Midnight</option>
            <option value={3}>3:00 AM</option>
            <option value={4}>4:00 AM</option>
          </select>
        </label>
      </div>

      {error && <p role="alert" style={{ color: 'var(--dp-danger)' }}>{error}</p>}
      <div className="dp-between">
        <button
          type="button"
          className="dp-btn dp-btn-ghost"
          disabled={busy}
          onClick={() => void finish(true)}
        >
          Skip for now
        </button>
        <button type="button" className="dp-btn dp-btn-primary" disabled={busy} onClick={() => void finish()}>
          {busy ? 'Setting up…' : 'Open My Planner'}
        </button>
      </div>
    </ModalDialog>
  );
};
