import { contextBridge, ipcRenderer } from 'electron';

// The only bridge between the screen and the rest of the app.
contextBridge.exposeInMainWorld('pos', {
  call: (method: string, args: unknown) => ipcRenderer.invoke('api', method, args),
  // Switches the till between Hosam Fashion and Assaf Sport (each with its own data).
  switchStore: (to: string) => ipcRenderer.invoke('store', to),
});
