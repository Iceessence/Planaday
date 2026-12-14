// Prompt 2.4 (UX-24-D3): opening a place in the Settings Center from anywhere (a module, search, a notice).
//
// The deep link is the hash (`#settings/module/chores`), which App already follows to the Settings view; the event
// covers the case where the hash is already set. The session key keeps the request if Settings mounts later.

import { buildCenterHash, type CenterTarget } from '../../../core/registry/settingsCenterCategories';

export const SETTINGS_TARGET_EVENT = 'planaday:open-settings-tab';
export const PENDING_SETTINGS_KEY = 'planaday.pending-settings-tab';

export function settingsTargetSlug(target: CenterTarget): string {
  return buildCenterHash(target).replace(/^#settings\/?/, '');
}

export function openSettingsTarget(target: CenterTarget, onSameHash?: () => void): void {
  if (typeof window === 'undefined') return;
  const slug = settingsTargetSlug(target);
  try { window.sessionStorage?.setItem(PENDING_SETTINGS_KEY, slug); } catch { /* session storage is optional */ }
  const hash = buildCenterHash(target);
  if (window.location.hash !== hash) window.location.hash = hash;
  else onSameHash?.();
  window.dispatchEvent(new CustomEvent(SETTINGS_TARGET_EVENT, { detail: slug }));
}
