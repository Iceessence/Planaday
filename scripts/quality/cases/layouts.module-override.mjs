import { navigate, reload, requireOutcome, rows, select, until } from '../browser.mjs';

const TASKS_LAYOUT = '[data-testid="module-layouts-panel"] [data-module="tasks"][role="listitem"] select';
const devicePreferences = async cdp => (await rows(cdp, 'settings')).find(row => row.id === 'device-prefs');

export default async function layoutOverrideJourney(cdp, _fixture, record, fault) {
  await navigate(cdp, 'settings', '#settings/module_customization');
  const baseline = await rows(cdp, 'records');
  if (fault === 'layout-override-no-effect') {
    await cdp.eval(`(() => {
      if (location.hostname !== '127.0.0.1') throw Error('Quality faults require a loopback fixture');
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, ...args) {
        return this.name === 'settings' && value?.id === 'device-prefs'
          && Object.values(value.layout?.contexts ?? {}).some(context => context.moduleOverrides?.tasks === 'phone')
          ? this.get(value.id) : put.call(this, value, ...args);
      };
    })()`);
  }
  await select(cdp, TASKS_LAYOUT, 'phone', 'reachability');
  const override = prefs => Object.values(prefs?.layout?.contexts ?? {}).find(context => context.moduleOverrides?.tasks === 'phone')?.moduleOverrides;
  const saved = await until(async () => {
    const prefs = await devicePreferences(cdp);
    return override(prefs) ? prefs : null;
  }, 'save', 'the selected layout did not persist in device preferences', 3000);
  const savedOverride = override(saved);
  requireOutcome(Object.keys(savedOverride).length === 1, 'save', 'the layout selector changed another module');
  record('save', { tasks: savedOverride.tasks, chores: savedOverride.chores ?? 'inherit', shell: saved.presentationMode });
  record.identity('save', saved.id);

  await reload(cdp);
  const tasks = await navigate(cdp, 'tasks');
  const chores = await navigate(cdp, 'chores');
  const reloaded = await devicePreferences(cdp);
  requireOutcome(tasks.shell === chores.shell && override(reloaded)?.tasks === 'phone', 'reload', 'reload lost the override or changed the shell');
  record('reload', { tasks: tasks.module, chores: chores.module, shell: tasks.shell });
  record.identity('reload', reloaded.id);
  record.isolation(baseline, await rows(cdp, 'records'));
}
