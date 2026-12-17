import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  ApiRequest,
  AuthConfig,
  HttpMethod,
  HttpResponseData,
  HttpTiming,
  ParsedResponseCookie,
  RawBodyLanguage,
  ResponseHeader,
} from '../../shared/types';
import { CookieJar } from './cookieJar';
import { applyPathParamsToUrl } from './urlParams';

export interface ExecuteRequestOptions {
  request: ApiRequest;
  inheritedAuth?: AuthConfig;
  cookieJar?: CookieJar;
  signal?: AbortSignal;
  maxResponseSizeBytes?: number;
  unresolvedVariables?: string[];
}

export class HttpClientError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly canDisableSslVerify = false,
  ) {
    super(message);
    this.name = 'HttpClientError';
  }
}

const DEFAULT_MAX_RESPONSE_BYTES = 50 * 1024 * 1024; // 50 MB
const LARGE_BODY_THRESHOLD = 5 * 1024 * 1024; // 5 MB

const RAW_LANGUAGE_CONTENT_TYPE: Record<RawBodyLanguage, string> = {
  json: 'application/json',
  text: 'text/plain',
  xml: 'application/xml',
  html: 'text/html',
  javascript: 'application/javascript',
};

export function resolveEffectiveAuth(
  requestAuth: AuthConfig,
  inheritedAuth?: AuthConfig,
): AuthConfig {
  if (requestAuth.type === 'inherit') {
    return inheritedAuth && inheritedAuth.type !== 'inherit'
      ? inheritedAuth
      : { type: 'none' };
  }
  return requestAuth;
}

