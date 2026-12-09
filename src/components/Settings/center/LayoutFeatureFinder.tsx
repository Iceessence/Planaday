// Prompt 2.4.1A4 (Checkpoint P): the Layout Explorer's "Find a feature" tab. Loaded only when the tab opens, with the
// generated digest of the feature registry it reads (see src/core/layout/featureAccess.ts for where every answer comes
// from; the registry itself is never part of the application).

import React, { useMemo, useState } from 'react';
import { ACCESS_PRESENTATIONS, findFeatures, type FeatureAccess } from '../../../core/layout/featureAccess';
import { FEATURE_DIGEST } from '../../../core/layout/featureDigest.generated';
import { useLayout } from '../../../core/layout/useLayout';
import { presentationModeDefinition, type PresentationModeId } from '../../../core/presentationMode';
import { SearchInput, SelectInput } from '../../Common/Fields';

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

const FeatureCard: React.FC<{ access: FeatureAccess }> = ({ access }) => (
  <article className="dp-card dp-stack" style={{ padding: 14, gap: 6 }} data-feature={access.feature} data-exists={access.exists ? 'yes' : 'no'}>
    <h3 style={{ margin: 0, fontSize: '1rem' }}>{access.title}</h3>
    <p className="dp-muted" style={{ margin: 0 }}>{access.summary}</p>
    <dl className="dp-lx-facts">
      <dt>In this layout</dt>
      <dd data-fact="exists">{access.exists ? access.kindLabel : `No. ${access.kindLabel}.`}</dd>
      <dt>How to reach it</dt>
      <dd data-fact="where">{access.where}{access.condition ? ` (${access.condition})` : ''}</dd>
      {access.explanation && <><dt>Why</dt><dd data-fact="explanation">{access.explanation}</dd></>}
      {access.exists && (
        <>
          <dt>Visible by default</dt><dd data-fact="visible">{yesNo(access.visibleByDefault)}</dd>
          <dt>Can be switched on</dt><dd data-fact="enable">{yesNo(access.canEnable)}</dd>
          <dt>Can be moved</dt><dd data-fact="move">{yesNo(access.canMove)}</dd>
          <dt>Needs another step</dt>
          <dd data-fact="secondary">{access.secondaryWorkflow ? 'Yes: it is inside an item, a nested screen, a menu or Settings.' : 'No'}</dd>
        </>
      )}
      <dt>Platforms</dt><dd data-fact="platforms">{access.platforms}</dd>
      {access.parts.length > 0 && (
        <>
          <dt>Screen parts</dt>
          <dd data-fact="parts">
            {access.parts.map(part => `${part.label} (${part.visibleByDefault ? 'shown' : 'hidden'} by default${part.movable ? ', movable' : ''}${part.essential ? ', always available' : ''})`).join('; ')}
          </dd>
        </>
      )}
      <dt>Help</dt><dd data-fact="help">{access.help.note}</dd>
    </dl>
  </article>
);

const LayoutFeatureFinder: React.FC = () => {
  const layout = useLayout();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<PresentationModeId>(layout.savedShell.mode);
  const results = useMemo(() => findFeatures(query, mode, FEATURE_DIGEST), [query, mode]);
  return (
    <div className="dp-stack" data-testid="layout-features">
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <p style={{ margin: 0 }}>Find out whether a feature is in a layout, how to reach it, and whether you can show, hide or move it.</p>
        <SearchInput label="Find a feature" placeholder="Find a feature…" value={query} onChange={setQuery} />
        <SelectInput label="Layout" value={mode} onChange={value => setMode(value)}
          options={ACCESS_PRESENTATIONS.map(item => ({ value: item, label: presentationModeDefinition(item).label }))} />
      </section>
      <p className="dp-muted" role="status" style={{ margin: 0 }}>{results.length === 1 ? '1 feature' : `${results.length} features`}</p>
      {results.map(access => <FeatureCard key={access.feature} access={access} />)}
    </div>
  );
};

export default LayoutFeatureFinder;
