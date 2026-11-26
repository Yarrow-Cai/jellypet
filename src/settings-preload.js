const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jpSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  apply: (patch) => ipcRenderer.invoke('settings:apply', patch),
  testState: (state) => ipcRenderer.invoke('settings:test-state', state),
  reset: () => ipcRenderer.invoke('settings:reset'),
  hide: () => ipcRenderer.invoke('settings:hide'),
  quit: () => ipcRenderer.invoke('settings:quit')
});
