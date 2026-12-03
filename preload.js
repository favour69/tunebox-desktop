// The only door between the page and the computer. The page can ask for the folder list, add or remove a folder,
// and scan; it cannot read arbitrary files.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tuneboxDesktop', {
  folders: () => ipcRenderer.invoke('folders'),
  addFolder: () => ipcRenderer.invoke('addFolder'),
  removeFolder: p => ipcRenderer.invoke('removeFolder', p),
  scan: () => ipcRenderer.invoke('scan')
});
