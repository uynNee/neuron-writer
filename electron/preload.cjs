const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('neuronDesktop', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('vault:getInfo'),
  completeOnboarding: () => ipcRenderer.invoke('vault:completeOnboarding'),
  pickFolder: (title) => ipcRenderer.invoke('vault:pickFolder', title),
  confirmDelete: (message, buttons) => ipcRenderer.invoke('vault:confirmDelete', message, buttons),
  setFolderPath: (customPath) => ipcRenderer.invoke('vault:setFolderPath', customPath),
  openFolder: () => ipcRenderer.invoke('vault:openFolder'),
  loadNotes: () => ipcRenderer.invoke('vault:loadNotes'),
  saveNote: (filename, content, vaultPath) =>
    ipcRenderer.invoke('vault:saveNote', { filename, content, vaultPath }),
  deleteNote: (filename) => ipcRenderer.invoke('vault:deleteNote', filename),
  trashNote: (filename) => ipcRenderer.invoke('vault:trashNote', filename),
  pickFontFolder: (title) => ipcRenderer.invoke('fonts:pickFolder', title),
  scanFonts: (folder) => ipcRenderer.invoke('fonts:scan', folder),
  readFont: (file) => ipcRenderer.invoke('fonts:read', file),
  saveAttachment: (name, data) => ipcRenderer.invoke('vault:saveAttachment', name, data),
  readAttachment: (relPath) => ipcRenderer.invoke('vault:readAttachment', relPath),
  setTitleBarColors: (color, symbolColor) =>
    ipcRenderer.invoke('window:setTitleBarColors', { color, symbolColor }),
  setZoom: (factor) => ipcRenderer.invoke('window:setZoom', factor),
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  cancelUpdateDownload: () => ipcRenderer.invoke('update:cancel'),
  installUpdate: (locale) => ipcRenderer.invoke('update:install', locale),
  openReleasePage: (which) => ipcRenderer.invoke('update:openPage', which),
  onUpdateProgress: (listener) => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  }
});
