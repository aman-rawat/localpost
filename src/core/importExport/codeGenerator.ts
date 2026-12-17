import {
  ApiRequest,
  AuthConfig,
  CodeSnippetLanguage,
  RawBodyLanguage,
} from '../../shared/types';
import { applyPathParamsToUrl, syncParamsToUrl } from '../http/urlParams';
import { VariableScopes, resolveAuthVariables, resolveRequestVariables } from '../variables/resolver';
import { resolveEffectiveAuth } from '../http/httpClient';

export interface CodeGenOptions {
  resolveVariables?: boolean;
  scopes?: VariableScopes;
  inheritedAuth?: AuthConfig;
}

const RAW_CT: Record<RawBodyLanguage, string> = {
  json: 'application/json',
  text: 'text/plain',
  xml: 'application/xml',
  html: 'text/html',
  javascript: 'application/javascript',
};

export function generateCodeSnippet(
  rawRequest: ApiRequest,
  language: CodeSnippetLanguage,
  options: CodeGenOptions = {},
): string {
  const scopes = options.scopes ?? {};
  const shouldResolve = options.resolveVariables === true;

  const req = shouldResolve
    ? resolveRequestVariables(rawRequest, scopes).request
    : structuredClone(rawRequest);

  let effectiveAuth = resolveEffectiveAuth(req.auth, options.inheritedAuth);
  if (shouldResolve) {
    effectiveAuth = resolveAuthVariables(effectiveAuth, scopes, new Set());
  }

  let url = applyPathParamsToUrl(req.url.trim(), req.pathParams);
  if (req.params.some((p) => p.enabled && p.key)) {
    url = syncParamsToUrl(url, req.params);
  }
  if (effectiveAuth.type === 'apikey' && effectiveAuth.apikey?.key && effectiveAuth.apikey.in === 'query') {
    const sep = url.includes('?') ? '&' : '?';
    url = `${url}${sep}${encodeURIComponent(effectiveAuth.apikey.key)}=${encodeURIComponent(effectiveAuth.apikey.value ?? '')}`;
  }

  const headers: Array<{ key: string; value: string }> = [];
  const hasHeader = (name: string): boolean =>
    headers.some((h) => h.key.toLowerCase() === name.toLowerCase());

  for (const h of req.headers) {
    if (h.enabled && h.key.trim()) {
      headers.push({ key: h.key.trim(), value: h.value });
    }
  }

  if (effectiveAuth.type === 'bearer' && effectiveAuth.bearer?.token && !hasHeader('authorization')) {
    headers.push({ key: 'Authorization', value: `Bearer ${effectiveAuth.bearer.token}` });
  } else if (effectiveAuth.type === 'basic' && effectiveAuth.basic && !hasHeader('authorization')) {
    const b64 = Buffer.from(
      `${effectiveAuth.basic.username ?? ''}:${effectiveAuth.basic.password ?? ''}`,
      'utf8',
    ).toString('base64');
    headers.push({ key: 'Authorization', value: `Basic ${b64}` });
  } else if (
    effectiveAuth.type === 'apikey' &&
    effectiveAuth.apikey?.key &&
    effectiveAuth.apikey.in === 'header' &&
    !hasHeader(effectiveAuth.apikey.key)
  ) {
    headers.push({ key: effectiveAuth.apikey.key, value: effectiveAuth.apikey.value ?? '' });
  }

  if (req.body.mode === 'raw' && req.body.raw && !hasHeader('content-type')) {
    headers.push({ key: 'Content-Type', value: RAW_CT[req.body.rawLanguage] ?? 'text/plain' });
  } else if (req.body.mode === 'urlencoded' && !hasHeader('content-type')) {
    headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
  } else if (req.body.mode === 'graphql' && !hasHeader('content-type')) {
    headers.push({ key: 'Content-Type', value: 'application/json' });
  }

  switch (language) {
    case 'curl':
      return buildCurl(req, url, headers);
    case 'fetch':
      return buildFetch(req, url, headers);
    case 'axios':
      return buildAxios(req, url, headers);
    case 'python':
      return buildPython(req, url, headers);
  }
}

