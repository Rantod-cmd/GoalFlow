import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  APP_ORIGIN,
  contentSecurityPolicy,
  hardenedWebPreferences,
  isAllowedNavigation,
  isAllowedPermission,
  isSafeExternalUrl,
  resolveAppFile,
} from './security.ts';
import { ensureLocalServer, stopLocalServer } from './local-server.ts';
import { createSessionStore } from './session-store.ts';
import { startAutoUpdate } from './updater.ts';
import { createWorkerHost, type WorkerState } from './worker-host.ts';

// Set at build time (scripts/build.mjs).
declare const __API_URL__: string;
declare const __SUPABASE_URL__: string;
declare const __OLLAMA_MODEL__: string;
declare const __LOCAL_SERVER__: boolean;
declare const __LOCAL_DATABASE_URL__: string;
declare const __LOCAL_MIGRATION_DATABASE_URL__: string;

// During development the window shows the Vite dev server instead of the built app.
// Development only: the installed app never loads another page, whatever the environment says.
const devServerUrl = app.isPackaged ? null : (process.env.GOALFLOW_DEV_SERVER ?? null);

// Keep the app's data in %APPDATA%\GoalFlow (not the npm package name), set before anything uses it.
app.setPath('userData', join(app.getPath('appData'), 'GoalFlow'));

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow: BrowserWindow | null = null;
let workerState: WorkerState = 'signed_out';

function webFolder(): string {
  return app.isPackaged ? join(process.resourcesPath, 'web') : join(__dirname, '..', '..', 'web', 'dist');
}

function listFiles(folder: string): Set<string> {
  const files = new Set<string>();
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files.add(relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return files;
}

// Serves the built web app at app://goalflow/ with a strict Content Security Policy.
function serveBuiltApp() {
  const folder = webFolder();
  const files = listFiles(folder);
  const csp = contentSecurityPolicy(new URL(__API_URL__).origin, new URL(__SUPABASE_URL__).origin);
  protocol.handle('app', async (request) => {
    const file = resolveAppFile(request.url, files);
    if (!file) return new Response('Not found', { status: 404 });
    const response = await net.fetch(pathToFileURL(join(folder, file)).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', csp);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  });
}

// IPC is accepted only from the app's own page, never from another origin.
function fromApp(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? '';
  return isAllowedNavigation(url, devServerUrl);
}

function setWorkerState(state: WorkerState) {
  workerState = state;
  mainWindow?.webContents.send('worker:state', state);
}

function registerIpc() {
  const sessionStore = createSessionStore(app.getPath('userData'));
  const worker = createWorkerHost({
    apiUrl: __API_URL__,
    model: __OLLAMA_MODEL__,
    dataFolder: app.getPath('userData'),
    onState: setWorkerState,
  });
  app.on('before-quit', () => worker.shutdown());

  ipcMain.handle('session:get', (event, key: unknown) =>
    fromApp(event) && typeof key === 'string' ? sessionStore.getItem(key) : null,
  );
  ipcMain.handle('session:set', (event, key: unknown, value: unknown) => {
    if (fromApp(event) && typeof key === 'string' && typeof value === 'string')
      sessionStore.setItem(key, value);
  });
  ipcMain.handle('session:remove', (event, key: unknown) => {
    if (fromApp(event) && typeof key === 'string') sessionStore.removeItem(key);
  });
  ipcMain.on('worker:token', (event, token: unknown) => {
    if (fromApp(event)) worker.setAccessToken(typeof token === 'string' && token ? token : null);
  });
  ipcMain.handle('worker:state', (event) => (fromApp(event) ? workerState : 'signed_out'));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#ffffff',
    title: 'GoalFlow',
    // The installed .exe carries its own icon; during development the window uses the generated one.
    ...(app.isPackaged ? {} : { icon: join(__dirname, '..', 'build', 'icon.png') }),
    show: false,
    webPreferences: hardenedWebPreferences(join(__dirname, 'preload.cjs')),
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Links to other sites open in the browser; the app never opens extra windows.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, devServerUrl)) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  void mainWindow.loadURL(devServerUrl ?? `${APP_ORIGIN}/`);
}

const LOCAL_SERVER_PROBLEMS = {
  docker:
    'GoalFlow could not start its database. Start Docker Desktop, wait until it is running, then open GoalFlow again.',
  database: 'GoalFlow could not prepare its database. Restart Docker Desktop, then open GoalFlow again.',
  api: 'GoalFlow could not start its local server. Close any other program using port 3000, then open GoalFlow again.',
};

// Local mode: starts the database and the API on this PC before the window opens.
async function startLocalServerIfNeeded() {
  if (!__LOCAL_SERVER__ || !app.isPackaged) return;
  const result = await ensureLocalServer({
    resourcesDir: join(process.resourcesPath, 'api'),
    apiUrl: __API_URL__,
    supabaseUrl: __SUPABASE_URL__,
    databaseUrl: __LOCAL_DATABASE_URL__,
    migrationDatabaseUrl: __LOCAL_MIGRATION_DATABASE_URL__,
    log: (message) => console.log(`[local server] ${message}`),
  });
  if (!result.ok) dialog.showErrorBox('GoalFlow', LOCAL_SERVER_PROBLEMS[result.reason]);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });

  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(isAllowedPermission(permission)),
    );
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => isAllowedPermission(permission));
    if (!devServerUrl) serveBuiltApp();
    registerIpc();
    await startLocalServerIfNeeded();
    createWindow();
    // Only short status lines are logged; no user data.
    startAutoUpdate((message) => console.log(`[updater] ${message}`));
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => stopLocalServer());
}
