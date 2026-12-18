import { ApiRequest, ResolvedVariableInfo } from '../../shared/types';

export const VARIABLE_TOKEN_REGEX = /\{\{\s*([^{}\s]+)\s*\}\}/g;

export const DYNAMIC_VARIABLE_NAMES = new Set([
  '$guid',
  '$uuid',
  '$timestamp',
  '$isoTimestamp',
  '$randomInt',
  '$randomEmail',
  '$randomName',
]);

export interface UnresolvedBySection {
  url: string[];
  params: string[];
  headers: string[];
  auth: string[];
  body: string[];
}

export function extractTokensFromText(text: string): string[] {
  if (!text || !text.includes('{{')) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const rx = new RegExp(VARIABLE_TOKEN_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = rx.exec(text)) !== null) {
    const name = match[1].trim();
    if (!seen.has(name)) {
      seen.add(name);
      found.push(name);
    }
  }
  return found;
}

function collectUnresolved(
  texts: string[],
  variableLookup: Record<string, ResolvedVariableInfo>,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const name of extractTokensFromText(text)) {
      if (DYNAMIC_VARIABLE_NAMES.has(name)) continue;
      if (Object.prototype.hasOwnProperty.call(variableLookup, name)) continue;
      if (!seen.has(name)) {
        seen.add(name);
        result.push(name);
      }
    }
  }
  return result;
}

export function extractUnresolvedBySection(
  request: ApiRequest,
  variableLookup: Record<string, ResolvedVariableInfo>,
): UnresolvedBySection {
  const url = collectUnresolved([request.url], variableLookup);

  const paramTexts: string[] = [];
  for (const p of request.params) {
    if (p.enabled) paramTexts.push(p.key, p.value);
  }
  for (const p of request.pathParams) {
    if (p.enabled) paramTexts.push(p.value);
  }
  const params = collectUnresolved(paramTexts, variableLookup);

  const headerTexts: string[] = [];
  for (const h of request.headers) {
    if (h.enabled) headerTexts.push(h.key, h.value);
  }
  const headers = collectUnresolved(headerTexts, variableLookup);

  const authTexts: string[] = [];
  if (request.auth.type === 'bearer' && request.auth.bearer) {
    authTexts.push(request.auth.bearer.token);
  } else if (request.auth.type === 'basic' && request.auth.basic) {
    authTexts.push(request.auth.basic.username, request.auth.basic.password);
  } else if (request.auth.type === 'apikey' && request.auth.apikey) {
    authTexts.push(request.auth.apikey.key, request.auth.apikey.value);
  }
  const auth = collectUnresolved(authTexts, variableLookup);

  const bodyTexts: string[] = [];
  if (request.body.mode === 'raw') {
    bodyTexts.push(request.body.raw);
  } else if (request.body.mode === 'urlencoded') {
    for (const row of request.body.urlencoded) {
      if (row.enabled) bodyTexts.push(row.key, row.value);
    }
  } else if (request.body.mode === 'formdata') {
    for (const row of request.body.formdata) {
      if (row.enabled && row.fieldType === 'text') {
        bodyTexts.push(row.key, row.value);
      }
    }
  } else if (request.body.mode === 'graphql') {
    bodyTexts.push(request.body.graphql.query, request.body.graphql.variables);
  }
  const body = collectUnresolved(bodyTexts, variableLookup);

  return { url, params, headers, auth, body };
}
