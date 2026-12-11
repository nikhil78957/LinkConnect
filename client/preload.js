const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desklink', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (partial) => ipcRenderer.invoke('save-config', partial),
  hashPassword: (password) => ipcRenderer.invoke('hash-password', password),
  getSources: () => ipcRenderer.invoke('get-sources'),
  setActiveDisplay: (bounds) => ipcRenderer.send('set-active-display', bounds),
  injectInput: (evt) => ipcRenderer.send('inject-input', evt),
  readClipboard: () => ipcRenderer.invoke('clipboard-read'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard-write', text),
  notifyIncoming: () => ipcRenderer.invoke('notify-incoming'),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  readFileChunk: (args) => ipcRenderer.invoke('read-file-chunk', args),
  saveReceivedFile: (args) => ipcRenderer.invoke('save-received-file', args),
  showInFolder: (filePath) => ipcRenderer.invoke('show-in-folder', filePath),
});
