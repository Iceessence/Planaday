// Prompt 2.4.1A11 (AL-004, navigation contract): the one answer to "does the module switch let this destination open?".
//
// Settings → Navigation → Use <module> turned off means the module is not offered: menus, tiles, the Command Palette,
// search and Help leave it out, and its placed actions are refused. A `#view/<id>` address still opens any registered
// destination (Prompt 2.2, NAV-02); whether addresses and in-module links should obey the switch is recorded for the
// owner's decision in SHARED_ARCHITECTURE_CONTRACTS.md. Hiding a destination in a presentation (Simple) is discovery only.

import { layoutModuleForView } from './layout/layoutModules';
import type { AppSettings, NavView } from './types';

export type DestinationAccess = { open: true } | { open: false; reason: string };

export function destinationAccess(settings: Pick<AppSettings, 'enabledModules'>, view: NavView): DestinationAccess {
  const moduleId = layoutModuleForView(view).moduleId;
  if (moduleId && settings.enabledModules?.[moduleId] === false) {
    return { open: false, reason: 'This module is turned off in Settings → Navigation.' };
  }
  return { open: true };
}
