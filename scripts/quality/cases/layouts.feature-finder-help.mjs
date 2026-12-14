import { click, fill, navigate, requireOutcome, rows, until } from '../browser.mjs';

// 2.4.1A10: the Help fact in Settings → Layout Explorer → Find a feature names a search the Help Center resolves.
export default async function finderHelp(cdp, _fixture, record, fault) {
  // Check the actual persisted preferences record at each step, including after returning to Guide.
  const identify = async phase => {
    const settings = (await rows(cdp, 'settings')).filter(row => row.id === 'app-settings');
    requireOutcome(settings.length === 1, phase, 'The synthetic app settings record is missing or duplicated');
    record.identity(phase, settings[0].id);
  };
  const baseline = await rows(cdp, 'records');
  await navigate(cdp, 'settings', '#settings/layout_explorer');
  await click(cdp, '#lx-tab-features', null, 'find');
  const panel = '[data-testid="layout-features"]';
  await until(() => cdp.eval(`!!document.querySelector('${panel}')`), 'find', 'Find a feature did not load');
  await fill(cdp, `${panel} input`, 'layouts.profiles', 'find');
  const card = `${panel} [data-feature="layouts.profiles"]`;
  const note = await until(() => cdp.eval(`document.querySelector('${card} [data-fact="help"]')?.textContent ?? null`), 'find', 'the feature card has no Help fact');
  const quoted = note.match(/Help Center: search for “(.+)”/)?.[1];
  requireOutcome(!!quoted, 'find', `the Help fact names no search: ${note}`);
  await identify('find');
  record('find', { feature: 'layouts.profiles', instruction: true });
  const query = fault === 'feature-finder-help-unresolved' ? 'Quality audit unresolved term' : quoted;
  await navigate(cdp, 'guide');
  await click(cdp, 'button', 'Help Center', 'follow');
  await fill(cdp, 'dialog.dp-help input', query, 'follow');
  const topic = 'feature.layouts.profiles';
  const found = await until(() => cdp.eval(`!!document.querySelector('dialog.dp-help [data-topic="${topic}"]')`), 'follow', `Help search for “${query}” did not list the feature topic`);
  requireOutcome(found, 'follow', 'the feature topic was not listed');
  await click(cdp, `dialog.dp-help [data-topic="${topic}"]`, null, 'follow');
  const rendered = await until(() => cdp.eval('!!document.querySelector("dialog.dp-help article")'), 'follow', 'the article did not render');
  await identify('follow');
  record('follow', { topic, rendered });
  await click(cdp, 'dialog.dp-help button', 'Close Help', 'follow');
  record.isolation(baseline, await rows(cdp, 'records'));
}
