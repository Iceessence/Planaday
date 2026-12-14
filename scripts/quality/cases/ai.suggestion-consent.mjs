import { click, fill, reload, requireOutcome, rows, until } from '../browser.mjs';

// 2.4.1A11 §8: All-in-One → Automations & AI → Propose Suggestion passes the shared AI decision. Synthetic text only.
// The page counts its own requests to an AI generate path: an external address without Explicit Privacy Opt-In gets
// none; the harness's own local server, standing in for a local model, gets exactly one (it answers 503).
const SECTION = '#sec-automations';
const EXTERNAL = 'https://ai.quality.test';

const pointOf = (cdp, expression, outcome, detail) => until(() => cdp.eval(`(() => {
  const node = ${expression};
  if (!node) return null;
  node.scrollIntoView({ block: 'center' });
  const rect = node.getBoundingClientRect();
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(x, y);
  return hit && (hit === node || node.contains(hit) || hit.contains(node)) ? { x, y } : null;
})()`), outcome, detail);
const press = async (cdp, point) => {
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
};

export default async function suggestionConsent(cdp, _fixture, record, fault) {
  const settingsRow = async () => (await rows(cdp, 'settings')).find(row => row.id === 'app-settings');
  const identify = async phase => {
    const settings = (await rows(cdp, 'settings')).filter(row => row.id === 'app-settings');
    requireOutcome(settings.length === 1, phase, 'The synthetic app settings record is missing or duplicated');
    record.identity(phase, settings[0].id);
  };
  const baseline = await rows(cdp, 'records');
  // Each phase starts on a freshly loaded page, so a result on screen is always the one the phase produced.
  const prepare = async outcome => {
    await cdp.eval(`(() => {
      window.__qualityAiRequests = [];
      const real = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input && input.url ? input.url : input);
        if (/\\/api\\/generate$/.test(url)) window.__qualityAiRequests.push(url);
        return real(input, init);
      };
    })()`);
    await click(cdp, `${SECTION} button[aria-expanded="false"]`, null, outcome);
  };
  const requests = () => cdp.eval('window.__qualityAiRequests.length');

  await prepare('denied');
  const helperSwitch = `[...document.querySelectorAll('${SECTION} label')].find(label => label.textContent.includes('Enable Local/BYOK AI Helpers'))?.querySelector('input[type=checkbox]')`;
  await press(cdp, await pointOf(cdp, helperSwitch, 'denied', 'the AI helper switch is unavailable'));
  await until(async () => (await settingsRow())?.aiEnabled === true, 'denied', 'turning the AI helper on was not saved');
  requireOutcome((await settingsRow())?.aiConfig?.allowExternalData !== true, 'denied', 'the fixture already has Explicit Privacy Opt-In on');

  const useEndpoint = async (endpoint, outcome) => {
    await fill(cdp, `${SECTION} input[aria-label="AI endpoint"]`, endpoint, outcome);
    await cdp.eval('document.activeElement && document.activeElement.blur()');
    await until(async () => (await settingsRow())?.aiEndpoint === endpoint, outcome, 'the AI endpoint was not saved');
  };
  const propose = async outcome => {
    await fill(cdp, `${SECTION} textarea[aria-label="Text for the AI suggestion"]`, 'Synthetic quality text: buy flour.', outcome);
    await click(cdp, `${SECTION} button`, 'Propose Suggestion (Never Auto-Overwrites)', outcome);
    return until(() => cdp.eval(`(() => {
      const section = document.querySelector('${SECTION}');
      const alert = section.querySelector('[role="alert"]');
      if (alert && alert.textContent.includes('Nothing was sent.')) return { refused: true };
      if ([...section.querySelectorAll('strong')].some(node => node.textContent.includes('AI Proposal'))) return { refused: false };
      return null;
    })()`), outcome, 'Propose Suggestion showed neither a refusal nor a proposal');
  };

  // Denied: an external address without Explicit Privacy Opt-In. A fault points it at the local server instead.
  await useEndpoint(fault === 'ai-denied-request-sent' ? await cdp.eval('location.origin') : EXTERNAL, 'denied');
  const denied = { ...(await propose('denied')), requests: await requests() };
  requireOutcome(denied.refused && denied.requests === 0, 'denied', `an external address without consent was not refused (${JSON.stringify(denied)})`);
  await identify('denied');
  record('denied', denied);

  // Allowed: a local address gets exactly one request.
  await useEndpoint(await cdp.eval('location.origin'), 'allowed');
  await reload(cdp);
  await prepare('allowed');
  const allowed = { ...(await propose('allowed')), requests: await requests() };
  requireOutcome(!allowed.refused && allowed.requests === 1, 'allowed', `a local address did not receive exactly one request (${JSON.stringify(allowed)})`);
  await identify('allowed');
  record('allowed', allowed);
  record.isolation(baseline, await rows(cdp, 'records'));
}
