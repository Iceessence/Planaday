import { navigate, reload, rows, select, until } from '../browser.mjs';

const locator = '[data-setting-id="time_suite.alarm.ringingLimit"] select';
const route = '#settings/module/time_suite/time_suite.alarm.ringingLimit';
const preferences = async cdp => (await rows(cdp, 'settings')).find(row => row.id === 'app-settings');

export default async function alarmRingingLimit(cdp, _fixture, record, fault) {
  await navigate(cdp, 'settings', route);
  const before = await rows(cdp, 'records');
  if (fault === 'alarm-ringing-limit-discarded') {
    await cdp.eval(`(() => {
      if (location.hostname !== '127.0.0.1') throw Error('Quality faults require an isolated fixture');
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, ...args) {
        return this.name === 'settings' && value?.notificationPrefs?.alarmMaxRingMinutes === 2
          ? this.get(value.id) : put.call(this, value, ...args);
      };
    })()`);
  }
  await select(cdp, locator, '2', 'reachability');
  const stored = await until(async () => {
    const saved = await preferences(cdp);
    return saved?.notificationPrefs?.alarmMaxRingMinutes === 2 && saved;
  }, 'save', 'the ringing limit did not persist');
  record('save', { minutes: stored.notificationPrefs.alarmMaxRingMinutes });
  record.identity('save', stored.id);

  await reload(cdp);
  await navigate(cdp, 'settings', route);
  await until(() => cdp.eval(`document.querySelector(${JSON.stringify(locator)})?.value === '2'`), 'reload', 'the editor did not show the saved ringing limit');
  const after = await preferences(cdp);
  record('reload', { minutes: after.notificationPrefs.alarmMaxRingMinutes });
  record.identity('reload', after.id);
  record.isolation(before, await rows(cdp, 'records'));
}
