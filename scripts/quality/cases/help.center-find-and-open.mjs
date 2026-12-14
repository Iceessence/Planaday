import { click, fill, navigate, requireOutcome, rows, until } from '../browser.mjs';
import { readTopic } from './layouts.discover-profile.mjs';

// 2.4.1A10: the public entry. Guide → Help Center opens search first, a topic found by search leads to its real
// destination, and a denied topic offers no way in. The revoked workspace grant uses the A9 synthetic host because
// the live application cannot produce one on demand.
export default async function findAndOpen(cdp, _fixture, record, fault, mode) {
  // Check the actual persisted preferences record at each step, including after returning to Guide.
  const identify = async phase => {
    const settings = (await rows(cdp, 'settings')).filter(row => row.id === 'app-settings');
    requireOutcome(settings.length === 1, phase, 'The synthetic app settings record is missing or duplicated');
    record.identity(phase, settings[0].id);
  };
  const baseline = await rows(cdp, 'records');
  const wrong = fault === 'help-wrong-settings-page';
  await click(cdp, 'button', 'Help Center', 'search');
  await until(() => cdp.eval('!!document.querySelector("dialog.dp-help input")'), 'search', 'Help Center did not open');
  const searchFirst = await cdp.eval('!document.querySelector("dialog.dp-help article") && document.activeElement === document.querySelector("dialog.dp-help input")');
  requireOutcome(searchFirst, 'search', 'Help Center did not open on search with the search field focused');
  await fill(cdp, 'dialog.dp-help input', wrong ? 'navigation' : 'layout profiles', 'search');
  const topic = wrong ? 'center.navigation' : 'feature.layouts.profiles';
  const found = await until(() => cdp.eval(`!!document.querySelector('dialog.dp-help [data-topic="${topic}"]')`), 'search', 'the topic was not found');
  await identify('search');
  record('search', { searchFirst, found });
  await click(cdp, `dialog.dp-help [data-topic="${topic}"]`, null, 'navigate');
  await until(() => cdp.eval('!!document.querySelector("dialog.dp-help article")'), 'navigate', 'the article did not render');
  await click(cdp, 'dialog.dp-help article button', 'Open Settings', 'navigate');
  const route = await cdp.eval('location.hash');
  requireOutcome(route === '#settings/layout_profiles', 'navigate', `Help opened ${route} instead of Layout profiles`);
  const rendered = await until(() => cdp.eval('!!document.querySelector(\'[data-testid="layout-profiles-panel"]\')'), 'navigate', 'Layout profiles did not render');
  await identify('navigate');
  record('navigate', { route, rendered, closed: await cdp.eval('!document.querySelector("dialog.dp-help")') });
  await navigate(cdp, 'guide');
  const before = await cdp.eval('location.hash');
  await readTopic(cdp, 'feature.actions.safeExecution', mode, fault === 'help-grant-after-denial');
  const denial = {
    blocked: await cdp.eval(`document.querySelector('.dp-help article').textContent.includes('Permission required') && !document.querySelector('.dp-help article .dp-btn-primary')`),
    unchanged: before === await cdp.eval('location.hash'),
  };
  requireOutcome(denial.blocked && denial.unchanged, 'denied', 'a denied Help topic exposed navigation or changed the route');
  await identify('denied');
  record('denied', denial);
  await click(cdp, '.dp-help button', 'Close Help', 'denied');
  record.isolation(baseline, await rows(cdp, 'records'));
}
