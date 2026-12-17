import * as vm from 'vm';
import { ScriptConsoleEntry, ScriptTestResult } from '../../shared/types';

export interface ScriptRequestInfo {
  method: string;
  url: string;
  headers: Record<string, string>;
}

export interface ScriptResponseInfo {
  code: number;
  status: string;
  headers: Record<string, string>;
  bodyText: string;
  responseTime: number;
  responseSize: number;
}

export interface ScriptRunOptions {
  code: string;
  environment: Record<string, string>;
  globals: Record<string, string>;
  localVariables?: Record<string, string>;
  request: ScriptRequestInfo;
  response?: ScriptResponseInfo;
  timeoutMs?: number;
}

export interface ScriptRunResult {
  testResults: ScriptTestResult[];
  consoleLogs: ScriptConsoleEntry[];
  environmentUpdates: Record<string, string | null>;
  globalUpdates: Record<string, string | null>;
  localUpdates: Record<string, string>;
  error?: string;
}

const MAX_MUTATIONS = 100;
const MAX_VALUE_LENGTH = 65536;
const MAX_CONSOLE_ENTRIES = 200;

export function runScript(options: ScriptRunOptions): ScriptRunResult {
  const trimmed = options.code.trim();
  if (!trimmed) {
    return {
      testResults: [],
      consoleLogs: [],
      environmentUpdates: {},
      globalUpdates: {},
      localUpdates: {},
    };
  }

  const testResults: ScriptTestResult[] = [];
  const consoleLogs: ScriptConsoleEntry[] = [];

  const envMap = new Map<string, string>(Object.entries(options.environment));
  const globalMap = new Map<string, string>(Object.entries(options.globals));
  const localMap = new Map<string, string>(Object.entries(options.localVariables ?? {}));

  const stagedEnvUpdates: Record<string, string | null> = {};
  const stagedGlobalUpdates: Record<string, string | null> = {};
  const stagedLocalUpdates: Record<string, string> = {};
  let mutationCount = 0;

  const checkMutationBudget = (val: string): void => {
    mutationCount++;
    if (mutationCount > MAX_MUTATIONS) {
      throw new Error(`Script exceeded maximum variable mutations (${MAX_MUTATIONS})`);
    }
    if (val.length > MAX_VALUE_LENGTH) {
      throw new Error(`Script variable value exceeded maximum size (${MAX_VALUE_LENGTH} chars)`);
    }
  };

  const pushLog = (level: 'log' | 'warn' | 'error', args: unknown[]): void => {
    if (consoleLogs.length >= MAX_CONSOLE_ENTRIES) return;
    const message = args
      .map((a) => {
        if (typeof a === 'string') return a;
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      })
      .join(' ');
    consoleLogs.push({ level, message });
  };

  const pm: Record<string, unknown> = {
    environment: {
      get: (key: string) => envMap.get(String(key)),
      has: (key: string) => envMap.has(String(key)),
      set: (key: string, value: unknown) => {
        const k = String(key);
        const v = String(value ?? '');
        checkMutationBudget(v);
        envMap.set(k, v);
        stagedEnvUpdates[k] = v;
      },
      unset: (key: string) => {
        const k = String(key);
        checkMutationBudget('');
        envMap.delete(k);
        stagedEnvUpdates[k] = null;
      },
    },
    globals: {
      get: (key: string) => globalMap.get(String(key)),
      has: (key: string) => globalMap.has(String(key)),
      set: (key: string, value: unknown) => {
        const k = String(key);
        const v = String(value ?? '');
        checkMutationBudget(v);
        globalMap.set(k, v);
        stagedGlobalUpdates[k] = v;
      },
      unset: (key: string) => {
        const k = String(key);
        checkMutationBudget('');
        globalMap.delete(k);
        stagedGlobalUpdates[k] = null;
      },
    },
    variables: {
      get: (key: string) => {
        const k = String(key);
        if (localMap.has(k)) return localMap.get(k);
        if (envMap.has(k)) return envMap.get(k);
        return globalMap.get(k);
      },
      has: (key: string) => {
        const k = String(key);
        return localMap.has(k) || envMap.has(k) || globalMap.has(k);
      },
      set: (key: string, value: unknown) => {
        const k = String(key);
        const v = String(value ?? '');
        checkMutationBudget(v);
        localMap.set(k, v);
        stagedLocalUpdates[k] = v;
      },
    },
    request: {
      method: options.request.method,
      url: options.request.url,
      headers: { ...options.request.headers },
    },
    test: (name: string, fn: () => void) => {
      const testName = String(name || 'Unnamed test');
      try {
        fn();
        testResults.push({ name: testName, passed: true });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        testResults.push({ name: testName, passed: false, error: msg });
      }
    },
    expect: (actual: unknown) => createExpectation(actual, false),
  };

  if (options.response) {
    const resp = options.response;
    const headersLower: Record<string, string> = {};
    for (const [k, v] of Object.entries(resp.headers)) {
      headersLower[k.toLowerCase()] = v;
    }

    pm.response = {
      code: resp.code,
      status: resp.status,
      responseTime: resp.responseTime,
      responseSize: resp.responseSize,
      headers: {
        get: (name: string) => headersLower[String(name).toLowerCase()],
        has: (name: string) => String(name).toLowerCase() in headersLower,
        toObject: () => ({ ...resp.headers }),
      },
      text: () => resp.bodyText,
      json: () => JSON.parse(resp.bodyText),
      to: {
        have: {
          status: (expectedCode: number) => {
            if (resp.code !== expectedCode) {
              throw new Error(`Expected response status ${resp.code} to equal ${expectedCode}`);
            }
          },
          header: (headerName: string) => {
            if (!(String(headerName).toLowerCase() in headersLower)) {
              throw new Error(`Expected response to have header "${headerName}"`);
            }
          },
        },
      },
    };
  }

  const sandbox = Object.create(null) as Record<string, unknown>;
  sandbox.pm = pm;
  sandbox.console = {
    log: (...args: unknown[]) => pushLog('log', args),
    warn: (...args: unknown[]) => pushLog('warn', args),
    error: (...args: unknown[]) => pushLog('error', args),
  };
  sandbox.JSON = JSON;
  sandbox.Math = Math;
  sandbox.Date = Date;
  sandbox.URL = URL;
  sandbox.URLSearchParams = URLSearchParams;
  sandbox.encodeURIComponent = encodeURIComponent;
  sandbox.decodeURIComponent = decodeURIComponent;
  sandbox.atob = atob;
  sandbox.btoa = btoa;

  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });

  try {
    const script = new vm.Script(trimmed, { filename: 'localpost-script.js' });
    script.runInContext(context, {
      timeout: options.timeoutMs ?? 5000,
    });
    return {
      testResults,
      consoleLogs,
      environmentUpdates: stagedEnvUpdates,
      globalUpdates: stagedGlobalUpdates,
      localUpdates: stagedLocalUpdates,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Do not commit mutations if script aborted fatally or timed out
    return {
      testResults,
      consoleLogs,
      environmentUpdates: {},
      globalUpdates: {},
      localUpdates: {},
      error: msg,
    };
  }
}

