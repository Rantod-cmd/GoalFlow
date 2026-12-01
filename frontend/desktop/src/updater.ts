import { app } from 'electron';
import electronUpdater from 'electron-updater';

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Checks GitHub Releases for a newer version, downloads it in the background, and installs it
// when the app is closed (Windows shows a notification). Only in the installed app.
export function startAutoUpdate(log: (message: string) => void) {
  if (!app.isPackaged) return;
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', () => log('update check failed'));
  autoUpdater.on('update-downloaded', (info) => log(`update ${info.version} ready; installs on quit`));

  const check = () => {
    // Failures are reported once, by the 'error' event above.
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
  };
  check();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}
