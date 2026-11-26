const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jp', {
  getBounds: () => ipcRenderer.invoke('jp:get-bounds'),
  move: (x, y) => ipcRenderer.send('jp:move', { x, y }),
  dragBy: (dx, dy) => ipcRenderer.send('jp:drag-by', { dx, dy }),
  setIgnoreMouse: (ignore) => ipcRenderer.send('jp:set-ignore', ignore),
  snap: () => ipcRenderer.invoke('jp:snap'),
  dragStart: () => ipcRenderer.send('jp:drag-start'),
  onOffset: (cb) => {
    const handler = (_e, off) => cb(off);
    ipcRenderer.on('jp:offset', handler);
    return () => ipcRenderer.removeListener('jp:offset', handler);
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
  }
});
