import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'http';
import * as zlib from 'zlib';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { executeHttpRequest } from '../../src/core/http/httpClient';
import { CookieJar } from '../../src/core/http/cookieJar';
import { createDefaultRequest } from '../../src/shared/types';

function startServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

describe('executeHttpRequest', () => {
  let primary: { server: http.Server; baseUrl: string };
  let secondary: { server: http.Server; baseUrl: string };
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localpost-http-'));

    secondary = await startServer(async (req, res) => {
      const body = (await readBody(req)).toString('utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          server: 'secondary',
          method: req.method,
          url: req.url,
          headers: req.headers,
          body,
        }),
      );
    });

    primary = await startServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const bodyBuf = await readBody(req);
      const bodyStr = bodyBuf.toString('utf8');

      if (parsed.pathname === '/echo') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            method: req.method,
            path: parsed.pathname,
            query: Object.fromEntries(parsed.searchParams.entries()),
            headers: req.headers,
            body: bodyStr,
          }),
        );
        return;
      }

      if (parsed.pathname === '/set-cookie') {
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Set-Cookie': ['sid=xyz789; Path=/; HttpOnly'],
        });
        res.end('cookie set');
        return;
      }

      if (parsed.pathname === '/redirect-302') {
        res.writeHead(302, { Location: '/echo?redirected=1' });
        res.end();
        return;
      }

      if (parsed.pathname === '/redirect-307') {
        res.writeHead(307, { Location: '/echo' });
        res.end();
        return;
      }

      if (parsed.pathname === '/redirect-cross-origin') {
        res.writeHead(302, { Location: `${secondary.baseUrl}/landed` });
        res.end();
        return;
      }

      if (parsed.pathname === '/redirect-loop') {
        res.writeHead(302, { Location: '/redirect-loop' });
        res.end();
        return;
      }

      if (parsed.pathname === '/gzip') {
        const compressed = zlib.gzipSync(Buffer.from('{"compressed":"gzip"}'));
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        });
        res.end(compressed);
        return;
      }

      if (parsed.pathname === '/br') {
        const compressed = zlib.brotliCompressSync(Buffer.from('{"compressed":"br"}'));
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'br',
        });
        res.end(compressed);
        return;
      }

      if (parsed.pathname === '/slow') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('finally');
          }
        }, 500);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    });
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((r) => primary.server.close(() => r())),
      new Promise<void>((r) => secondary.server.close(() => r())),
      fs.rm(tmpDir, { recursive: true, force: true }),
    ]);
  });

  it('rejects non-HTTP(S) schemes like file://', async () => {
    const req = createDefaultRequest('1');
    req.url = 'file:///etc/passwd';
    await expect(executeHttpRequest({ request: req })).rejects.toThrow(/http|https/i);
  });

  it('sends POST JSON with bearer auth, query params, and skips disabled headers', async () => {
    const req = createDefaultRequest('2');
    req.method = 'POST';
    req.url = `${primary.baseUrl}/echo#ignored-fragment`;
    req.params = [
      { id: 'q1', key: 'env', value: 'dev', enabled: true },
      { id: 'q2', key: 'skip', value: '1', enabled: false },
    ];
    req.headers = [
      { id: 'h1', key: 'X-Custom', value: 'yes', enabled: true },
      { id: 'h2', key: 'X-Disabled', value: 'no', enabled: false },
    ];
    req.auth = { type: 'bearer', bearer: { token: 'secret-jwt' } };
    req.body.mode = 'raw';
    req.body.rawLanguage = 'json';
    req.body.raw = '{"hello":"localpost"}';

    const res = await executeHttpRequest({ request: req });
    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.bodyText);
    expect(data.method).toBe('POST');
    expect(data.query).toEqual({ env: 'dev' });
    expect(data.headers.authorization).toBe('Bearer secret-jwt');
    expect(data.headers['x-custom']).toBe('yes');
    expect(data.headers['x-disabled']).toBeUndefined();
    expect(data.headers['content-type']).toBe('application/json');
    expect(data.body).toBe('{"hello":"localpost"}');
    expect(res.timing.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('supports multipart formdata with verified local file and blocks unverified imported files', async () => {
    const sampleFile = path.join(tmpDir, 'hello.txt');
    await fs.writeFile(sampleFile, 'file-payload-123', 'utf8');

    const blockedReq = createDefaultRequest('3a');
    blockedReq.method = 'POST';
    blockedReq.url = `${primary.baseUrl}/echo`;
    blockedReq.body.mode = 'formdata';
    blockedReq.body.formdata = [
      {
        id: 'f1',
        key: 'upload',
        value: '',
        enabled: true,
        fieldType: 'file',
        filePath: sampleFile,
        unverifiedFile: true,
      },
    ];
    await expect(executeHttpRequest({ request: blockedReq })).rejects.toThrow(/re-select|unverified/i);

    blockedReq.body.formdata[0].unverifiedFile = false;
    const okRes = await executeHttpRequest({ request: blockedReq });
    const echo = JSON.parse(okRes.bodyText);
    expect(echo.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(echo.body).toContain('filename="hello.txt"');
    expect(echo.body).toContain('file-payload-123');
  });

  it('handles 302 POST->GET, 307 POST preserve, and strips credentials on cross-origin redirect', async () => {
    const req302 = createDefaultRequest('r302');
    req302.method = 'POST';
    req302.url = `${primary.baseUrl}/redirect-302`;
    req302.body.mode = 'raw';
    req302.body.raw = 'payload';
    const res302 = await executeHttpRequest({ request: req302 });
    const d302 = JSON.parse(res302.bodyText);
    expect(d302.method).toBe('GET');
    expect(d302.body).toBe('');
    expect(res302.redirectCount).toBe(1);

    const req307 = createDefaultRequest('r307');
    req307.method = 'POST';
    req307.url = `${primary.baseUrl}/redirect-307`;
    req307.body.mode = 'raw';
    req307.body.raw = 'keep-me';
    const res307 = await executeHttpRequest({ request: req307 });
    const d307 = JSON.parse(res307.bodyText);
    expect(d307.method).toBe('POST');
    expect(d307.body).toBe('keep-me');

    const reqCross = createDefaultRequest('rcross');
    reqCross.url = `${primary.baseUrl}/redirect-cross-origin`;
    reqCross.auth = { type: 'bearer', bearer: { token: 'top-secret' } };
    reqCross.headers = [{ id: 'c1', key: 'Cookie', value: 'manual=1', enabled: true }];
    const resCross = await executeHttpRequest({ request: reqCross });
    const dCross = JSON.parse(resCross.bodyText);
    expect(dCross.server).toBe('secondary');
    expect(dCross.headers.authorization).toBeUndefined();
    expect(dCross.headers.cookie).toBeUndefined();
  });

  it('persists Set-Cookie via CookieJar and decompresses gzip and brotli', async () => {
    const jar = new CookieJar();
    const r1 = createDefaultRequest('c1');
    r1.url = `${primary.baseUrl}/set-cookie`;
    await executeHttpRequest({ request: r1, cookieJar: jar });

    const r2 = createDefaultRequest('c2');
    r2.url = `${primary.baseUrl}/echo`;
    const res2 = await executeHttpRequest({ request: r2, cookieJar: jar });
    expect(JSON.parse(res2.bodyText).headers.cookie).toBe('sid=xyz789');

    const rGzip = createDefaultRequest('gz');
    rGzip.url = `${primary.baseUrl}/gzip`;
    expect(JSON.parse((await executeHttpRequest({ request: rGzip })).bodyText)).toEqual({
      compressed: 'gzip',
    });

    const rBr = createDefaultRequest('br');
    rBr.url = `${primary.baseUrl}/br`;
    expect(JSON.parse((await executeHttpRequest({ request: rBr })).bodyText)).toEqual({
      compressed: 'br',
    });
  });

  it('supports AbortSignal cancellation and request timeout', async () => {
    const req = createDefaultRequest('t1');
    req.url = `${primary.baseUrl}/slow`;
    req.settings.timeoutMs = 80;
    await expect(executeHttpRequest({ request: req })).rejects.toThrow(/timed out/i);

    const ac = new AbortController();
    const reqAbort = createDefaultRequest('t2');
    reqAbort.url = `${primary.baseUrl}/slow`;
    setTimeout(() => ac.abort(), 50);
    await expect(
      executeHttpRequest({ request: reqAbort, signal: ac.signal }),
    ).rejects.toThrow(/cancel|abort/i);
  });
});