export async function executeHttpRequest(
  options: ExecuteRequestOptions,
): Promise<HttpResponseData> {
  const {
    request,
    inheritedAuth,
    cookieJar,
    signal,
    maxResponseSizeBytes = DEFAULT_MAX_RESPONSE_BYTES,
    unresolvedVariables = [],
  } = options;

  if (signal?.aborted) {
    throw new HttpClientError('Request cancelled', 'ABORTED');
  }

  // Build initial URL with path params and query params
  const rawUrlWithPath = applyPathParamsToUrl(request.url.trim(), request.pathParams);
  let targetUrl = parseAndValidateHttpUrl(rawUrlWithPath);

  // Merge enabled query params cleanly (URL already synced in UI, but keep authoritative if params exist)
  const enabledParams = request.params.filter((p) => p.enabled && p.key.length > 0);
  if (enabledParams.length > 0) {
    targetUrl.search = '';
    for (const p of enabledParams) {
      targetUrl.searchParams.append(p.key, p.value);
    }
  }

  // Strip fragment per RFC 9110
  targetUrl.hash = '';

  // Build headers map (case-insensitive tracking)
  const headersMap = new Map<string, { key: string; value: string }>();
  const setHeader = (key: string, value: string, overwrite = true): void => {
    const lower = key.toLowerCase();
    if (!overwrite && headersMap.has(lower)) return;
    headersMap.set(lower, { key, value });
  };
  const hasHeader = (key: string): boolean => headersMap.has(key.toLowerCase());
  const deleteHeader = (key: string): void => {
    headersMap.delete(key.toLowerCase());
  };

  for (const h of request.headers) {
    if (!h.enabled || !h.key.trim()) continue;
    setHeader(h.key.trim(), h.value);
  }

  // Apply effective auth
  const auth = resolveEffectiveAuth(request.auth, inheritedAuth);
  if (auth.type === 'bearer' && auth.bearer?.token) {
    setHeader('Authorization', `Bearer ${auth.bearer.token}`, false);
  } else if (auth.type === 'basic' && auth.basic) {
    const encoded = Buffer.from(
      `${auth.basic.username ?? ''}:${auth.basic.password ?? ''}`,
      'utf8',
    ).toString('base64');
    setHeader('Authorization', `Basic ${encoded}`, false);
  } else if (auth.type === 'apikey' && auth.apikey?.key) {
    if (auth.apikey.in === 'query') {
      targetUrl.searchParams.append(auth.apikey.key, auth.apikey.value ?? '');
    } else {
      setHeader(auth.apikey.key, auth.apikey.value ?? '', false);
    }
  }

  // Build request body
  let method: HttpMethod = request.method;
  let bodyBuffer = await buildRequestBody(request, setHeader, hasHeader);

  // Default helpful headers
  setHeader('User-Agent', 'LocalPost/0.1.0', false);
  setHeader('Accept', '*/*', false);
  setHeader('Accept-Encoding', 'gzip, deflate, br', false);

  const manualCookieHeader = hasHeader('cookie');

  let redirectCount = 0;
  const maxRedirects = request.settings.followRedirects
    ? Math.max(0, request.settings.maxRedirects ?? 10)
    : 0;
  let collectedCookies: ParsedResponseCookie[] = [];

  const overallStart = performance.now();

  while (true) {
    // Attach cookies from CookieJar unless user explicitly set a manual Cookie header
    const hopHeaders = new Map(headersMap);
    if (cookieJar && !hopHeaders.has('cookie')) {
      const jarHeader = cookieJar.getCookieHeader(targetUrl.toString());
      if (jarHeader) {
        hopHeaders.set('cookie', { key: 'Cookie', value: jarHeader });
      }
    }

    if (bodyBuffer && bodyBuffer.length > 0 && !hopHeaders.has('content-length')) {
      hopHeaders.set('content-length', {
        key: 'Content-Length',
        value: String(bodyBuffer.length),
      });
    }

    const sentHeaders: ResponseHeader[] = Array.from(hopHeaders.values());
    const hopResult = await performSingleHop({
      url: targetUrl,
      method,
      headers: sentHeaders,
      body: bodyBuffer,
      timeoutMs: request.settings.timeoutMs || 30000,
      verifySsl: request.settings.verifySsl !== false,
      signal,
      maxResponseSizeBytes,
    });

    // Collect & store Set-Cookie at every hop
    const setCookies = hopResult.rawSetCookies;
    if (setCookies.length > 0) {
      if (cookieJar) {
        collectedCookies = cookieJar.mergeSetCookies(setCookies, targetUrl.toString());
      } else {
        const tempJar = new CookieJar();
        collectedCookies = tempJar.mergeSetCookies(setCookies, targetUrl.toString());
      }
    }

    // Check redirect
    const isRedirect =
      [301, 302, 303, 307, 308].includes(hopResult.statusCode) &&
      hopResult.locationHeader;

    if (isRedirect && request.settings.followRedirects) {
      if (redirectCount >= maxRedirects) {
        throw new HttpClientError(
          `Maximum redirects (${maxRedirects}) exceeded`,
          'MAX_REDIRECTS',
        );
      }

      const prevOrigin = targetUrl.origin;
      const nextUrl = parseAndValidateHttpUrl(
        new URL(hopResult.locationHeader!, targetUrl).toString(),
      );
      nextUrl.hash = '';

      // Strip sensitive headers on cross-origin redirect
      if (nextUrl.origin !== prevOrigin) {
        deleteHeader('authorization');
        deleteHeader('proxy-authorization');
        if (manualCookieHeader) {
          deleteHeader('cookie');
        }
      }

      // Apply HTTP redirect method/body rules
      if (
        (hopResult.statusCode === 301 || hopResult.statusCode === 302) &&
        method === 'POST'
      ) {
        method = 'GET';
        bodyBuffer = undefined;
        deleteHeader('content-length');
        deleteHeader('content-type');
      } else if (
        hopResult.statusCode === 303 &&
        method !== 'GET' &&
        method !== 'HEAD'
      ) {
        method = 'GET';
        bodyBuffer = undefined;
        deleteHeader('content-length');
        deleteHeader('content-type');
      }

      targetUrl = nextUrl;
      redirectCount++;
      continue;
    }

    // Final response: decompress and format
    const contentEncoding = (
      hopResult.headers.find((h) => h.key.toLowerCase() === 'content-encoding')?.value ?? ''
    )
      .trim()
      .toLowerCase();

    const decodedBuffer = await decompressBuffer(hopResult.rawBody, contentEncoding);
    const contentType =
      hopResult.headers.find((h) => h.key.toLowerCase() === 'content-type')?.value ?? '';
    const isBinary = detectBinary(contentType, decodedBuffer);
    const isLargeBody = decodedBuffer.length > LARGE_BODY_THRESHOLD;

    const totalMs = Math.max(0, Math.round(performance.now() - overallStart));
    const timing: HttpTiming = {
      ...hopResult.timing,
      totalMs,
    };

    const bodyText = isBinary
      ? ''
      : decodedBuffer.toString('utf8');
    const bodyBase64 =
      isBinary || contentType.toLowerCase().startsWith('image/')
        ? decodedBuffer.toString('base64')
        : undefined;

    return {
      statusCode: hopResult.statusCode,
      statusText: hopResult.statusText,
      headers: hopResult.headers,
      cookies: collectedCookies,
      bodyText,
      bodyBase64,
      contentType,
      isBinary,
      isLargeBody,
      sizeBytes: decodedBuffer.length,
      headerSizeBytes: hopResult.headerSizeBytes,
      timing,
      finalUrl: targetUrl.toString(),
      redirectCount,
      unresolvedVariables,
      testResults: [],
      consoleLogs: [],
      sentHeaders,
    };
  }
}

