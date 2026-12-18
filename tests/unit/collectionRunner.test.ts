import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'http';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { LocalRepository, MemorySecretStore } from '../../src/core/storage/localRepository';
import { runCollection } from '../../src/core/runner/collectionRunner';
import { createDefaultRequest } from '../../src/shared/types';

describe('collectionRunner', () => {
  let server: http.Server;
  let baseUrl: string;
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localpost-runner-'));
    server = http.createServer((req, res) => {
      if (req.url === '/login') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ token: 'chain-token-99' }));
        return;
      }
      if (req.url === '/me') {
        const auth = req.headers.authorization;
        if (auth === 'Bearer chain-token-99') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ user: 'aman' }));
        } else {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') throw new Error('Expected address');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((r) => server.close(() => r())),
      fs.rm(tmpDir, { recursive: true, force: true }),
    ]);
  });

  it('executes requests sequentially and propagates environment variables set by scripts', async () => {
    const repo = new LocalRepository(tmpDir, new MemorySecretStore());
    await repo.init();

    const env = await repo.createEnvironment('Local');
    env.variables = [{ id: 'e1', key: 'baseUrl', value: baseUrl, enabled: true }];
    await repo.saveEnvironment(env);
    await repo.setActiveEnvironmentId(env.id);

    const col = await repo.createCollection('Auth Flow');
    const loginReq = createDefaultRequest('req-login', 'Login');
    loginReq.url = '{{baseUrl}}/login';
    loginReq.testScript = `
      pm.test('got token', () => {
        const data = pm.response.json();
        pm.expect(data.token).to.equal('chain-token-99');
        pm.environment.set('authToken', data.token);
      });
    `;

    const meReq = createDefaultRequest('req-me', 'Get Profile');
    meReq.url = '{{baseUrl}}/me';
    meReq.auth = { type: 'bearer', bearer: { token: '{{authToken}}' } };
    meReq.testScript = `
      pm.test('authenticated profile', () => {
        pm.expect(pm.response.code).to.equal(200);
        pm.expect(pm.response.json().user).to.equal('aman');
      });
    `;

    await repo.saveRequestToCollection(col.id, loginReq);
    await repo.saveRequestToCollection(col.id, meReq);

    const summary = await runCollection({
      repository: repo,
      collectionId: col.id,
      enableScripts: true,
    });

    expect(summary.totalRequests).toBe(2);
    expect(summary.completedRequests).toBe(2);
    expect(summary.failedRequests).toBe(0);
    expect(summary.totalTests).toBe(2);
    expect(summary.passedTests).toBe(2);
    expect(summary.failedTests).toBe(0);
  });

  it('aborts request before hitting the network when pre-request script throws', async () => {
    const repo = new LocalRepository(tmpDir, new MemorySecretStore());
    await repo.init();

    const col = await repo.createCollection('PreScript Fail Flow');
    const req = createDefaultRequest('req-bad-pre', 'Broken Setup');
    req.url = `${baseUrl}/login`;
    req.preRequestScript = `throw new Error('missing signing key');`;
    await repo.saveRequestToCollection(col.id, req);

    const summary = await runCollection({
      repository: repo,
      collectionId: col.id,
      enableScripts: true,
    });

    expect(summary.failedRequests).toBe(1);
    expect(summary.results[0].statusCode).toBeUndefined();
    expect(summary.results[0].error).toContain('missing signing key');
  });

  it('respects folder auth=none override while sibling inherit folder still receives collection auth', async () => {
    const repo = new LocalRepository(tmpDir, new MemorySecretStore());
    await repo.init();

    const col = await repo.createCollection('Folder Auth Runner');
    await repo.updateCollectionSettings(col.id, {
      auth: { type: 'bearer', bearer: { token: 'chain-token-99' } },
      variables: [],
    });

    const noAuthFolder = await repo.createFolder(col.id, 'NoAuth');
    await repo.updateFolderAuth(col.id, noAuthFolder.id, { type: 'none' });
    const inheritFolder = await repo.createFolder(col.id, 'Inherit');

    const reqNoAuth = createDefaultRequest('runner-noauth', 'Unauth Me');
    reqNoAuth.url = `${baseUrl}/me`;
    reqNoAuth.auth = { type: 'inherit' };

    const reqInherit = createDefaultRequest('runner-inherit', 'Auth Me');
    reqInherit.url = `${baseUrl}/me`;
    reqInherit.auth = { type: 'inherit' };

    await repo.saveRequestToCollection(col.id, reqNoAuth, noAuthFolder.id);
    await repo.saveRequestToCollection(col.id, reqInherit, inheritFolder.id);

    const summary = await runCollection({
      repository: repo,
      collectionId: col.id,
      enableScripts: false,
    });

    expect(summary.results).toHaveLength(2);
    expect(summary.results[0].statusCode).toBe(401);
    expect(summary.results[1].statusCode).toBe(200);
  });

  it('captures responseBodyPreview/headers and supports filterRequestIds to re-run failed requests only', async () => {
    const repo = new LocalRepository(tmpDir, new MemorySecretStore());
    await repo.init();

    const col = await repo.createCollection('Filter Runner');
    const okReq = createDefaultRequest('f-ok', 'Login');
    okReq.url = `${baseUrl}/login`;
    const failReq = createDefaultRequest('f-fail', 'Unauthorized');
    failReq.url = `${baseUrl}/me`;
    failReq.testScript = `pm.test('is 200', () => pm.expect(pm.response.code).to.equal(200));`;

    await repo.saveRequestToCollection(col.id, okReq);
    await repo.saveRequestToCollection(col.id, failReq);

    const fullRun = await runCollection({
      repository: repo,
      collectionId: col.id,
      enableScripts: true,
    });
    expect(fullRun.results).toHaveLength(2);
    expect(fullRun.results[0].responseBodyPreview).toContain('chain-token-99');
    expect(fullRun.results[0].responseHeaders?.length).toBeGreaterThan(0);
    expect(fullRun.results[1].failedTests).toBe(1);

    const rerun = await runCollection({
      repository: repo,
      collectionId: col.id,
      enableScripts: true,
      filterRequestIds: [failReq.id],
    });
    expect(rerun.totalRequests).toBe(1);
    expect(rerun.results.map((r) => r.requestId)).toEqual([failReq.id]);
  });
});
