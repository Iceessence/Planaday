// Prompt 2.4 (UX-24-L5, UX-24-L6): starting the application inside a live preview frame.
//
// The sandbox (previewSandbox.ts) has already given the frame storage of its own, so the database opened here is a
// new, empty one. It gets default settings in the chosen light or dark theme, the layout being previewed, and the
// application's own sample records. Sync is off and the frame never signs in.

import { capabilityForPresentation, isDeliveredPresentationMode, type PresentationModeId } from '../presentationMode';
import { THEME_PRESETS } from '../../data/themes';
import { seedSampleData } from '../../data/sampleData';
import { logicalTodayFor } from '../choreActions';
import { db, DEFAULT_SYNC_POLICY, getOrInitSettings, saveDevicePrefs } from '../db';
import { normalizeLayoutContext } from './layoutPrefs';
import type { LayoutPreviewConfig } from './previewSandbox';

const LIGHT_PRESET = 'warm-stationery';
const DARK_PRESET = 'midnight-studio';

export async function prepareLayoutPreview(config: LayoutPreviewConfig): Promise<void> {
  const shell: PresentationModeId = isDeliveredPresentationMode(config.shell as PresentationModeId) ? config.shell as PresentationModeId : 'advanced';
  const preset = THEME_PRESETS.find(item => item.id === (config.theme === 'dark' ? DARK_PRESET : LIGHT_PRESET)) ?? THEME_PRESETS[0];
  const settings = await getOrInitSettings();
  await db.settings.put({
    ...settings,
    onboardingCompleted: true,
    operatingMode: 'offline-computer',
    syncServerUrl: '',
    syncFallbackUrl: '',
    syncPolicy: { ...DEFAULT_SYNC_POLICY, ...(settings.syncPolicy ?? {}), mode: 'offline' },
    weatherEnabled: false,
    themePresetId: preset.id,
    customTokens: { ...preset.tokens },
    paperMaterial: preset.defaultPaper,
    colorScheme: preset.isDark ? 'dark' : 'light',
    interfaceMode: capabilityForPresentation(shell),
    startupView: undefined,
  });
  await saveDevicePrefs({
    presentationMode: shell,
    phoneModeRecommendationDismissed: true,
    layout: {
      version: 1,
      contexts: {
        default: normalizeLayoutContext({ moduleOverrides: config.moduleOverrides ?? {}, customizations: config.customizations ?? {} }),
      },
    },
  });
  await seedSampleData(logicalTodayFor(settings));
  if (config.view) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#view/${config.view}`);
}

/** A small label inside the frame, so a screenshot of a preview is never mistaken for real data. */
export function showLayoutPreviewBadge(config: LayoutPreviewConfig): void {
  const badge = document.createElement('div');
  badge.className = 'dp-layout-preview-badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = `Preview · sample data${config.label ? ` · ${config.label}` : ''}`;
  document.body.appendChild(badge);
}
