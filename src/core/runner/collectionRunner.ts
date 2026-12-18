import * as crypto from 'crypto';
import {
  ApiRequest,
  AuthConfig,
  Collection,
  CollectionItem,
  CollectionRunItemResult,
  CollectionRunSummary,
} from '../../shared/types';
import { LocalRepository } from '../storage/localRepository';
import { executeRequestPipeline } from './requestPipeline';

export interface CollectionRunOptions {
  repository: LocalRepository;
  collectionId: string;
  folderId?: string;
  delayMs?: number;
  enableScripts?: boolean;
  scriptTimeoutMs?: number;
  maxResponseSizeBytes?: number;
  filterRequestIds?: string[];
  signal?: AbortSignal;
  onProgress?: (summary: CollectionRunSummary) => void;
}

interface FlattenedRequest {
  request: ApiRequest;
  folderId?: string;
  folderPath: string[];
  inheritedAuth: AuthConfig;
}

const MAX_RUNNER_PREVIEW_CHARS = 200_000;

export function collectRequestsForRun(
  collection: Collection,
  folderId?: string,
): { items: FlattenedRequest[]; folderName?: string } {
  const baseAuth: AuthConfig =
    collection.auth && collection.auth.type !== 'inherit'
      ? collection.auth
      : { type: 'none' };

  const flatten = (
    nodes: CollectionItem[],
    currentFolderId: string | undefined,
    folderPath: string[],
    auth: AuthConfig,
  ): FlattenedRequest[] => {
    const acc: FlattenedRequest[] = [];
    for (const node of nodes) {
      if (node.type === 'request') {
        acc.push({
          request: node.request,
          folderId: currentFolderId,
          folderPath,
          inheritedAuth: auth,
        });
      } else {
        const nextAuth =
          node.auth && node.auth.type !== 'inherit' ? node.auth : auth;
        acc.push(...flatten(node.items, node.id, [...folderPath, node.name], nextAuth));
      }
    }
    return acc;
  };

  if (!folderId) {
    return { items: flatten(collection.items, undefined, [], baseAuth) };
  }

  const findFolder = (
    nodes: CollectionItem[],
    prefix: string[],
    auth: AuthConfig,
  ): { items: FlattenedRequest[]; folderName: string } | undefined => {
    for (const node of nodes) {
      if (node.type === 'folder') {
        const nextAuth =
          node.auth && node.auth.type !== 'inherit' ? node.auth : auth;
        if (node.id === folderId) {
          return {
            folderName: node.name,
            items: flatten(node.items, node.id, [...prefix, node.name], nextAuth),
          };
        }
        const nested = findFolder(node.items, [...prefix, node.name], nextAuth);
        if (nested) return nested;
      }
    }
    return undefined;
  };

  const found = findFolder(collection.items, [], baseAuth);
  if (!found) {
    throw new Error(`Folder ${folderId} not found in collection ${collection.name}`);
  }
  return found;
}

export async function runCollection(
  options: CollectionRunOptions,
): Promise<CollectionRunSummary> {
  const collection = await options.repository.getCollection(options.collectionId);
  if (!collection) {
    throw new Error(`Collection ${options.collectionId} not found`);
  }

  const collected = collectRequestsForRun(collection, options.folderId);
  const filterSet =
    options.filterRequestIds && options.filterRequestIds.length > 0
      ? new Set(options.filterRequestIds)
      : undefined;
  const items = filterSet
    ? collected.items.filter((entry) => filterSet.has(entry.request.id))
    : collected.items;
  const folderName = collected.folderName;

  const summary: CollectionRunSummary = {
    runId: crypto.randomUUID(),
    collectionId: collection.id,
    collectionName: collection.name,
    folderName,
    startedAt: new Date().toISOString(),
    totalRequests: items.length,
    completedRequests: 0,
    failedRequests: 0,
    totalTests: 0,
    passedTests: 0,
    failedTests: 0,
    aborted: false,
    results: [],
  };

  options.onProgress?.(structuredClone(summary));

  for (let i = 0; i < items.length; i++) {
    if (options.signal?.aborted) {
      summary.aborted = true;
      break;
    }

    const entry = items[i];
    const started = performance.now();

    let itemResult: CollectionRunItemResult;
    try {
      const res = await executeRequestPipeline({
        repository: options.repository,
        request: entry.request,
        collectionId: collection.id,
        inheritedAuth: entry.inheritedAuth,
        collectionVariables: collection.variables,
        signal: options.signal,
        enableScripts: options.enableScripts,
        scriptTimeoutMs: options.scriptTimeoutMs,
        maxResponseSizeBytes: options.maxResponseSizeBytes,
        recordHistory: true,
      });

      const passedTests = res.testResults.filter((t) => t.passed).length;
      const failedTests = res.testResults.filter((t) => !t.passed).length;
      const bodyPreview = res.isBinary
        ? `[Binary response: ${res.contentType || 'application/octet-stream'}, ${res.sizeBytes} bytes]`
        : res.bodyText.length > MAX_RUNNER_PREVIEW_CHARS
          ? `${res.bodyText.slice(0, MAX_RUNNER_PREVIEW_CHARS)}\n... (truncated)`
          : res.bodyText;

      itemResult = {
        requestId: entry.request.id,
        requestName: entry.request.name,
        folderId: entry.folderId,
        folderPath: entry.folderPath,
        method: entry.request.method,
        url: res.finalUrl,
        statusCode: res.statusCode,
        statusText: res.statusText,
        durationMs: res.timing.totalMs,
        sizeBytes: res.sizeBytes,
        passedTests,
        failedTests,
        testResults: res.testResults,
        error: res.scriptError,
        responseBodyPreview: bodyPreview,
        responseContentType: res.contentType,
        responseHeaders: res.headers,
        sentHeaders: res.sentHeaders,
        consoleLogs: res.consoleLogs,
      };
      summary.totalTests += res.testResults.length;
      summary.passedTests += passedTests;
      summary.failedTests += failedTests;
      if (failedTests > 0 || res.scriptError) {
        summary.failedRequests++;
      }
    } catch (err: unknown) {
      if (options.signal?.aborted) {
        summary.aborted = true;
        break;
      }
      itemResult = {
        requestId: entry.request.id,
        requestName: entry.request.name,
        folderId: entry.folderId,
        folderPath: entry.folderPath,
        method: entry.request.method,
        url: entry.request.url,
        durationMs: Math.max(0, Math.round(performance.now() - started)),
        sizeBytes: 0,
        passedTests: 0,
        failedTests: 0,
        testResults: [],
        error: err instanceof Error ? err.message : String(err),
      };
      summary.failedRequests++;
    }

    summary.completedRequests++;
    summary.results.push(itemResult);
    options.onProgress?.(structuredClone(summary));

    if (options.delayMs && options.delayMs > 0 && i < items.length - 1) {
      await delayWithAbort(options.delayMs, options.signal);
    }
  }

  summary.finishedAt = new Date().toISOString();
  options.onProgress?.(structuredClone(summary));
  return summary;
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
