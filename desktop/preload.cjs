// The only things the game may ask of the computer (src/rts/ui/desktop.ts uses them).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kurtynaDesktop', {
  quit: () => ipcRenderer.send('quit'),
  toggleFullscreen: () => ipcRenderer.send('toggle-fullscreen'),
});
