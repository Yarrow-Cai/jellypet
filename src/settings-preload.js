const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jpSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  apply: (patch) => ipcRenderer.invoke('settings:apply', patch),
  testState: (state) => ipcRenderer.invoke('settings:test-state', state),
  testMulti: () => ipcRenderer.invoke('settings:test-multi'),
  testDizzy: () => ipcRenderer.invoke('settings:test-dizzy'),
  testExpr: (expr) => ipcRenderer.invoke('settings:test-expr', expr),
  testAction: (name) => ipcRenderer.invoke('settings:test-action', name),
  previewPalette: (agents) => ipcRenderer.invoke('settings:preview-palette', { agents }),
  pomodoroStart: (minutes, mode) => ipcRenderer.invoke('settings:pomodoro-start', { minutes, mode }),
  pomodoroStop: () => ipcRenderer.invoke('settings:pomodoro-stop'),
  testRemind: () => ipcRenderer.invoke('settings:test-remind'),
  hooksList: () => ipcRenderer.invoke('settings:hooks-list'),
  hooksToggle: (agentId, enable) => ipcRenderer.invoke('settings:hooks-toggle', { agentId, enable }),
  hooksRepair: (agentId) => ipcRenderer.invoke('settings:hooks-repair', { agentId }),
  hooksRestore: (agentId) => ipcRenderer.invoke('settings:hooks-restore', { agentId }),
  assetsDoctor: () => ipcRenderer.invoke('settings:assets-doctor'),
  assetsDiscover: () => ipcRenderer.invoke('settings:assets-discover'),
  assetsImportDir: (sourceDir) => ipcRenderer.invoke('settings:assets-import-dir', { sourceDir }),
  assetsPickDir: () => ipcRenderer.invoke('settings:assets-pick-dir'),
  assetsRepairHtml: () => ipcRenderer.invoke('settings:assets-repair-html'),
  copyText: (text) => ipcRenderer.invoke('settings:copy-text', text),
  revealPath: (p) => ipcRenderer.invoke('settings:reveal-path', p),
  reset: () => ipcRenderer.invoke('settings:reset'),
  hide: () => ipcRenderer.invoke('settings:hide'),
  quit: () => ipcRenderer.invoke('settings:quit')
});