function parseAndValidateHttpUrl(raw: string): URL {
  if (!raw) {
    throw new HttpClientError('Request URL is empty', 'INVALID_URL');
  }
  let candidate = raw;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `http://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new HttpClientError(`Invalid URL: "${raw}"`, 'INVALID_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpClientError(
      `Unsupported URL protocol "${parsed.protocol}". Only http: and https: are allowed.`,
      'UNSUPPORTED_PROTOCOL',
    );
  }
  return parsed;
}

async function buildRequestBody(
  request: ApiRequest,
  setHeader: (key: string, value: string, overwrite?: boolean) => void,
  hasHeader: (key: string) => boolean,
): Promise<Buffer | undefined> {
  const { body } = request;
  if (body.mode === 'none') return undefined;

  if (body.mode === 'raw') {
    if (!body.raw) return undefined;
    const defaultCt = RAW_LANGUAGE_CONTENT_TYPE[body.rawLanguage] ?? 'text/plain';
    if (!hasHeader('content-type')) {
      setHeader('Content-Type', defaultCt);
    }
    return Buffer.from(body.raw, 'utf8');
  }

  if (body.mode === 'urlencoded') {
    const params = new URLSearchParams();
    for (const item of body.urlencoded) {
      if (item.enabled && item.key) {
        params.append(item.key, item.value);
      }
    }
    if (!hasHeader('content-type')) {
      setHeader('Content-Type', 'application/x-www-form-urlencoded');
    }
    return Buffer.from(params.toString(), 'utf8');
  }

  if (body.mode === 'graphql') {
    let parsedVariables: unknown = undefined;
    if (body.graphql.variables && body.graphql.variables.trim()) {
      try {
        parsedVariables = JSON.parse(body.graphql.variables);
      } catch {
        throw new HttpClientError(
          'GraphQL variables must be valid JSON',
          'INVALID_GRAPHQL_VARIABLES',
        );
      }
    }
    if (!hasHeader('content-type')) {
      setHeader('Content-Type', 'application/json');
    }
    return Buffer.from(
      JSON.stringify({
        query: body.graphql.query,
        ...(parsedVariables !== undefined ? { variables: parsedVariables } : {}),
      }),
      'utf8',
    );
  }

  if (body.mode === 'binary') {
    if (!body.binaryFilePath) return undefined;
    if (body.binaryUnverifiedFile) {
      throw new HttpClientError(
        `Imported binary file "${body.binaryFilePath}" is unverified. Please re-select the file using the file picker before sending.`,
        'UNVERIFIED_FILE',
      );
    }
    const content = await readLocalFileSafe(body.binaryFilePath);
    if (!hasHeader('content-type')) {
      setHeader('Content-Type', 'application/octet-stream');
    }
    return content;
  }

  if (body.mode === 'formdata') {
    const boundary = `----LocalPostBoundary${crypto.randomBytes(12).toString('hex')}`;
    const chunks: Buffer[] = [];

    for (const item of body.formdata) {
      if (!item.enabled || !item.key) continue;
      if (item.fieldType === 'file') {
        if (!item.filePath) continue;
        if (item.unverifiedFile) {
          throw new HttpClientError(
            `Imported file "${item.filePath}" in field "${item.key}" is unverified. Please re-select the file using the file picker before sending.`,
            'UNVERIFIED_FILE',
          );
        }
        const fileData = await readLocalFileSafe(item.filePath);
        const filename = path.basename(item.filePath).replace(/"/g, '\\"');
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapeQuotes(item.key)}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
            'utf8',
          ),
        );
        chunks.push(fileData);
        chunks.push(Buffer.from('\r\n', 'utf8'));
      } else {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapeQuotes(item.key)}"\r\n\r\n${item.value}\r\n`,
            'utf8',
          ),
        );
      }
    }

    chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
    setHeader('Content-Type', `multipart/form-data; boundary=${boundary}`, true);
    return Buffer.concat(chunks);
  }

  return undefined;
}

