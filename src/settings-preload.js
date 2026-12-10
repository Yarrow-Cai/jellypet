const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jpSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  apply: (patch) => ipcRenderer.invoke('settings:apply', patch),
  testState: (state) => ipcRenderer.invoke('settings:test-state', state),
  testMulti: () => ipcRenderer.invoke('settings:test-multi'),
  testDizzy: () => ipcRenderer.invoke('settings:test-dizzy'),
  testExpr: (expr) => ipcRenderer.invoke('settings:test-expr', expr),
  pomodoroStart: (minutes, mode) => ipcRenderer.invoke('settings:pomodoro-start', { minutes, mode }),
  pomodoroStop: () => ipcRenderer.invoke('settings:pomodoro-stop'),
  testRemind: () => ipcRenderer.invoke('settings:test-remind'),
  hooksList: () => ipcRenderer.invoke('settings:hooks-list'),
  hooksToggle: (agentId, enable) => ipcRenderer.invoke('settings:hooks-toggle', { agentId, enable }),
  copyText: (text) => ipcRenderer.invoke('settings:copy-text', text),
  revealPath: (p) => ipcRenderer.invoke('settings:reveal-path', p),
  reset: () => ipcRenderer.invoke('settings:reset'),
  hide: () => ipcRenderer.invoke('settings:hide'),
  quit: () => ipcRenderer.invoke('settings:quit')
});
