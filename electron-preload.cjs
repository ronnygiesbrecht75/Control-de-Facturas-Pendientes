const { contextBridge, ipcRenderer } = require('electron');

// Secure bridge for the hybrid 3-path auto-updater
contextBridge.exposeInMainWorld('electronUpdater', {
  isElectron: true,
  getVersion: () => ipcRenderer.invoke('updater:get-version'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: (autoInstall = true) => ipcRenderer.invoke('updater:download', autoInstall),
  cancelDownload: () => ipcRenderer.invoke('updater:cancel'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  openReleases: (url) => ipcRenderer.invoke('updater:open-releases', url),
  onStatus: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('updater:status', handler);
    return () => ipcRenderer.removeListener('updater:status', handler);
  },
});

// Preserved 4-Layer Local Backup & Excel Auto-Export IPC bridge
contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  backupGetDefaultPath: () => ipcRenderer.invoke('backup-get-default-path'),
  backupChooseDirectory: (currentPath) => ipcRenderer.invoke('backup-choose-directory', currentPath),
  backupWriteMain: (jsonContent) => ipcRenderer.invoke('backup-write-main', jsonContent),
  backupWriteDaily: (payload) => ipcRenderer.invoke('backup-write-daily', payload),
  backupSaveManual: (payload) => ipcRenderer.invoke('backup-save-manual', payload),
});
