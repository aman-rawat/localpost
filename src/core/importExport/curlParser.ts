import {
  ApiRequest,
  FormDataItem,
  HTTP_METHODS,
  HttpMethod,
  KeyValueItem,
  RawBodyLanguage,
  createDefaultRequest,
} from '../../shared/types';
import { extractPathParams, syncParamsToUrl, syncUrlToParams } from '../http/urlParams';

function makeId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isCurlCommand(text: string): boolean {
  const trimmed = text.trim();
  return /^curl(?:\s|$)/i.test(trimmed);
}

/**
 * Tokenize shell-style cURL command supporting:
 * - single quotes '...'
 * - double quotes "..." with backslash escapes
 * - ANSI-C quotes $'...' (Chrome DevTools Copy as cURL)
 * - backslash line continuations (\\\n) and Windows cmd ^\n continuations
 */
export function tokenizeShellCommand(input: string): string[] {
  const normalized = input
    .replace(/\\\r?\n/g, ' ')
    .replace(/\^\r?\n/g, ' ')
    .trim();

  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];

    // Whitespace ends current token
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      i++;
      continue;
    }

    // ANSI-C quoting: $'...'
    if (ch === '$' && normalized[i + 1] === "'") {
      hasToken = true;
      i += 2;
      while (i < normalized.length && normalized[i] !== "'") {
        if (normalized[i] === '\\' && i + 1 < normalized.length) {
          const next = normalized[i + 1];
          if (next === 'n') current += '\n';
          else if (next === 'r') current += '\r';
          else if (next === 't') current += '\t';
          else if (next === '\\') current += '\\';
          else if (next === "'") current += "'";
          else if (next === '"') current += '"';
          else if (next === 'x' && i + 3 < normalized.length) {
            const hex = normalized.slice(i + 2, i + 4);
            const code = Number.parseInt(hex, 16);
            if (!Number.isNaN(code)) {
              current += String.fromCharCode(code);
              i += 4;
              continue;
            }
            current += next;
          } else {
            current += next;
          }
          i += 2;
        } else {
          current += normalized[i];
          i++;
        }
      }
      if (normalized[i] === "'") i++;
      continue;
    }

    // Single quotes '...'
    if (ch === "'") {
      hasToken = true;
      i++;
      while (i < normalized.length && normalized[i] !== "'") {
        current += normalized[i];
        i++;
      }
      if (normalized[i] === "'") i++;
      continue;
    }

    // Double quotes "..."
    if (ch === '"') {
      hasToken = true;
      i++;
      while (i < normalized.length && normalized[i] !== '"') {
        if (normalized[i] === '\\' && i + 1 < normalized.length) {
          const next = normalized[i + 1];
          if (next === '"' || next === '\\' || next === '$' || next === '`') {
            current += next;
          } else if (next === 'n') {
            current += '\n';
          } else if (next === 't') {
            current += '\t';
          } else {
            current += '\\' + next;
          }
          i += 2;
        } else {
          current += normalized[i];
          i++;
        }
      }
      if (normalized[i] === '"') i++;
      continue;
    }

    // Backslash escape outside quotes
    if (ch === '\\' && i + 1 < normalized.length) {
      hasToken = true;
      current += normalized[i + 1];
      i += 2;
      continue;
    }

    hasToken = true;
    current += ch;
    i++;
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

