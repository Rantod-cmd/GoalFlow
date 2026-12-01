// The bridge the desktop app (Electron preload) adds to the page. Undefined in a normal browser.

export type WorkerState = 'signed_out' | 'starting' | 'running' | 'no_local_ai' | 'error';

type DesktopBridge = {
  apiUrl: string;
  storage: {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
    removeItem: (key: string) => Promise<void>;
  };
  setAccessToken: (token: string | null) => void;
  getWorkerState: () => Promise<WorkerState>;
  onWorkerState: (listener: (state: WorkerState) => void) => () => void;
};

export const desktop = (window as unknown as { goalflowDesktop?: DesktopBridge }).goalflowDesktop;
