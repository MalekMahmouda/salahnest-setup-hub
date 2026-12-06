'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hub', Object.freeze({
  getState: () => ipcRenderer.invoke('hub:get-state'),
  refresh: () => ipcRenderer.invoke('hub:refresh'),
  saveSettings: settings => ipcRenderer.invoke('hub:save-settings', settings),
  browseFolder: () => ipcRenderer.invoke('hub:browse-folder'),
  checkUpdates: () => ipcRenderer.invoke('hub:check-updates'),
  openRelease: (kind, url) => ipcRenderer.invoke('hub:open-release', kind, url),
  openFolder: kind => ipcRenderer.invoke('hub:open-folder', kind),
  openApp: kind => ipcRenderer.invoke('hub:open-app', kind),
  installLatest: kind => ipcRenderer.invoke('hub:install-latest', kind),
  getReleases: force => ipcRenderer.invoke('hub:get-releases', Boolean(force)),
  openRetainedInstaller: () => ipcRenderer.invoke('hub:open-retained-installer'),
  openRetainedInstallerFolder: () => ipcRenderer.invoke('hub:open-retained-installer-folder'),
  quit: () => ipcRenderer.invoke('hub:quit'),
  onProgress: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('hub:progress', listener);
    return () => ipcRenderer.removeListener('hub:progress', listener);
  },
  onReleases: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, infos) => callback(infos);
    ipcRenderer.on('hub:releases', listener);
    return () => ipcRenderer.removeListener('hub:releases', listener);
  },
  onStateUpdated: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('hub:state-updated', listener);
    return () => ipcRenderer.removeListener('hub:state-updated', listener);
  }
}));
