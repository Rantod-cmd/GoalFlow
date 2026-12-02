import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;

export class CalendarFetchError extends Error {
  constructor(
    readonly code: 'invalid_address' | 'blocked_address' | 'unreachable' | 'too_large' | 'not_calendar',
  ) {
    super(code);
  }
}

// Private, loopback and link-local addresses. The API fetches addresses that users type in, so it
// must not be usable to reach machines inside the hosting network (SSRF).
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

// webcal:// is the same as https:// (calendar apps use it for subscription links).
export function normalizeCalendarUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/^webcal:\/\//i, 'https://'));
  } catch {
    throw new CalendarFetchError('invalid_address');
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new CalendarFetchError('invalid_address');
  return url;
}

async function checkHost(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0) throw new CalendarFetchError('unreachable');
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new CalendarFetchError('blocked_address');
}

// Downloads an iCal file: https only, public addresses only (also after redirects), at most 5 MB.
export async function fetchIcs(rawUrl: string): Promise<string> {
  let url = normalizeCalendarUrl(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await checkHost(url);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'text/calendar, */*;q=0.5', 'user-agent': 'GoalFlow calendar reader' },
      });
    } catch {
      throw new CalendarFetchError('unreachable');
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new CalendarFetchError('unreachable');
      url = normalizeCalendarUrl(new URL(next, url).toString());
      continue;
    }
    if (!res.ok || !res.body) throw new CalendarFetchError('unreachable');

    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_BYTES) throw new CalendarFetchError('too_large');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new CalendarFetchError('too_large');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text.includes('BEGIN:VCALENDAR')) throw new CalendarFetchError('not_calendar');
    return text;
  }
  throw new CalendarFetchError('unreachable');
}
