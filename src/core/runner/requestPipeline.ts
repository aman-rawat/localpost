import * as crypto from 'crypto';
import {
  ApiRequest,
  AuthConfig,
  HttpResponseData,
  ScriptConsoleEntry,
  VariableItem,
} from '../../shared/types';
import { LocalRepository } from '../storage/localRepository';
import { CookieJar } from '../http/cookieJar';
import { executeHttpRequest, HttpClientError, resolveEffectiveAuth } from '../http/httpClient';
import { resolveAuthVariables, resolveRequestVariables, VariableScopes } from '../variables/resolver';
import { runScript } from '../scripts/scriptRunner';

export interface PipelineOptions {
  repository: LocalRepository;
  request: ApiRequest;
  collectionId?: string;
  inheritedAuth?: AuthConfig;
  collectionVariables?: VariableItem[];
  signal?: AbortSignal;
  enableScripts?: boolean;
  scriptTimeoutMs?: number;
  maxResponseSizeBytes?: number;
  recordHistory?: boolean;
}

export async function executeRequestPipeline(
  options: PipelineOptions,
): Promise<HttpResponseData> {
  const {
    repository,
    request,
    collectionId,
    inheritedAuth,
    collectionVariables = [],
    signal,
    enableScripts = true,
    scriptTimeoutMs = 5000,
    maxResponseSizeBytes,
    recordHistory = true,
  } = options;

  let activeEnv = await repository.getActiveEnvironment();
  let globals = await repository.getGlobals();
  const localVars: Record<string, string> = {};
  const consoleLogs: ScriptConsoleEntry[] = [];
  let scriptError: string | undefined;

  // 1. Pre-request script
  if (enableScripts && request.preRequestScript.trim()) {
    const preRes = runScript({
      code: request.preRequestScript,
      environment: varsToRecord(activeEnv?.variables ?? []),
      globals: varsToRecord(globals),
      localVariables: localVars,
      request: {
        method: request.method,
        url: request.url,
        headers: headersToRecord(request.headers),
      },
      timeoutMs: scriptTimeoutMs,
    });

    consoleLogs.push(...preRes.consoleLogs);
    Object.assign(localVars, preRes.localUpdates);

    if (preRes.error) {
      throw new HttpClientError(
        `Pre-request script failed: ${preRes.error}`,
        'PRE_REQUEST_SCRIPT_ERROR',
      );
    }
    if (
      Object.keys(preRes.environmentUpdates).length > 0 ||
      Object.keys(preRes.globalUpdates).length > 0
    ) {
      await repository.applyVariableMutations({
        environmentUpdates: preRes.environmentUpdates,
        globalUpdates: preRes.globalUpdates,
      });
      activeEnv = await repository.getActiveEnvironment();
      globals = await repository.getGlobals();
    }
  }

  // 2. Resolve variables
  const scopes: VariableScopes = {
    globals,
    collection: collectionVariables,
    environment: activeEnv?.variables ?? [],
    local: localVars,
  };
  const { request: resolvedRequest, unresolved } = resolveRequestVariables(request, scopes);
  const unresolvedSet = new Set(unresolved);
  const effectiveInheritedAuth = inheritedAuth
    ? resolveAuthVariables(inheritedAuth, scopes, unresolvedSet)
    : undefined;
  const resolvedAuth = resolveEffectiveAuth(resolvedRequest.auth, effectiveInheritedAuth);
  resolvedRequest.auth = resolvedAuth;

  // 3. Load CookieJar and execute HTTP
  const storedCookies = await repository.listCookies();
  const cookieJar = new CookieJar(storedCookies);

  const startedAt = new Date().toISOString();
  let response: HttpResponseData;
  try {
    response = await executeHttpRequest({
      request: resolvedRequest,
      inheritedAuth: effectiveInheritedAuth,
      cookieJar,
      signal,
      maxResponseSizeBytes,
      unresolvedVariables: Array.from(unresolvedSet),
    });
  } catch (err) {
    if (recordHistory) {
      await repository.appendHistory({
        id: crypto.randomUUID(),
        timestamp: startedAt,
        method: request.method,
        url: request.url,
        resolvedUrl: resolvedRequest.url,
        durationMs: 0,
        responseSizeBytes: 0,
        error: err instanceof Error ? err.message : String(err),
        request: structuredClone(request),
        collectionId,
        requestId: request.id,
      });
    }
    throw err;
  }

  // Persist updated cookies
  await repository.saveCookies(cookieJar.toArray());

  // 4. Post-response test script
  if (enableScripts && request.testScript.trim()) {
    const respHeadersObj: Record<string, string> = {};
    for (const h of response.headers) {
      respHeadersObj[h.key] = h.value;
    }

    const postRes = runScript({
      code: request.testScript,
      environment: varsToRecord(activeEnv?.variables ?? []),
      globals: varsToRecord(globals),
      localVariables: localVars,
      request: {
        method: resolvedRequest.method,
        url: response.finalUrl,
        headers: headersToRecord(resolvedRequest.headers),
      },
      response: {
        code: response.statusCode,
        status: response.statusText,
        headers: respHeadersObj,
        bodyText: response.bodyText,
        responseTime: response.timing.totalMs,
        responseSize: response.sizeBytes,
      },
      timeoutMs: scriptTimeoutMs,
    });

    response.testResults = postRes.testResults;
    consoleLogs.push(...postRes.consoleLogs);

    if (postRes.error) {
      scriptError = scriptError
        ? `${scriptError}\nTest script error: ${postRes.error}`
        : `Test script error: ${postRes.error}`;
    } else if (
      Object.keys(postRes.environmentUpdates).length > 0 ||
      Object.keys(postRes.globalUpdates).length > 0
    ) {
      await repository.applyVariableMutations({
        environmentUpdates: postRes.environmentUpdates,
        globalUpdates: postRes.globalUpdates,
      });
    }
  }

  response.consoleLogs = consoleLogs;
  if (scriptError) {
    response.scriptError = scriptError;
  }

  // 5. Record history
  if (recordHistory) {
    await repository.appendHistory({
      id: crypto.randomUUID(),
      timestamp: startedAt,
      method: request.method,
      url: request.url,
      resolvedUrl: response.finalUrl,
      statusCode: response.statusCode,
      statusText: response.statusText,
      durationMs: response.timing.totalMs,
      responseSizeBytes: response.sizeBytes,
      request: structuredClone(request),
      collectionId,
      requestId: request.id,
    });
  }

  return response;
}

function varsToRecord(vars: VariableItem[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of vars) {
    if (v.enabled && v.key) {
      out[v.key] = v.value;
    }
  }
  return out;
}

function headersToRecord(headers: ApiRequest['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers) {
    if (h.enabled && h.key) {
      out[h.key] = h.value;
    }
  }
  return out;
}
