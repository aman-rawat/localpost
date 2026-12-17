import * as crypto from 'crypto';
import {
  ApiRequest,
  AuthConfig,
  ResolvedVariableInfo,
  VariableItem,
} from '../../shared/types';

export interface VariableScopes {
  globals?: VariableItem[];
  collection?: VariableItem[];
  environment?: VariableItem[];
  local?: Record<string, string>;
}

export interface ResolveStringResult {
  value: string;
  unresolved: string[];
}

const TOKEN_REGEX = /\{\{\s*([^{}\s]+)\s*\}\}/g;

const SAMPLE_FIRST_NAMES = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Quinn'];
const SAMPLE_LAST_NAMES = ['Patel', 'Chen', 'Kim', 'Garcia', 'Smith', 'Miller', 'Singh', 'Silva'];

function evaluateDynamicVariable(name: string): string | undefined {
  switch (name) {
    case '$guid':
    case '$uuid':
      return crypto.randomUUID();
    case '$timestamp':
      return String(Math.floor(Date.now() / 1000));
    case '$isoTimestamp':
      return new Date().toISOString();
    case '$randomInt':
      return String(crypto.randomInt(0, 1000));
    case '$randomEmail': {
      const first = SAMPLE_FIRST_NAMES[crypto.randomInt(0, SAMPLE_FIRST_NAMES.length)].toLowerCase();
      const num = crypto.randomInt(100, 9999);
      return `${first}.${num}@example.com`;
    }
    case '$randomName': {
      const first = SAMPLE_FIRST_NAMES[crypto.randomInt(0, SAMPLE_FIRST_NAMES.length)];
      const last = SAMPLE_LAST_NAMES[crypto.randomInt(0, SAMPLE_LAST_NAMES.length)];
      return `${first} ${last}`;
    }
    default:
      return undefined;
  }
}

export function buildVariableLookup(
  scopes: VariableScopes,
): Record<string, ResolvedVariableInfo> {
  const result: Record<string, ResolvedVariableInfo> = {};

  const applyList = (
    list: VariableItem[] | undefined,
    source: 'global' | 'collection' | 'environment',
  ): void => {
    if (!list) return;
    for (const item of list) {
      if (!item.enabled || !item.key) continue;
      result[item.key] = {
        key: item.key,
        value: item.value,
        source,
        secret: Boolean(item.secret),
      };
    }
  };

  applyList(scopes.globals, 'global');
  applyList(scopes.collection, 'collection');
  applyList(scopes.environment, 'environment');

  if (scopes.local) {
    for (const [key, value] of Object.entries(scopes.local)) {
      result[key] = {
        key,
        value,
        source: 'environment',
        secret: false,
      };
    }
  }

  return result;
}

export function resolveVariables(
  template: string,
  scopes: VariableScopes,
): ResolveStringResult {
  if (!template || !template.includes('{{')) {
    return { value: template, unresolved: [] };
  }

  const lookup = buildVariableLookup(scopes);
  const unresolvedSet = new Set<string>();

  const value = template.replace(TOKEN_REGEX, (match, rawName: string) => {
    const name = rawName.trim();
    if (name.startsWith('$')) {
      const dynamicVal = evaluateDynamicVariable(name);
      if (dynamicVal !== undefined) {
        return dynamicVal;
      }
    }
    if (Object.prototype.hasOwnProperty.call(lookup, name)) {
      return lookup[name].value;
    }
    unresolvedSet.add(name);
    return match;
  });

  return { value, unresolved: Array.from(unresolvedSet) };
}

export function resolveAuthVariables(
  auth: AuthConfig,
  scopes: VariableScopes,
  unresolvedAcc: Set<string>,
): AuthConfig {
  const resolve = (s: string): string => {
    const r = resolveVariables(s, scopes);
    for (const u of r.unresolved) unresolvedAcc.add(u);
    return r.value;
  };

  const cloned = structuredClone(auth);
  if (cloned.type === 'bearer' && cloned.bearer) {
    cloned.bearer.token = resolve(cloned.bearer.token);
  } else if (cloned.type === 'basic' && cloned.basic) {
    cloned.basic.username = resolve(cloned.basic.username);
    cloned.basic.password = resolve(cloned.basic.password);
  } else if (cloned.type === 'apikey' && cloned.apikey) {
    cloned.apikey.key = resolve(cloned.apikey.key);
    cloned.apikey.value = resolve(cloned.apikey.value);
  }
  return cloned;
}

export function resolveRequestVariables(
  request: ApiRequest,
  scopes: VariableScopes,
): { request: ApiRequest; unresolved: string[] } {
  const unresolvedAcc = new Set<string>();
  const resolve = (s: string): string => {
    const r = resolveVariables(s, scopes);
    for (const u of r.unresolved) unresolvedAcc.add(u);
    return r.value;
  };

  const cloned = structuredClone(request);
  cloned.url = resolve(cloned.url);
  cloned.params = cloned.params.map((p) =>
    p.enabled ? { ...p, key: resolve(p.key), value: resolve(p.value) } : p,
  );
  cloned.pathParams = cloned.pathParams.map((p) =>
    p.enabled ? { ...p, key: resolve(p.key), value: resolve(p.value) } : p,
  );
  cloned.headers = cloned.headers.map((h) =>
    h.enabled ? { ...h, key: resolve(h.key), value: resolve(h.value) } : h,
  );
  cloned.auth = resolveAuthVariables(cloned.auth, scopes, unresolvedAcc);

  if (cloned.body.mode === 'raw') {
    cloned.body.raw = resolve(cloned.body.raw);
  } else if (cloned.body.mode === 'urlencoded') {
    cloned.body.urlencoded = cloned.body.urlencoded.map((item) =>
      item.enabled
        ? { ...item, key: resolve(item.key), value: resolve(item.value) }
        : item,
    );
  } else if (cloned.body.mode === 'formdata') {
    cloned.body.formdata = cloned.body.formdata.map((item) => {
      if (!item.enabled) return item;
      return {
        ...item,
        key: resolve(item.key),
        value: item.fieldType === 'text' ? resolve(item.value) : item.value,
      };
    });
  } else if (cloned.body.mode === 'graphql') {
    cloned.body.graphql = {
      query: resolve(cloned.body.graphql.query),
      variables: resolve(cloned.body.graphql.variables),
    };
  }

  return { request: cloned, unresolved: Array.from(unresolvedAcc) };
}
