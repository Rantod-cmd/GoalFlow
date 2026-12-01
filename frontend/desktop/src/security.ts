// Security rules for the desktop window (ADR 0001). Plain functions with no Electron imports, so
// they can be tested on their own.

export const APP_ORIGIN = 'app://goalflow';

// Settings for every window: page code gets no Node.js access and runs in Chromium's sandbox.
export function hardenedWebPreferences(preloadPath: string) {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false,
  };
}

// The window may only show the app itself: the built app, or the dev server during development.
export function isAllowedNavigation(url: string, devServerUrl: string | null): boolean {
  if (url.startsWith(`${APP_ORIGIN}/`) || url === APP_ORIGIN) return true;
  if (devServerUrl && (url === devServerUrl || url.startsWith(`${devServerUrl}/`))) return true;
  return false;
}

// Links to other sites open in the normal browser, and only plain web links.
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// Content Security Policy for the built app: no remote scripts, and network calls only to the
// GoalFlow API and Supabase Auth.
export function contentSecurityPolicy(apiOrigin: string, supabaseOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin} ${supabaseOrigin}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join('; ');
}

// Only these browser permissions may be granted to the app (timer alerts need notifications).
export function isAllowedPermission(permission: string): boolean {
  return permission === 'notifications';
}

// The file inside the built web app for a request to app://goalflow/... . Unknown routes get
// index.html so in-app links work after a reload. Returns null for paths that try to leave the folder.
export function resolveAppFile(url: string, files: Set<string>): string | null {
  const path = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  if (path.split('/').some((part) => part === '..')) return null;
  if (path && files.has(path)) return path;
  return 'index.html';
}
