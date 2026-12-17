import { KeyValueItem } from '../../shared/types';

function makeId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `kv-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function splitUrlParts(rawUrl: string): {
  originAndScheme: string;
  pathname: string;
  query: string;
  hash: string;
} {
  let rest = rawUrl;
  let hash = '';
  const hashIdx = rest.indexOf('#');
  if (hashIdx !== -1) {
    hash = rest.slice(hashIdx);
    rest = rest.slice(0, hashIdx);
  }

  let query = '';
  const qIdx = rest.indexOf('?');
  if (qIdx !== -1) {
    query = rest.slice(qIdx + 1);
    rest = rest.slice(0, qIdx);
  }

  const schemeMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//);
  let originAndScheme = '';
  let pathname = rest;

  if (schemeMatch) {
    const afterScheme = rest.slice(schemeMatch[0].length);
    const slashIdx = afterScheme.indexOf('/');
    if (slashIdx === -1) {
      originAndScheme = rest;
      pathname = '';
    } else {
      originAndScheme = schemeMatch[0] + afterScheme.slice(0, slashIdx);
      pathname = afterScheme.slice(slashIdx);
    }
  } else if (rest.startsWith('{{')) {
    const slashIdx = rest.indexOf('/');
    if (slashIdx === -1) {
      originAndScheme = rest;
      pathname = '';
    } else {
      originAndScheme = rest.slice(0, slashIdx);
      pathname = rest.slice(slashIdx);
    }
  }

  return { originAndScheme, pathname, query, hash };
}

export function extractPathParams(
  url: string,
  existing: KeyValueItem[] = [],
): KeyValueItem[] {
  const { pathname } = splitUrlParts(url);
  if (!pathname) return [];

  const existingByKey = new Map(existing.map((item) => [item.key, item]));
  const seen = new Set<string>();
  const result: KeyValueItem[] = [];

  for (const segment of pathname.split('/')) {
    const match = segment.match(/^:([a-zA-Z_][a-zA-Z0-9_-]*)$/);
    if (!match) continue;
    const key = match[1];
    if (seen.has(key)) continue;
    seen.add(key);

    const prev = existingByKey.get(key);
    result.push(
      prev
        ? { ...prev }
        : { id: makeId(), key, value: '', description: '', enabled: true },
    );
  }

  return result;
}

export function applyPathParamsToUrl(
  url: string,
  pathParams: KeyValueItem[],
): string {
  if (!pathParams.length) return url;
  const { originAndScheme, pathname, query, hash } = splitUrlParts(url);
  if (!pathname) return url;

  const valueByKey = new Map(
    pathParams
      .filter((p) => p.enabled && p.key)
      .map((p) => [p.key, p.value]),
  );

  const replacedPath = pathname
    .split('/')
    .map((segment) => {
      const match = segment.match(/^:([a-zA-Z_][a-zA-Z0-9_-]*)$/);
      if (match && valueByKey.has(match[1])) {
        return encodeURIComponent(valueByKey.get(match[1]) ?? '');
      }
      return segment;
    })
    .join('/');

  return `${originAndScheme}${replacedPath}${query ? `?${query}` : ''}${hash}`;
}

export function syncUrlToParams(
  url: string,
  existingParams: KeyValueItem[] = [],
): KeyValueItem[] {
  const { query } = splitUrlParts(url);
  const disabledExisting = existingParams.filter((p) => !p.enabled);
  const enabledPool = existingParams.filter((p) => p.enabled);

  const parsedEnabled: KeyValueItem[] = [];
  if (query.length > 0) {
    const pairs = query.split('&');
    const usedIds = new Set<string>();

    for (const pair of pairs) {
      if (!pair) continue;
      const eqIdx = pair.indexOf('=');
      const rawKey = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
      const rawVal = eqIdx === -1 ? '' : pair.slice(eqIdx + 1);
      const key = safeDecode(rawKey);
      const value = safeDecode(rawVal);

      const matchExisting = enabledPool.find(
        (p) => p.key === key && !usedIds.has(p.id),
      );
      if (matchExisting) {
        usedIds.add(matchExisting.id);
        parsedEnabled.push({ ...matchExisting, key, value, enabled: true });
      } else {
        parsedEnabled.push({
          id: makeId(),
          key,
          value,
          description: '',
          enabled: true,
        });
      }
    }
  }

  return [...parsedEnabled, ...disabledExisting];
}

export function syncParamsToUrl(url: string, params: KeyValueItem[]): string {
  const { originAndScheme, pathname, hash } = splitUrlParts(url);
  const base = `${originAndScheme}${pathname}`;
  const enabled = params.filter((p) => p.enabled && p.key.length > 0);
  if (enabled.length === 0) {
    return `${base}${hash}`;
  }

  const encoded = enabled
    .map((p) => `${encodePreservingTemplates(p.key)}=${encodePreservingTemplates(p.value)}`)
    .join('&');
  return `${base}?${encoded}${hash}`;
}

function encodePreservingTemplates(str: string): string {
  // Keep {{var}} tokens readable in the URL bar while encoding spaces and reserved chars
  return str
    .split(/(\{\{[^{}]+\}\})/g)
    .map((part) => (part.startsWith('{{') && part.endsWith('}}') ? part : encodeURIComponent(part)))
    .join('');
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}
