import { describe, expect, it } from 'vitest';
import {
  contentSecurityPolicy,
  hardenedWebPreferences,
  isAllowedNavigation,
  isAllowedPermission,
  isSafeExternalUrl,
  resolveAppFile,
} from '../src/security.ts';

describe('desktop security settings (ADR 0001)', () => {
  it('keeps Node.js out of the page and the sandbox on', () => {
    expect(hardenedWebPreferences('/app/preload.cjs')).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    });
  });

  it('allows navigation only within the app or the dev server', () => {
    expect(isAllowedNavigation('app://goalflow/goals', null)).toBe(true);
    expect(isAllowedNavigation('http://127.0.0.1:5173/settings', 'http://127.0.0.1:5173')).toBe(true);
    expect(isAllowedNavigation('http://127.0.0.1:5173/settings', null)).toBe(false);
    expect(isAllowedNavigation('https://evil.example/', 'http://127.0.0.1:5173')).toBe(false);
    expect(isAllowedNavigation('http://127.0.0.1:51730/', 'http://127.0.0.1:5173')).toBe(false);
    expect(isAllowedNavigation('app://goalflow.evil/', null)).toBe(false);
  });

  it('opens only https links outside the app', () => {
    expect(isSafeExternalUrl('https://supabase.com/docs')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(false);
    expect(isSafeExternalUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
  });

  it('allows no remote scripts and limits network calls', () => {
    const csp = contentSecurityPolicy('https://api.goalflow.app', 'https://abc.supabase.co');
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("connect-src 'self' https://api.goalflow.app https://abc.supabase.co");
    expect(csp).toContain("object-src 'none'");
  });

  it('grants only the notification permission', () => {
    expect(isAllowedPermission('notifications')).toBe(true);
    expect(isAllowedPermission('media')).toBe(false);
    expect(isAllowedPermission('geolocation')).toBe(false);
  });

  it('serves app files and never leaves the app folder', () => {
    const files = new Set(['index.html', 'assets/index.js']);
    expect(resolveAppFile('app://goalflow/assets/index.js', files)).toBe('assets/index.js');
    expect(resolveAppFile('app://goalflow/goals/123', files)).toBe('index.html');
    expect(resolveAppFile('app://goalflow/', files)).toBe('index.html');
    // The URL parser already folds .. segments, so these stay inside the app folder.
    expect(resolveAppFile('app://goalflow/%2E%2E/%2E%2E/secret.txt', files)).toBe('index.html');
    expect(resolveAppFile('app://goalflow/assets/../../secret.txt', files)).toBe('index.html');
  });
});
