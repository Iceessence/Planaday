// Prompt 2.4 (UX-24-O1): the established Settings content that most Settings Center pages embed, loaded once and
// shared by the Settings Center and its panels so a page whose code is loaded renders without a loading flash.

import type React from 'react';
import { lazyWithPreload } from '../../Common/lazyWithPreload';
import type { SettingsView as SettingsViewComponent } from '../SettingsView';

export const EmbeddedSettingsView = lazyWithPreload<React.ComponentProps<typeof SettingsViewComponent>>(
  () => import('../SettingsView').then(module => ({ default: module.SettingsView })),
);
