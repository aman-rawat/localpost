import * as crypto from 'crypto';
import { CookieRecord, ParsedResponseCookie } from '../../shared/types';

export function parseSetCookieHeader(
  rawHeader: string,
  requestUrl: string,
): { parsed: ParsedResponseCookie; record: CookieRecord; expired: boolean } | undefined {
  const parts = rawHeader.split(';').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return undefined;

  const firstEq = parts[0].indexOf('=');
  if (firstEq <= 0) return undefined;

  const name = parts[0].slice(0, firstEq).trim();
  const value = parts[0].slice(firstEq + 1).trim();
  if (!name) return undefined;

  const url = new URL(requestUrl);
  let domain = url.hostname.toLowerCase();
  let hostOnly = true;
  let cookiePath = defaultCookiePath(url.pathname);
  let expires: string | undefined;
  let expired = false;
  let httpOnly = false;
  let secure = false;
  let sameSite: 'Strict' | 'Lax' | 'None' | undefined;

  for (const attr of parts.slice(1)) {
    const eq = attr.indexOf('=');
    const attrName = (eq === -1 ? attr : attr.slice(0, eq)).trim().toLowerCase();
    const attrVal = eq === -1 ? '' : attr.slice(eq + 1).trim();

    if (attrName === 'domain' && attrVal) {
      const normalized = attrVal.replace(/^\./, '').toLowerCase();
      if (domainMatches(url.hostname.toLowerCase(), normalized, false)) {
        domain = normalized;
        hostOnly = false;
      } else {
        // Reject Set-Cookie for an unrelated domain per RFC 6265
        return undefined;
      }
    } else if (attrName === 'path' && attrVal.startsWith('/')) {
      cookiePath = attrVal;
    } else if (attrName === 'max-age') {
      const seconds = Number.parseInt(attrVal, 10);
      if (!Number.isNaN(seconds)) {
        if (seconds <= 0) {
          expired = true;
          expires = new Date(0).toISOString();
        } else {
          expires = new Date(Date.now() + seconds * 1000).toISOString();
        }
      }
    } else if (attrName === 'expires' && attrVal && !expired && !expires) {
      const parsedDate = Date.parse(attrVal);
      if (!Number.isNaN(parsedDate)) {
        expires = new Date(parsedDate).toISOString();
        if (parsedDate <= Date.now()) {
          expired = true;
        }
      }
    } else if (attrName === 'httponly') {
      httpOnly = true;
    } else if (attrName === 'secure') {
      secure = true;
    } else if (attrName === 'samesite') {
      const lower = attrVal.toLowerCase();
      if (lower === 'strict') sameSite = 'Strict';
      else if (lower === 'lax') sameSite = 'Lax';
      else if (lower === 'none') sameSite = 'None';
    }
  }

  return {
    expired,
    parsed: {
      name,
      value,
      domain,
      path: cookiePath,
      expires,
      httpOnly,
      secure,
      sameSite,
    },
    record: {
      id: crypto.randomUUID(),
      name,
      value,
      domain,
      path: cookiePath,
      expires,
      httpOnly,
      secure,
      sameSite,
      hostOnly,
    },
  };
}

export class CookieJar {
  private cookies: CookieRecord[];

  constructor(initial: CookieRecord[] = []) {
    this.cookies = initial.map((c) => ({ ...c }));
  }

  toArray(): CookieRecord[] {
    this.pruneExpired();
    return this.cookies.map((c) => ({ ...c }));
  }

  mergeSetCookies(setCookieHeaders: string[], requestUrl: string): ParsedResponseCookie[] {
    const parsedList: ParsedResponseCookie[] = [];
    for (const raw of setCookieHeaders) {
      const res = parseSetCookieHeader(raw, requestUrl);
      if (!res) continue;
      parsedList.push(res.parsed);

      const idx = this.cookies.findIndex(
        (c) =>
          c.name === res.record.name &&
          c.domain.toLowerCase() === res.record.domain.toLowerCase() &&
          c.path === res.record.path,
      );

      if (res.expired) {
        if (idx !== -1) this.cookies.splice(idx, 1);
      } else if (idx !== -1) {
        this.cookies[idx] = { ...res.record, id: this.cookies[idx].id };
      } else {
        this.cookies.push(res.record);
      }
    }
    this.pruneExpired();
    return parsedList;
  }

  getCookieHeader(requestUrl: string): string {
    this.pruneExpired();
    const url = new URL(requestUrl);
    const host = url.hostname.toLowerCase();
    const isHttps = url.protocol === 'https:';
    const reqPath = url.pathname || '/';

    const matching = this.cookies.filter((c) => {
      if (c.secure && !isHttps) return false;
      if (!domainMatches(host, c.domain.toLowerCase(), Boolean(c.hostOnly))) return false;
      if (!pathMatches(reqPath, c.path || '/')) return false;
      return true;
    });

    // More specific paths first per RFC 6265
    matching.sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0));
    return matching.map((c) => `${c.name}=${c.value}`).join('; ');
  }

  private pruneExpired(): void {
    const now = Date.now();
    this.cookies = this.cookies.filter((c) => {
      if (!c.expires) return true;
      const t = Date.parse(c.expires);
      return Number.isNaN(t) || t > now;
    });
  }
}

function defaultCookiePath(pathname: string): string {
  if (!pathname || !pathname.startsWith('/')) return '/';
  const lastSlash = pathname.lastIndexOf('/');
  if (lastSlash <= 0) return '/';
  return pathname.slice(0, lastSlash);
}

function domainMatches(host: string, cookieDomain: string, hostOnly: boolean): boolean {
  if (host === cookieDomain) return true;
  if (hostOnly) return false;
  return host.endsWith(`.${cookieDomain}`);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  if (cookiePath.endsWith('/')) return true;
  return requestPath.charAt(cookiePath.length) === '/';
}
