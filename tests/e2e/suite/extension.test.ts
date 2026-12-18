import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { LocalPostExtensionApi } from '../../../src/extension';
import { createDefaultRequest } from '../../../src/shared/types';
import { executeRequestPipeline } from '../../../src/core/runner/requestPipeline';

describe('LocalPost VS Code Extension E2E', () => {
  let api: LocalPostExtensionApi;
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/api/ping') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'lp_e2e=ok; Path=/',
        });
        res.end(
          JSON.stringify({
            ok: true,
            auth: req.headers.authorization || null,
            cookie: req.headers.cookie || null,
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') throw new Error('No address');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const ext = vscode.extensions.getExtension<LocalPostExtensionApi>('amanrwt99.localpost');
    assert.ok(ext, 'Expected extension amanrwt99.localpost to be installed');
    api = await ext.activate();
    assert.ok(api, 'Expected extension to return API');
  });

  after(async () => {
    api?.getPanelManager().dispose();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it('registers all core LocalPost commands and initializes local .localpost storage', async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const cmd of [
      'localpost.newRequest',
      'localpost.newCollection',
      'localpost.importCurl',
      'localpost.copyAsCurl',
      'localpost.importPostman',
      'localpost.manageEnvironments',
      'localpost.manageCookies',
      'localpost.runCollection',
      'localpost.editCollectionSettings',
      'localpost.searchRequests',
      'localpost.switchEnvironment',
    ]) {
      assert.ok(commands.includes(cmd), `Expected command ${cmd} to be registered`);
    }

    const repo = api.getRepository();
    const gitignore = await fs.readFile(path.join(repo.getRootDir(), '.gitignore'), 'utf8');
    assert.ok(gitignore.includes('history.json'));
    assert.ok(gitignore.includes('cookies.json'));
  });

  it('stores secret environment variables in VS Code SecretStorage, executes request, and records history', async () => {
    const repo = api.getRepository();
    const env = await repo.createEnvironment('E2E Local');
    env.variables = [
      { id: 'v1', key: 'baseUrl', value: baseUrl, enabled: true, secret: false },
      { id: 'v2', key: 'apiToken', value: 'e2e-secret-token', enabled: true, secret: true },
    ];
    await repo.saveEnvironment(env);
    await repo.setActiveEnvironmentId(env.id);

    // Confirm secret is blanked on disk
    const envDisk = await fs.readFile(
      path.join(repo.getRootDir(), 'environments', `${env.id}.json`),
      'utf8',
    );
    assert.ok(!envDisk.includes('e2e-secret-token'), 'Secret value must not exist in plaintext JSON');

    // Execute request using {{baseUrl}} and {{apiToken}}
    const col = await repo.createCollection('E2E Collection');
    const req = createDefaultRequest('e2e-req-1', 'Ping');
    req.url = '{{baseUrl}}/api/ping';
    req.auth = { type: 'bearer', bearer: { token: '{{apiToken}}' } };
    req.testScript = `
      pm.test('status 200', () => pm.expect(pm.response.code).to.equal(200));
      pm.environment.set('lastPingOk', String(pm.response.json().ok));
    `;
    await repo.saveRequestToCollection(col.id, req);

    const response = await executeRequestPipeline({
      repository: repo,
      request: req,
      collectionId: col.id,
      enableScripts: true,
    });

    assert.strictEqual(response.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(response.bodyText), {
      ok: true,
      auth: 'Bearer e2e-secret-token',
      cookie: null,
    });
    assert.strictEqual(response.testResults.length, 1);
    assert.strictEqual(response.testResults[0].passed, true);

    // Script mutation persisted to active environment
    const reloadedEnv = await repo.getEnvironment(env.id);
    assert.strictEqual(
      reloadedEnv?.variables.find((v) => v.key === 'lastPingOk')?.value,
      'true',
    );

    // Cookie persisted locally
    const cookies = await repo.listCookies();
    assert.ok(cookies.some((c) => c.name === 'lp_e2e' && c.value === 'ok'));

    // History recorded locally
    const history = await repo.listHistory();
    assert.ok(history.length >= 1);
    assert.strictEqual(history[0].statusCode, 200);

    // Copy as cURL from saved request copies resolved cURL to VS Code clipboard
    const copiedCurl = await vscode.commands.executeCommand<string>('localpost.copyAsCurl', {
      kind: 'request',
      collectionId: col.id,
      request: req,
    });
    assert.ok(copiedCurl?.includes(`'${baseUrl}/api/ping'`));
    assert.ok(copiedCurl?.includes('Authorization: Bearer e2e-secret-token'));
    const clip = await vscode.env.clipboard.readText();
    assert.strictEqual(clip, copiedCurl);
  });

  it('imports cURL, imports Postman v2.1 JSON, and opens all four Webview panels cleanly', async () => {
    const imported = await vscode.commands.executeCommand<{ method: string; url: string }>(
      'localpost.importCurl',
      `curl -X POST '${baseUrl}/api/ping?from=curl' -H 'X-Test: 1' --data-raw '{"a":1}'`,
    );
    assert.ok(imported);
    assert.strictEqual(imported.method, 'POST');
    assert.strictEqual(imported.url, `${baseUrl}/api/ping?from=curl`);

    // Import Postman JSON file
    const tmpPostman = path.join(os.tmpdir(), `localpost-e2e-${Date.now()}.json`);
    await fs.writeFile(
      tmpPostman,
      JSON.stringify({
        info: {
          name: 'Imported E2E Col',
          schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
        },
        item: [
          {
            name: 'Health',
            request: { method: 'GET', url: { raw: `${baseUrl}/api/ping` } },
          },
        ],
      }),
      'utf8',
    );
    try {
      await vscode.commands.executeCommand('localpost.importPostman', tmpPostman);
      const cols = await api.getRepository().listCollections();
      const importedCol = cols.find((c) => c.name === 'Imported E2E Col');
      assert.ok(importedCol, 'Expected imported Postman collection to be saved locally');

      // Open Environment Editor, Cookie Manager, and Collection Runner Webviews
      await vscode.commands.executeCommand('localpost.manageEnvironments');
      await vscode.commands.executeCommand('localpost.manageCookies');
      await vscode.commands.executeCommand('localpost.runCollection', {
        kind: 'collection',
        collection: importedCol,
      });

      assert.ok(
        api.getPanelManager().getOpenPanelCount() >= 4,
        'Expected Request, Environment, Cookie, and Runner webview panels to be open',
      );
    } finally {
      await fs.rm(tmpPostman, { force: true });
    }
  });

  it('opens Collection Settings panel, isolates secret collection variables, and persists drag-drop moves', async () => {
    const repo = api.getRepository();
    const col = await repo.createCollection('E2E Settings Col');
    const folder = await repo.createFolder(col.id, 'Endpoints');
    const req = createDefaultRequest('e2e-move-req', 'Movable Req');
    req.url = `${baseUrl}/api/ping`;
    await repo.saveRequestToCollection(col.id, req);

    await repo.updateCollectionSettings(col.id, {
      description: 'Configured in E2E',
      auth: { type: 'bearer', bearer: { token: '{{colSecret}}' } },
      variables: [
        { id: 'e2e-cv-1', key: 'colSecret', value: 'e2e-col-secret-val', enabled: true, secret: true },
      ],
    });

    const colDisk = await fs.readFile(
      path.join(repo.getRootDir(), 'collections', `${col.id}.json`),
      'utf8',
    );
    assert.ok(!colDisk.includes('e2e-col-secret-val'), 'Collection secret must not exist in plaintext JSON');

    const hydrated = await repo.getCollection(col.id);
    assert.strictEqual(
      hydrated?.variables.find((v) => v.key === 'colSecret')?.value,
      'e2e-col-secret-val',
    );

    const moved = await repo.moveCollectionItem(
      { collectionId: col.id, itemId: req.id },
      { collectionId: col.id, targetFolderId: folder.id },
    );
    assert.strictEqual(moved, true);
    const afterMove = await repo.getCollection(col.id);
    assert.strictEqual(repo.findRequest(afterMove!, req.id)?.folderId, folder.id);

    const beforeCount = api.getPanelManager().getOpenPanelCount();
    await vscode.commands.executeCommand('localpost.editCollectionSettings', {
      kind: 'collection',
      collection: afterMove!,
    });
    assert.strictEqual(
      api.getPanelManager().getOpenPanelCount(),
      beforeCount + 1,
      'Expected Collection Settings webview panel to open',
    );
  });
});