function shellQuote(str: string): string {
  return `'${str.replace(/'/g, `'\\''`)}'`;
}

function buildCurl(
  req: ApiRequest,
  url: string,
  headers: Array<{ key: string; value: string }>,
): string {
  const parts: string[] = ['curl'];
  if (req.settings.verifySsl === false) parts.push('-k');
  if (req.settings.followRedirects) parts.push('-L');
  parts.push(`-X ${req.method}`);
  parts.push(shellQuote(url || 'http://localhost'));

  const lines: string[] = [parts.join(' ')];

  for (const h of headers) {
    lines.push(`  -H ${shellQuote(`${h.key}: ${h.value}`)}`);
  }

  if (req.body.mode === 'raw' && req.body.raw) {
    lines.push(`  --data-raw ${shellQuote(req.body.raw)}`);
  } else if (req.body.mode === 'urlencoded') {
    for (const item of req.body.urlencoded) {
      if (item.enabled && item.key) {
        lines.push(`  --data-urlencode ${shellQuote(`${item.key}=${item.value}`)}`);
      }
    }
  } else if (req.body.mode === 'formdata') {
    for (const item of req.body.formdata) {
      if (!item.enabled || !item.key) continue;
      if (item.fieldType === 'file' && item.filePath) {
        lines.push(`  -F ${shellQuote(`${item.key}=@${item.filePath}`)}`);
      } else {
        lines.push(`  -F ${shellQuote(`${item.key}=${item.value}`)}`);
      }
    }
  } else if (req.body.mode === 'binary' && req.body.binaryFilePath) {
    lines.push(`  --data-binary ${shellQuote(`@${req.body.binaryFilePath}`)}`);
  } else if (req.body.mode === 'graphql') {
    let vars: unknown = undefined;
    try {
      if (req.body.graphql.variables.trim()) vars = JSON.parse(req.body.graphql.variables);
    } catch {
      vars = undefined;
    }
    const payload = JSON.stringify({
      query: req.body.graphql.query,
      ...(vars !== undefined ? { variables: vars } : {}),
    });
    lines.push(`  --data-raw ${shellQuote(payload)}`);
  }

  return lines.join(' \\\n');
}

function buildFetch(
  req: ApiRequest,
  url: string,
  headers: Array<{ key: string; value: string }>,
): string {
  const headerObj: Record<string, string> = {};
  for (const h of headers) headerObj[h.key] = h.value;

  const opts: string[] = [`  method: ${JSON.stringify(req.method)}`];
  if (Object.keys(headerObj).length > 0) {
    opts.push(`  headers: ${JSON.stringify(headerObj, null, 2).replace(/\n/g, '\n  ')}`);
  }

  const bodyLiteral = serializeJsBody(req);
  if (bodyLiteral) {
    opts.push(`  body: ${bodyLiteral}`);
  }

  return `const response = await fetch(${JSON.stringify(url)}, {\n${opts.join(',\n')}\n});\nconst data = await response.text();\nconsole.log(response.status, data);`;
}

function buildAxios(
  req: ApiRequest,
  url: string,
  headers: Array<{ key: string; value: string }>,
): string {
  const headerObj: Record<string, string> = {};
  for (const h of headers) headerObj[h.key] = h.value;

  const fields: string[] = [
    `  method: ${JSON.stringify(req.method)}`,
    `  url: ${JSON.stringify(url)}`,
  ];
  if (Object.keys(headerObj).length > 0) {
    fields.push(`  headers: ${JSON.stringify(headerObj, null, 2).replace(/\n/g, '\n  ')}`);
  }
  const bodyLiteral = serializeJsBody(req);
  if (bodyLiteral) {
    fields.push(`  data: ${bodyLiteral}`);
  }

  return `import axios from "axios";\n\nconst response = await axios({\n${fields.join(',\n')}\n});\nconsole.log(response.status, response.data);`;
}

function buildPython(
  req: ApiRequest,
  url: string,
  headers: Array<{ key: string; value: string }>,
): string {
  const lines: string[] = ['import requests', ''];
  lines.push(`url = ${JSON.stringify(url)}`);

  const headerObj: Record<string, string> = {};
  for (const h of headers) headerObj[h.key] = h.value;
  lines.push(`headers = ${JSON.stringify(headerObj, null, 2)}`);

  const args = [JSON.stringify(req.method), 'url', 'headers=headers'];
  if (req.body.mode === 'raw' && req.body.raw) {
    lines.push(`payload = ${JSON.stringify(req.body.raw)}`);
    args.push('data=payload');
  } else if (req.body.mode === 'urlencoded') {
    const obj: Record<string, string> = {};
    for (const item of req.body.urlencoded) {
      if (item.enabled && item.key) obj[item.key] = item.value;
    }
    lines.push(`payload = ${JSON.stringify(obj, null, 2)}`);
    args.push('data=payload');
  } else if (req.body.mode === 'graphql') {
    lines.push(
      `payload = {"query": ${JSON.stringify(req.body.graphql.query)}}`,
    );
    args.push('json=payload');
  }

  if (req.settings.verifySsl === false) {
    args.push('verify=False');
  }

  lines.push('');
  lines.push(`response = requests.request(${args.join(', ')})`);
  lines.push('print(response.status_code, response.text)');
  return lines.join('\n');
}

function serializeJsBody(req: ApiRequest): string | undefined {
  if (req.body.mode === 'raw' && req.body.raw) {
    return JSON.stringify(req.body.raw);
  }
  if (req.body.mode === 'urlencoded') {
    const params = new URLSearchParams();
    for (const item of req.body.urlencoded) {
      if (item.enabled && item.key) params.append(item.key, item.value);
    }
    return `new URLSearchParams(${JSON.stringify(params.toString())})`;
  }
  if (req.body.mode === 'graphql') {
    return `JSON.stringify({ query: ${JSON.stringify(req.body.graphql.query)} })`;
  }
  return undefined;
}
