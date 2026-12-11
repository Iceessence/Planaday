const { contextBridge, ipcRenderer } = require('electron');
const versionArgument = process.argv.findLast(arg => arg.startsWith('--planaday-app-version='));

// Exposes a strict, sandboxed desktop bridge so Planaday detects native Desktop mode,
// opens additional windows, triggers native printing, receives OS-associated PDF/.dmtheme files,
// and manages filesystem-backed offline music downloads outside Planaday's IndexedDB.
contextBridge.exposeInMainWorld('dayplanaDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: versionArgument?.slice('--planaday-app-version='.length) ?? null,
  getStorageIdentity: () => ipcRenderer.invoke('planaday:get-storage-identity'),
  vault: {
    status: () => ipcRenderer.invoke('planaday:vault-status'),
    read: (input) => ipcRenderer.invoke('planaday:vault-read', input),
    write: (input) => ipcRenderer.invoke('planaday:vault-write', input),
    remove: (input) => ipcRenderer.invoke('planaday:vault-remove', input),
  },
  openNewWindow: () => ipcRenderer.invoke('planaday:new-window'),
  printCurrentWindow: () => ipcRenderer.invoke('planaday:print'),
  onOpenFile: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('planaday:open-file', listener);
    return () => ipcRenderer.removeListener('planaday:open-file', listener);
  },
  // Prompt 2.4.1A4 (D-A3-002): how Windows reports the connection (Wi-Fi, Ethernet, mobile broadband, cost).
  network: {
    info: (input) => ipcRenderer.invoke('planaday:network-info', { fresh: Boolean(input && input.fresh === true) }),
  },
  updates: {
    info: () => ipcRenderer.invoke('planaday:update-info'),
    environment: () => ipcRenderer.invoke('planaday:update-environment'),
    download: (input) => ipcRenderer.invoke('planaday:update-download', input),
    cancel: () => ipcRenderer.invoke('planaday:update-cancel'),
    staged: () => ipcRenderer.invoke('planaday:update-staged'),
    discard: () => ipcRenderer.invoke('planaday:update-discard'),
    install: () => ipcRenderer.invoke('planaday:update-install'),
    installAutomatically: async (check) => {
      const channel = 'planaday:update-commit-check';
      const checkCommit = async (_event, id) => {
        let hold = 'Planaday could not verify restart safety.';
        try { hold = await check(); } catch { /* fail closed if the renderer cannot inspect its state */ }
        ipcRenderer.send('planaday:update-commit-response', id, hold);
      };
      ipcRenderer.on(channel, checkCommit);
      try { return await ipcRenderer.invoke('planaday:update-install-auto'); }
      finally { ipcRenderer.removeListener(channel, checkCommit); }
    },
    openReleasePage: (url) => ipcRenderer.invoke('planaday:update-open-release', url),
    takeLastResult: () => ipcRenderer.invoke('planaday:update-last-result'),
    confirmStartup: () => ipcRenderer.invoke('planaday:update-confirm-startup'),
    onProgress: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('planaday:update-progress', listener);
      return () => ipcRenderer.removeListener('planaday:update-progress', listener);
    },
  },
  music: {
    downloadTrack: (opts) => ipcRenderer.invoke('planaday:music-download', opts),
    cancelDownload: (opts) => ipcRenderer.invoke('planaday:music-cancel', opts),
    removeDownload: (opts) => ipcRenderer.invoke('planaday:music-remove', opts),
    clearProfileDownloads: (opts) => ipcRenderer.invoke('planaday:music-clear', opts),
    listDownloads: (opts) => ipcRenderer.invoke('planaday:music-list', opts),
    saveArtwork: (opts) => ipcRenderer.invoke('planaday:artwork-save', opts),
    verifyArtwork: (opts) => ipcRenderer.invoke('planaday:artwork-verify', opts),
    deleteArtwork: (opts) => ipcRenderer.invoke('planaday:artwork-delete', opts),
    listArtwork: () => ipcRenderer.invoke('planaday:artwork-list'),
    extractEmbeddedArtwork: (opts) => ipcRenderer.invoke('planaday:artwork-extract-embedded', opts),
    onProgress: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('planaday:music-download-progress', listener);
      return () => ipcRenderer.removeListener('planaday:music-download-progress', listener);
    },
  },
});
