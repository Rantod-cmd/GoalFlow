import { safeStorage } from 'electron';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// Keeps the sign-in session (Supabase stores it as key/value text) encrypted on disk with
// Windows DPAPI through Electron's safeStorage, instead of in the page's localStorage (ADR 0001).
export function createSessionStore(folder: string) {
  const file = join(folder, 'session.bin');

  function readAll(): Record<string, string> {
    if (!existsSync(file) || !safeStorage.isEncryptionAvailable()) return {};
    try {
      return JSON.parse(safeStorage.decryptString(readFileSync(file)));
    } catch {
      // A damaged or foreign file is treated as signed out.
      return {};
    }
  }

  function writeAll(values: Record<string, string>) {
    if (!safeStorage.isEncryptionAvailable()) return;
    if (Object.keys(values).length === 0) {
      rmSync(file, { force: true });
      return;
    }
    writeFileSync(file, safeStorage.encryptString(JSON.stringify(values)));
  }

  return {
    getItem(key: string): string | null {
      return readAll()[key] ?? null;
    },
    setItem(key: string, value: string) {
      writeAll({ ...readAll(), [key]: value });
    },
    removeItem(key: string) {
      const values = readAll();
      delete values[key];
      writeAll(values);
    },
  };
}