async function readLocalFileSafe(filePath: string): Promise<Buffer> {
  try {
    return await fs.readFile(filePath);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new HttpClientError(`Failed to read local file "${filePath}": ${msg}`, 'FILE_READ_ERROR');
  }
}

interface HopInput {
  url: URL;
  method: HttpMethod;
  headers: ResponseHeader[];
  body?: Buffer;
  timeoutMs: number;
  verifySsl: boolean;
  signal?: AbortSignal;
  maxResponseSizeBytes: number;
}

interface HopOutput {
  statusCode: number;
  statusText: string;
  headers: ResponseHeader[];
  rawSetCookies: string[];
  locationHeader?: string;
  rawBody: Buffer;
  headerSizeBytes: number;
  timing: HttpTiming;
}

function performSingleHop(input: HopInput): Promise<HopOutput> {
  return new Promise((resolve, reject) => {
    const isHttps = input.url.protocol === 'https:';
    const transport = isHttps ? https : http;

    const headerObj: Record<string, string> = {};
    for (const h of input.headers) {
      headerObj[h.key] = h.value;
    }

    const startTime = performance.now();
    let dnsTime = startTime;
    let tcpTime = startTime;
    let tlsTime = startTime;
    let firstByteTime = startTime;
    let settled = false;

    const finishError = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const reqOptions: https.RequestOptions = {
      protocol: input.url.protocol,
      hostname: input.url.hostname,
      port: input.url.port || (isHttps ? 443 : 80),
      path: `${input.url.pathname}${input.url.search}`,
      method: input.method,
      headers: headerObj,
      rejectUnauthorized: input.verifySsl,
    };

    const req = transport.request(reqOptions, (res) => {
      firstByteTime = performance.now();
      const chunks: Buffer[] = [];
      let receivedBytes = 0;

      res.on('data', (chunk: Buffer) => {
        receivedBytes += chunk.length;
        if (receivedBytes > input.maxResponseSizeBytes) {
          req.destroy();
          finishError(
            new HttpClientError(
              `Response exceeded maximum size limit (${Math.round(input.maxResponseSizeBytes / (1024 * 1024))} MB)`,
              'RESPONSE_TOO_LARGE',
            ),
          );
          return;
        }
        chunks.push(chunk);
      });

      res.on('end', () => {
        if (settled) return;
        settled = true;
        cleanup();
        const endTime = performance.now();

        const headers: ResponseHeader[] = [];
        const rawSetCookies: string[] = [];
        let locationHeader: string | undefined;
        let headerSizeBytes = 0;

        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          const key = res.rawHeaders[i];
          const value = res.rawHeaders[i + 1] ?? '';
          headers.push({ key, value });
          headerSizeBytes += Buffer.byteLength(`${key}: ${value}\r\n`);
          const lower = key.toLowerCase();
          if (lower === 'set-cookie') {
            rawSetCookies.push(value);
          } else if (lower === 'location' && !locationHeader) {
            locationHeader = value;
          }
        }

        const dnsMs = Math.max(0, Math.round(dnsTime - startTime));
        const tcpMs = Math.max(0, Math.round(tcpTime - dnsTime));
        const tlsMs = isHttps ? Math.max(0, Math.round(tlsTime - tcpTime)) : 0;
        const handshakeEnd = isHttps ? tlsTime : tcpTime;
        const firstByteMs = Math.max(0, Math.round(firstByteTime - handshakeEnd));
        const downloadMs = Math.max(0, Math.round(endTime - firstByteTime));

        resolve({
          statusCode: res.statusCode ?? 0,
          statusText: res.statusMessage ?? '',
          headers,
          rawSetCookies,
          locationHeader,
          rawBody: Buffer.concat(chunks),
          headerSizeBytes,
          timing: {
            dnsMs,
            tcpMs,
            tlsMs,
            firstByteMs,
            downloadMs,
            totalMs: Math.max(0, Math.round(endTime - startTime)),
          },
        });
      });

      res.on('error', (err) => {
        finishError(normalizeNetworkError(err));
      });
    });

    let attachedSocket: import('net').Socket | undefined;
    const onLookup = (): void => {
      dnsTime = performance.now();
    };
    const onConnect = (): void => {
      tcpTime = performance.now();
      if (!isHttps) tlsTime = tcpTime;
    };
    const onSecureConnect = (): void => {
      tlsTime = performance.now();
    };

    req.on('socket', (socket) => {
      attachedSocket = socket;
      socket.once('lookup', onLookup);
      socket.once('connect', onConnect);
      socket.once('secureConnect', onSecureConnect);
    });

    req.on('error', (err) => {
      finishError(normalizeNetworkError(err));
    });

    const timeoutTimer = setTimeout(() => {
      req.destroy();
      finishError(
        new HttpClientError(
          `Request timed out after ${input.timeoutMs} ms`,
          'ETIMEDOUT',
        ),
      );
    }, input.timeoutMs);

    const onAbort = (): void => {
      req.destroy();
      finishError(new HttpClientError('Request cancelled by user', 'ABORTED'));
    };

    if (input.signal) {
      input.signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = (): void => {
      clearTimeout(timeoutTimer);
      if (input.signal) {
        input.signal.removeEventListener('abort', onAbort);
      }
      if (attachedSocket) {
        attachedSocket.removeListener('lookup', onLookup);
        attachedSocket.removeListener('connect', onConnect);
        attachedSocket.removeListener('secureConnect', onSecureConnect);
      }
    };

    if (input.body && input.body.length > 0) {
      req.write(input.body);
    }
    req.end();
  });
}

