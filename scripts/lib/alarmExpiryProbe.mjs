/** Configures the fixture after the existing deliberate alarm probe has planted it. */
export async function setAuditRingingDuration({ id, target, minutes }) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(localStorage.getItem('planaday.active-account-database') || 'dayplana-v2');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise((resolve, reject) => {
      const tx = database.transaction('records', 'readwrite');
      const records = tx.objectStore('records');
      const read = records.get(id);
      read.onsuccess = () => {
        if (!read.result) return tx.abort();
        const record = read.result;
        records.put({ ...record, payload: { ...record.payload, volume: 5, ringingLimitV1: { minutes, changedAtMs: target - 12_000 } } });
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new Error('The deliberate ringing fixture is missing.'));
      tx.onerror = () => reject(tx.error);
    });
  } finally { database.close(); }
}

/** Observes actual elapsed expiry, then reads the exact missed occurrence from the planner's store. */
export async function observeAlarmExpiry({ id, title, target, timeoutMs = 72_000 }) {
  const began = performance.now();
  const isOpen = () => [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')]
    .some(node => node.getClientRects().length && node.textContent.includes(title));
  while (isOpen() && performance.now() - began < timeoutMs) await new Promise(resolve => setTimeout(resolve, 200));
  const elapsedMs = Math.round(performance.now() - began);
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(localStorage.getItem('planaday.active-account-database') || 'dayplana-v2');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    let record, missed;
    while (performance.now() - began < timeoutMs) {
      record = await new Promise((resolve, reject) => {
        const request = database.transaction('records', 'readonly').objectStore('records').get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      missed = record?.payload?.missedOccurrencesV1?.filter(occurrence => occurrence.atMs === target);
      if (missed?.length) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return { elapsedMs, open: isOpen(), retainedSeries: record?.payload?.enabled === true, missed: missed ?? [] };
  } finally { database.close(); }
}
