const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('grokSuite', {
  call: (action, data) => ipcRenderer.invoke('grok-suite', action, data),
  hit: data => ipcRenderer.send('grok-pointer-hit', data),
  onQuotaFocus: callback => ipcRenderer.on('grok-quota-focus', () => callback()),
  onCancelPress: callback => ipcRenderer.on('grok-cancel-press', () => callback()),
  onCommitClick: callback => ipcRenderer.on('grok-commit-click', () => callback()),
  onUpdate: callback => ipcRenderer.on('grok-update', (_, value) => callback(value))
});