function normalizeNetworkError(err: Error & { code?: string }): HttpClientError {
  const code = err.code;
  const sslCodes = new Set([
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'CERT_HAS_EXPIRED',
    'ERR_TLS_CERT_ALTNAME_INVALID',
  ]);
  if (code && sslCodes.has(code)) {
    return new HttpClientError(
      `SSL certificate verification failed (${code}): ${err.message}. You can disable "Verify SSL" in Request Settings for local self-signed servers.`,
      code,
      true,
    );
  }
  if (code === 'ECONNREFUSED') {
    return new HttpClientError(
      `Connection refused (${err.message}). Make sure the target server is running.`,
      code,
    );
  }
  if (code === 'ENOTFOUND') {
    return new HttpClientError(`Could not resolve host (${err.message}).`, code);
  }
  return new HttpClientError(err.message || 'Network request failed', code);
}

function decompressBuffer(raw: Buffer, encoding: string): Promise<Buffer> {
  if (!raw.length || !encoding || encoding === 'identity') {
    return Promise.resolve(raw);
  }
  return new Promise((resolve) => {
    const done = (err: Error | null, result: Buffer): void => {
      // Fallback to raw bytes if server sent invalid compression header
      resolve(err ? raw : result);
    };
    if (encoding.includes('gzip')) {
      zlib.gunzip(raw, done);
    } else if (encoding.includes('br')) {
      zlib.brotliDecompress(raw, done);
    } else if (encoding.includes('deflate')) {
      zlib.inflate(raw, (err, res) => {
        if (!err) return resolve(res);
        zlib.inflateRaw(raw, done);
      });
    } else {
      resolve(raw);
    }
  });
}

function detectBinary(contentType: string, buf: Buffer): boolean {
  const lower = contentType.toLowerCase();
  if (
    lower.includes('json') ||
    lower.includes('text/') ||
    lower.includes('xml') ||
    lower.includes('javascript') ||
    lower.includes('html') ||
    lower.includes('svg') ||
    lower.includes('x-www-form-urlencoded')
  ) {
    return false;
  }
  if (
    lower.startsWith('image/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('video/') ||
    lower.includes('pdf') ||
    lower.includes('octet-stream') ||
    lower.includes('zip')
  ) {
    return true;
  }
  // Heuristic null-byte check on first 512 bytes
  const sampleLen = Math.min(buf.length, 512);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function escapeQuotes(str: string): string {
  return str.replace(/"/g, '\\"');
}
