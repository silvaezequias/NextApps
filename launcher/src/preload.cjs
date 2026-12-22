const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nextapps', {
  call: (action, ...args) => ipcRenderer.invoke('call', action, ...args),
  onView: (fn) => ipcRenderer.on('view', (_e, view) => fn(view)),
  onProgress: (fn) => ipcRenderer.on('progress', (_e, p) => fn(p)),
});
