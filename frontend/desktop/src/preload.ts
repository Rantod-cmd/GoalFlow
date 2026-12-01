import { contextBridge, ipcRenderer } from 'electron';

// Set at build time (scripts/build.mjs).
declare const __API_URL__: string;

// The only bridge between the page and the desktop app. The page gets these few functions and
// nothing else from Node.js or Electron.
contextBridge.exposeInMainWorld('goalflowDesktop', {
  apiUrl: __API_URL__,
  storage: {
    getItem: (key: string): Promise<string | null> => ipcRenderer.invoke('session:get', key),
    setItem: (key: string, value: string): Promise<void> => ipcRenderer.invoke('session:set', key, value),
    removeItem: (key: string): Promise<void> => ipcRenderer.invoke('session:remove', key),
  },
  setAccessToken: (token: string | null): void => ipcRenderer.send('worker:token', token),
  getWorkerState: (): Promise<string> => ipcRenderer.invoke('worker:state'),
  onWorkerState: (listener: (state: string) => void): (() => void) => {
    const handler = (_event: unknown, state: string) => listener(state);
    ipcRenderer.on('worker:state', handler);
    return () => ipcRenderer.removeListener('worker:state', handler);
  },
});
