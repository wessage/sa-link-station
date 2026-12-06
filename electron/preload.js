// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION for Windows: what the app's pages may ask of the Windows app (updates only)
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('salinkDesktop', {
  update: {
    state: () => ipcRenderer.invoke('salink:update:state'),
    check: () => ipcRenderer.invoke('salink:update:check'),
    install: () => ipcRenderer.invoke('salink:update:install'),
    on: (cb) => { const f = (_e, s) => cb(s); ipcRenderer.on('salink:update', f); return () => ipcRenderer.removeListener('salink:update', f); },
  },
});
