const { contextBridge, ipcRenderer } = require('electron');

// Explorer can only reveal a location from the main process's monitor snapshot.
contextBridge.exposeInMainWorld('orbitMonitor', Object.freeze({
  getSnapshot: () => ipcRenderer.invoke('orbit-monitor:snapshot'),
  refresh: () => ipcRenderer.invoke('orbit-monitor:refresh'),
  getConversation: id => ipcRenderer.invoke('orbit-monitor:conversation', id),
  readTranscript: (id, cursor) => ipcRenderer.invoke('orbit-monitor:transcript', id, cursor),
  openWebLink: url => ipcRenderer.invoke('orbit-monitor:open-web-link', url),
  openConversation: (id, targetId) => ipcRenderer.invoke('orbit-monitor:open-conversation', id, targetId),
  openLocation: (value, kind) => ipcRenderer.invoke('orbit-monitor:open-location', value, kind),
  subscribe: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('orbit-monitor:update', listener);
    return () => ipcRenderer.removeListener('orbit-monitor:update', listener);
  },
}));
