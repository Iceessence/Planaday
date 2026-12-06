// Prompt 2.4 (UX-24-L1–L10): the Layout Explorer. This first version lists the layouts; the comparison matrix,
// previews, trial and filters build on the presentation registry (src/core/registry/presentationRegistry.ts).

import React from 'react';
import type { LayoutModuleId } from '../../../core/layout/layoutModules';
import { PRESENTATION_MODES } from '../../../core/presentationMode';
import type { CenterTarget } from '../../../core/registry/settingsCenterCategories';

const LayoutExplorer: React.FC<{ initialModule?: LayoutModuleId; onNavigate: (target: CenterTarget) => void }> = () => (
  <section className="dp-card dp-stack" style={{ padding: 14 }} data-testid="layout-explorer">
    <ul className="dp-stack" style={{ margin: 0, paddingLeft: 18 }}>
      {PRESENTATION_MODES.map(mode => (
        <li key={mode.id}><strong>{mode.label}</strong> — {mode.status === 'delivered' ? mode.description : 'Planned; not available yet.'}</li>
      ))}
    </ul>
  </section>
);

export default LayoutExplorer;