function createExpectation(actual: unknown, negated: boolean): Record<string, unknown> {
  const assert = (condition: boolean, positiveMsg: string, negativeMsg: string): void => {
    const ok = negated ? !condition : condition;
    if (!ok) {
      throw new Error(negated ? negativeMsg : positiveMsg);
    }
  };

  const api: Record<string, unknown> = {
    equal: (expected: unknown) => {
      assert(
        actual === expected,
        `Expected ${fmt(actual)} to equal ${fmt(expected)}`,
        `Expected ${fmt(actual)} not to equal ${fmt(expected)}`,
      );
      return api;
    },
    eql: (expected: unknown) => {
      assert(
        deepEqual(actual, expected),
        `Expected ${fmt(actual)} to deeply equal ${fmt(expected)}`,
        `Expected ${fmt(actual)} not to deeply equal ${fmt(expected)}`,
      );
      return api;
    },
    include: (needle: unknown) => {
      let matched = false;
      if (typeof actual === 'string') {
        matched = actual.includes(String(needle));
      } else if (Array.isArray(actual)) {
        matched = actual.includes(needle);
      } else if (actual && typeof actual === 'object' && typeof needle === 'string') {
        matched = needle in (actual as Record<string, unknown>);
      }
      assert(
        matched,
        `Expected ${fmt(actual)} to include ${fmt(needle)}`,
        `Expected ${fmt(actual)} not to include ${fmt(needle)}`,
      );
      return api;
    },
    property: (prop: string, expectedVal?: unknown) => {
      const hasProp =
        actual !== null &&
        actual !== undefined &&
        typeof actual === 'object' &&
        Object.prototype.hasOwnProperty.call(actual, prop);
      if (arguments.length >= 2 && expectedVal !== undefined) {
        const valMatches = hasProp && (actual as Record<string, unknown>)[prop] === expectedVal;
        assert(
          valMatches,
          `Expected ${fmt(actual)} to have property "${prop}" with value ${fmt(expectedVal)}`,
          `Expected ${fmt(actual)} not to have property "${prop}" with value ${fmt(expectedVal)}`,
        );
      } else {
        assert(
          hasProp,
          `Expected ${fmt(actual)} to have property "${prop}"`,
          `Expected ${fmt(actual)} not to have property "${prop}"`,
        );
      }
      return api;
    },
    lengthOf: (expectedLen: number) => {
      const len =
        typeof actual === 'string' || Array.isArray(actual)
          ? actual.length
          : -1;
      assert(
        len === expectedLen,
        `Expected length ${len} to equal ${expectedLen}`,
        `Expected length ${len} not to equal ${expectedLen}`,
      );
      return api;
    },
    above: (n: number) => {
      assert(
        typeof actual === 'number' && actual > n,
        `Expected ${fmt(actual)} to be above ${n}`,
        `Expected ${fmt(actual)} not to be above ${n}`,
      );
      return api;
    },
    below: (n: number) => {
      assert(
        typeof actual === 'number' && actual < n,
        `Expected ${fmt(actual)} to be below ${n}`,
        `Expected ${fmt(actual)} not to be below ${n}`,
      );
      return api;
    },
    an: (typeName: string) => {
      const t = typeName.toLowerCase();
      const matched =
        t === 'array'
          ? Array.isArray(actual)
          : t === 'null'
            ? actual === null
            : typeof actual === t;
      assert(
        matched,
        `Expected ${fmt(actual)} to be a(n) ${typeName}`,
        `Expected ${fmt(actual)} not to be a(n) ${typeName}`,
      );
      return api;
    },
    a: (typeName: string) => (api.an as (t: string) => unknown)(typeName),
    match: (regex: RegExp) => {
      assert(
        typeof actual === 'string' && regex.test(actual),
        `Expected ${fmt(actual)} to match ${regex}`,
        `Expected ${fmt(actual)} not to match ${regex}`,
      );
      return api;
    },
    oneOf: (list: unknown[]) => {
      assert(
        Array.isArray(list) && list.includes(actual),
        `Expected ${fmt(actual)} to be one of ${fmt(list)}`,
        `Expected ${fmt(actual)} not to be one of ${fmt(list)}`,
      );
      return api;
    },
  };

  Object.defineProperties(api, {
    to: { get: () => api },
    be: { get: () => api },
    have: { get: () => api },
    been: { get: () => api },
    is: { get: () => api },
    that: { get: () => api },
    which: { get: () => api },
    and: { get: () => api },
    not: { get: () => createExpectation(actual, !negated) },
    true: {
      get: () => {
        assert(actual === true, `Expected ${fmt(actual)} to be true`, `Expected ${fmt(actual)} not to be true`);
        return api;
      },
    },
    false: {
      get: () => {
        assert(actual === false, `Expected ${fmt(actual)} to be false`, `Expected ${fmt(actual)} not to be false`);
        return api;
      },
    },
    null: {
      get: () => {
        assert(actual === null, `Expected ${fmt(actual)} to be null`, `Expected ${fmt(actual)} not to be null`);
        return api;
      },
    },
    undefined: {
      get: () => {
        assert(
          actual === undefined,
          `Expected ${fmt(actual)} to be undefined`,
          `Expected ${fmt(actual)} not to be undefined`,
        );
        return api;
      },
    },
    ok: {
      get: () => {
        assert(Boolean(actual), `Expected ${fmt(actual)} to be truthy`, `Expected ${fmt(actual)} not to be truthy`);
        return api;
      },
    },
  });

  return api;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as Record<string, unknown>);
    const kb = Object.keys(b as Record<string, unknown>);
    if (ka.length !== kb.length) return false;
    return ka.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    );
  }
  return false;
}

function fmt(val: unknown): string {
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}
