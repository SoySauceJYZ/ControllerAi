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

// Personal fuel records are written only through the main-process SQLite store.
contextBridge.exposeInMainWorld('orbitFuel', Object.freeze({
  list: () => ipcRenderer.invoke('orbit-fuel:list'),
  saveVehicle: vehicle => ipcRenderer.invoke('orbit-fuel:save-vehicle', vehicle),
  deleteVehicle: id => ipcRenderer.invoke('orbit-fuel:delete-vehicle', id),
  saveRecord: record => ipcRenderer.invoke('orbit-fuel:save-record', record),
  deleteRecord: id => ipcRenderer.invoke('orbit-fuel:delete-record', id),
  clear: () => ipcRenderer.invoke('orbit-fuel:clear'),
  agentChat: payload => ipcRenderer.invoke('orbit-fuel:agent-chat', payload),
  agentModels: payload => ipcRenderer.invoke('orbit-fuel:agent-models', payload),
  agentRun: payload => ipcRenderer.invoke('orbit-fuel:agent-run', payload),
  onAgentProgress: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, step) => callback(step);
    ipcRenderer.on('orbit-fuel:agent-progress', listener);
    return () => ipcRenderer.removeListener('orbit-fuel:agent-progress', listener);
  },
}));