export function parseCurlCommand(
  input: string,
  base?: { id?: string; name?: string },
): ApiRequest {
  const tokens = tokenizeShellCommand(input);
  if (tokens.length === 0 || tokens[0].toLowerCase() !== 'curl') {
    throw new Error('Input does not start with a curl command');
  }

  const req = createDefaultRequest(base?.id ?? makeId(), base?.name ?? 'Imported Request');

  let explicitMethod: HttpMethod | undefined;
  let forceGet = false;
  let url = '';
  const headers: KeyValueItem[] = [];
  const dataParts: { value: string; urlencoded: boolean; binaryFile?: string }[] = [];
  const formParts: FormDataItem[] = [];
  let jsonShorthand: string | undefined;

  const takeValue = (idx: number): { val: string; nextIdx: number } => {
    if (idx + 1 >= tokens.length) {
      return { val: '', nextIdx: idx };
    }
    return { val: tokens[idx + 1], nextIdx: idx + 1 };
  };

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];

    // Attached short flag forms like -XPOST
    if (/^-X[A-Z]+$/i.test(tok)) {
      const m = tok.slice(2).toUpperCase() as HttpMethod;
      if (HTTP_METHODS.includes(m)) explicitMethod = m;
      continue;
    }

    if (tok === '-X' || tok === '--request') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      const m = val.toUpperCase() as HttpMethod;
      if (HTTP_METHODS.includes(m)) explicitMethod = m;
      continue;
    }

    if (tok === '--url') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      url = val;
      continue;
    }

    if (tok === '-H' || tok === '--header') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      const colonIdx = val.indexOf(':');
      if (colonIdx > 0) {
        const key = val.slice(0, colonIdx).trim();
        const value = val.slice(colonIdx + 1).trim();
        const lower = key.toLowerCase();

        if (lower === 'authorization' && /^Bearer\s+/i.test(value)) {
          req.auth = {
            type: 'bearer',
            bearer: { token: value.replace(/^Bearer\s+/i, '').trim() },
          };
        } else if (lower === 'authorization' && /^Basic\s+/i.test(value)) {
          const b64 = value.replace(/^Basic\s+/i, '').trim();
          const decoded = decodeBase64Safe(b64);
          if (decoded !== undefined && decoded.includes(':')) {
            const idx = decoded.indexOf(':');
            req.auth = {
              type: 'basic',
              basic: { username: decoded.slice(0, idx), password: decoded.slice(idx + 1) },
            };
          } else {
            headers.push({ id: makeId(), key, value, enabled: true });
          }
        } else {
          headers.push({ id: makeId(), key, value, enabled: true });
        }
      }
      continue;
    }

    if (tok === '-b' || tok === '--cookie') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      if (val) {
        headers.push({ id: makeId(), key: 'Cookie', value: val, enabled: true });
      }
      continue;
    }

    if (tok === '-A' || tok === '--user-agent') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      if (val) {
        headers.push({ id: makeId(), key: 'User-Agent', value: val, enabled: true });
      }
      continue;
    }

    if (tok === '-e' || tok === '--referer') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      if (val) {
        headers.push({ id: makeId(), key: 'Referer', value: val, enabled: true });
      }
      continue;
    }

    if (tok === '-u' || tok === '--user') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      const colonIdx = val.indexOf(':');
      req.auth = {
        type: 'basic',
        basic: {
          username: colonIdx === -1 ? val : val.slice(0, colonIdx),
          password: colonIdx === -1 ? '' : val.slice(colonIdx + 1),
        },
      };
      continue;
    }

    if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-ascii' ||
      tok === '--data-binary' ||
      tok === '--data-urlencode'
    ) {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      const isBinaryFile =
        (tok === '--data-binary' || tok === '-d' || tok === '--data') &&
        val.startsWith('@') &&
        tok !== '--data-raw';
      if (isBinaryFile) {
        dataParts.push({ value: '', urlencoded: false, binaryFile: val.slice(1) });
      } else {
        dataParts.push({ value: val, urlencoded: tok === '--data-urlencode' });
      }
      continue;
    }

    if (tok === '--json') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      jsonShorthand = val;
      continue;
    }

    if (tok === '-F' || tok === '--form') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      const eqIdx = val.indexOf('=');
      if (eqIdx > 0) {
        const key = val.slice(0, eqIdx);
        const rawVal = val.slice(eqIdx + 1);
        if (rawVal.startsWith('@')) {
          // Strip optional ;type=... suffix
          const filePath = rawVal.slice(1).split(';')[0];
          formParts.push({
            id: makeId(),
            key,
            value: '',
            enabled: true,
            fieldType: 'file',
            filePath,
            unverifiedFile: true,
          });
        } else {
          formParts.push({
            id: makeId(),
            key,
            value: rawVal,
            enabled: true,
            fieldType: 'text',
          });
        }
      }
      continue;
    }

    if (tok === '-G' || tok === '--get') {
      forceGet = true;
      continue;
    }

    if (tok === '-I' || tok === '--head') {
      explicitMethod = 'HEAD';
      continue;
    }

    if (tok === '-k' || tok === '--insecure') {
      req.settings.verifySsl = false;
      continue;
    }

    if (tok === '-L' || tok === '--location') {
      req.settings.followRedirects = true;
      continue;
    }

    if (tok === '-m' || tok === '--max-time') {
      const { val, nextIdx } = takeValue(i);
      i = nextIdx;
      const seconds = Number.parseFloat(val);
      if (!Number.isNaN(seconds) && seconds > 0) {
        req.settings.timeoutMs = Math.round(seconds * 1000);
      }
      continue;
    }

    // Known valueless flags to skip cleanly
    if (
      tok === '--compressed' ||
      tok === '-s' ||
      tok === '--silent' ||
      tok === '-S' ||
      tok === '--show-error' ||
      tok === '-v' ||
      tok === '--verbose' ||
      tok === '-i' ||
      tok === '--include' ||
      tok === '-f' ||
      tok === '--fail'
    ) {
      continue;
    }

    // Unknown flags that take a parameter (common curl flags)
    if (
      tok === '-o' ||
      tok === '--output' ||
      tok === '-x' ||
      tok === '--proxy' ||
      tok === '--connect-timeout' ||
      tok === '--cacert' ||
      tok === '--cert' ||
      tok === '--key'
    ) {
      i++;
      continue;
    }

    // Positional URL
    if (!tok.startsWith('-') && !url) {
      url = tok;
    }
  }

  if (!url) {
    throw new Error('Could not find a URL in the cURL command');
  }

  req.headers = headers;

  const contentTypeHeader =
    headers.find((h) => h.key.toLowerCase() === 'content-type')?.value.toLowerCase() ?? '';

  // Handle -G (--get) turning data parts into query params
  let params = syncUrlToParams(url, []);
  if (forceGet && dataParts.length > 0) {
    for (const part of dataParts) {
      const eqIdx = part.value.indexOf('=');
      if (eqIdx === -1) {
        params.push({ id: makeId(), key: part.value, value: '', enabled: true });
      } else {
        params.push({
          id: makeId(),
          key: part.value.slice(0, eqIdx),
          value: part.value.slice(eqIdx + 1),
          enabled: true,
        });
      }
    }
    url = syncParamsToUrl(url, params);
    req.method = explicitMethod ?? 'GET';
  } else if (jsonShorthand !== undefined) {
    req.method = explicitMethod ?? 'POST';
    req.body.mode = 'raw';
    req.body.rawLanguage = 'json';
    req.body.raw = jsonShorthand;
  } else if (formParts.length > 0) {
    req.method = explicitMethod ?? 'POST';
    req.body.mode = 'formdata';
    req.body.formdata = formParts;
  } else if (dataParts.length > 0) {
    req.method = explicitMethod ?? 'POST';
    const binaryItem = dataParts.find((p) => p.binaryFile);
    if (binaryItem?.binaryFile) {
      req.body.mode = 'binary';
      req.body.binaryFilePath = binaryItem.binaryFile;
      req.body.binaryUnverifiedFile = true;
    } else if (
      contentTypeHeader.includes('application/x-www-form-urlencoded') ||
      dataParts.every((p) => p.urlencoded)
    ) {
      req.body.mode = 'urlencoded';
      const joined = dataParts.map((p) => p.value).join('&');
      const sp = new URLSearchParams(joined);
      req.body.urlencoded = Array.from(sp.entries()).map(([key, value]) => ({
        id: makeId(),
        key,
        value,
        enabled: true,
      }));
    } else {
      const rawJoined = dataParts.map((p) => p.value).join('&');
      req.body.mode = 'raw';
      req.body.raw = rawJoined;
      req.body.rawLanguage = detectRawLanguage(contentTypeHeader, rawJoined);
    }
  } else {
    req.method = explicitMethod ?? 'GET';
  }

  req.url = url;
  req.params = params;
  req.pathParams = extractPathParams(url, []);

  if (!base?.name) {
    req.name = deriveNameFromUrl(req.method, url);
  }

  return req;
}

function detectRawLanguage(contentType: string, body: string): RawBodyLanguage {
  if (contentType.includes('json')) return 'json';
  if (contentType.includes('xml')) return 'xml';
  if (contentType.includes('html')) return 'html';
  if (contentType.includes('javascript')) return 'javascript';
  const trimmed = body.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      return 'text';
    }
  }
  if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) return 'html';
  if (trimmed.startsWith('<?xml') || (trimmed.startsWith('<') && trimmed.endsWith('>'))) {
    return 'xml';
  }
  return 'text';
}

function deriveNameFromUrl(method: HttpMethod, url: string): string {
  try {
    const parsed = new URL(url);
    const shortPath = parsed.pathname === '/' ? parsed.hostname : parsed.pathname;
    return `${method} ${shortPath}`;
  } catch {
    return `${method} ${url.slice(0, 40)}`;
  }
}

function decodeBase64Safe(b64: string): string | undefined {
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    if (typeof atob === 'function') {
      return atob(b64);
    }
    return undefined;
  } catch {
    return undefined;
  }
}
