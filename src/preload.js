const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('get-info');

contextBridge.exposeInMainWorld('app', {
  version: info.version,
  userAgent: info.userAgent,
  panePreload: info.panePreload,
  flash: () => ipcRenderer.send('flash-frame'),
  openKofi: () => ipcRenderer.send('open-kofi'),
  openInChrome: (id) => ipcRenderer.invoke('open-in-chrome', id),
  setAssisting: (on) => ipcRenderer.send('assist-state', Boolean(on)),
  dropPartition: (p) => ipcRenderer.send('drop-partition', p),
  getSettings: () => ipcRenderer.sendSync('get-settings'),
  saveSettings: (partial) => ipcRenderer.send('save-settings', partial),
  onSettings: (cb) => ipcRenderer.on('settings', (_e, s) => cb(s)),
  onHotkey: (cb) => ipcRenderer.on('hotkey', (_e, key) => cb(key)),
});
