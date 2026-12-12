import { isDeepStrictEqual } from 'node:util';
import { click, navigate, reload, requireOutcome, rows, until } from '../browser.mjs';

export default async function detachFile(cdp, _fixture, record, fault) {
  const baseline = await rows(cdp, 'records');
  const note = baseline.find(row => row.type === 'note' && row.title === 'Welcome to Planaday Stationery Guide');
  const read = async () => (await rows(cdp, 'records')).find(row => row.id === note.id);
  const others = records => records.filter(row => row.id !== note.id);
  const files = row => row.payload.attachmentBlobIds ?? [];
  const card = `document.querySelector('input[aria-label="Select note Welcome to Planaday Stationery Guide"]')?.closest('.dp-card')`;
  await until(() => cdp.eval(`Boolean(${card})`), 'attach', 'note unavailable');
  await cdp.eval(`${card}.click()`);
  await until(() => cdp.eval(`Boolean(document.querySelector('main input[type=file][accept*="application/pdf"]'))`), 'attach', 'file input unavailable');
  await cdp.eval(`(() => {
    const input = document.querySelector('main input[type=file][accept*="application/pdf"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xza0AAAAASUVORK5CYII='), c => c.charCodeAt(0))], 'pixel.png', { type: 'image/png' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const attached = await until(async () => {
    const row = await read();
    return files(row).length === 1 && row;
  }, 'attach', 'file missing from note');
  const [hash] = files(attached);
  record.identity('attach', attached.id);
  record('attach', { files: files(attached).length });
  if (fault === 'notes-detach-no-write') {
    await cdp.eval(`(() => {
      if (location.hostname !== '127.0.0.1') throw Error('Quality faults require an isolated fixture');
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, ...args) {
        return this.name === 'records' && value?.type === 'note' && !value.payload.attachmentBlobIds?.length
          ? this.get(value.id) : put.call(this, value, ...args);
      };
    })()`);
  }
  await click(cdp, 'button', 'Remove attachment 1 from note', 'remove');
  const removed = await until(async () => {
    const row = await read();
    return !files(row).length && row;
  }, 'remove', 'reference still present');
  requireOutcome(isDeepStrictEqual(removed.payload, { ...attached.payload, attachmentBlobIds: [] }), 'remove', 'other note fields changed');
  const bytesRetained = (await rows(cdp, 'blobs')).some(blob => blob.hash === hash && blob.size > 0);
  requireOutcome(bytesRetained, 'remove', 'removed file no longer recoverable');
  record.identity('remove', removed.id);
  record('remove', { files: files(removed).length, bytesRetained });
  await cdp.eval("document.activeElement?.blur(); window.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}))");
  for (const phase of ['undo', 'reload']) {
    if (phase === 'reload') {
      await reload(cdp);
      await navigate(cdp, 'notes');
    }
    const restored = await until(async () => {
      const row = await read();
      return isDeepStrictEqual(row.payload, attached.payload) && row;
    }, phase, 'restored attachment or body differs');
    record.identity(phase, restored.id);
    record(phase, { sameFile: files(restored)[0] === hash });
  }
  record.isolation(others(baseline), others(await rows(cdp, 'records')));
}
