const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jp', {
  getBounds: () => ipcRenderer.invoke('jp:get-bounds'),
  move: (x, y) => ipcRenderer.send('jp:move', { x, y }),
  dragBy: (dx, dy) => ipcRenderer.send('jp:drag-by', { dx, dy }),
  setIgnoreMouse: (ignore) => ipcRenderer.send('jp:set-ignore', ignore),
  snap: () => ipcRenderer.invoke('jp:snap'),
  dragStart: () => ipcRenderer.send('jp:drag-start'),
  setHover: (hovering) => ipcRenderer.send('jp:hover', Boolean(hovering)),
  dismissConversation: (id) => ipcRenderer.send('jp:dismiss-conv', id),
  dismissAllConversations: () => ipcRenderer.send('jp:dismiss-all-conv'),
  openConversation: (id) => ipcRenderer.send('jp:open-conv', id),
  decidePermission: (id, decision) => ipcRenderer.send('jp:permission-decide', { id, decision }),
  onLift: (cb) => {
    const handler = (_e, lift) => cb(lift);
    ipcRenderer.on('jp:lift', handler);
    return () => ipcRenderer.removeListener('jp:lift', handler);
  },
  onSnapDone: (cb) => {
    const handler = (_e, side) => cb(side);
    ipcRenderer.on('jp:snap-done', handler);
    return () => ipcRenderer.removeListener('jp:snap-done', handler);
  },
  onOffset: (cb) => {
    const handler = (_e, off) => cb(off);
    ipcRenderer.on('jp:offset', handler);
    return () => ipcRenderer.removeListener('jp:offset', handler);
  },
  onSafeArea: (cb) => {
    const handler = (_e, area) => cb(area);
    ipcRenderer.on('jp:safe-area', handler);
    return () => ipcRenderer.removeListener('jp:safe-area', handler);
  },
  bodyRect: (rect) => ipcRenderer.send('jp:body-rect', rect),
  canvasRect: (rect) => ipcRenderer.send('jp:canvas-rect', rect),
  onPassthrough: (cb) => {
    const handler = (_e, on) => cb(on);
    ipcRenderer.on('jp:passthrough', handler);
    return () => ipcRenderer.removeListener('jp:passthrough', handler);
  },
  onCursor: (cb) => {
    const handler = (_e, pt) => cb(pt);
    ipcRenderer.on('jp:cursor', handler);
    return () => ipcRenderer.removeListener('jp:cursor', handler);
  },
  onScale: (cb) => {
    const handler = (_e, scale) => cb(scale);
    ipcRenderer.on('jp:scale', handler);
    return () => ipcRenderer.removeListener('jp:scale', handler);
  },
  onStatus: (cb) => {
    const handler = (_e, status) => cb(status);
    ipcRenderer.on('jp:status', handler);
    return () => ipcRenderer.removeListener('jp:status', handler);
  },
  onFx: (cb) => {
    const handler = (_e, fx) => cb(fx);
    ipcRenderer.on('jp:fx', handler);
    return () => ipcRenderer.removeListener('jp:fx', handler);
  },
  onPomodoroTick: (cb) => {
    const handler = (_e, tick) => cb(tick);
    ipcRenderer.on('jp:pomodoro-tick', handler);
    return () => ipcRenderer.removeListener('jp:pomodoro-tick', handler);
  }
});
