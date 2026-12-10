// Imported only by the design audit's disposable fixture generator. IndexedDB breaks index-key ties
// by record ID, so random sample IDs also randomize the order of the dense copies made from them.
// Generate the IDs at creation time so links between sample records use the same stable IDs.
let sequence = 0;
Object.defineProperty(globalThis.crypto, 'randomUUID', {
  value: () => `10000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
});
