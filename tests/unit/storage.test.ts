import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { readJsonSafe, writeJsonAtomic, WriteQueue } from '../../src/core/storage/jsonStore';
import { LocalRepository, MemorySecretStore } from '../../src/core/storage/localRepository';
import { createDefaultRequest } from '../../src/shared/types';

describe('jsonStore', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localpost-store-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('writes atomically and reads back JSON cleanly', async () => {
    const file = path.join(tmpDir, 'nested', 'data.json');
    await writeJsonAtomic(file, { hello: 'world', count: 42 });
    const parsed = await readJsonSafe(file, { hello: '', count: 0 });
    expect(parsed.data).toEqual({ hello: 'world', count: 42 });
    expect(parsed.corruptedBackupPath).toBeUndefined();

    const entries = await fs.readdir(path.join(tmpDir, 'nested'));
    expect(entries).toEqual(['data.json']);
  });

  it('backs up corrupt JSON and returns fallback instead of throwing', async () => {
    const file = path.join(tmpDir, 'broken.json');
    await fs.writeFile(file, '{ not valid json', 'utf8');

    const result = await readJsonSafe(file, { ok: true });
    expect(result.data).toEqual({ ok: true });
    expect(result.corruptedBackupPath).toBeDefined();
    expect(result.corruptedBackupPath).toContain('broken.json.corrupt.');

    const backupContent = await fs.readFile(result.corruptedBackupPath!, 'utf8');
    expect(backupContent).toBe('{ not valid json');
  });

  it('serializes concurrent tasks on the same key with WriteQueue', async () => {
    const queue = new WriteQueue();
    const order: number[] = [];

    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        queue.enqueue('same-file', async () => {
          await new Promise((r) => setTimeout(r, (6 - n) * 5));
          order.push(n);
        }),
      ),
    );

    expect(order).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('LocalRepository', () => {
  let tmpDir: string;
  let secrets: MemorySecretStore;
  let repo: LocalRepository;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localpost-repo-'));
    secrets = new MemorySecretStore();
    repo = new LocalRepository(tmpDir, secrets, { historyLimit: 5 });
    await repo.init();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates .gitignore ignoring history, cookies, and temp files', async () => {
    const content = await fs.readFile(path.join(tmpDir, '.gitignore'), 'utf8');
    expect(content).toContain('history.json');
    expect(content).toContain('cookies.json');
    expect(content).toContain('*.tmp.*');
    expect(content).toContain('*.corrupt.*');
  });

  it('manages collections, nested folders, requests, and inherited auth', async () => {
    const col = await repo.createCollection('Payments API');
    col.auth = { type: 'bearer', bearer: { token: '{{apiToken}}' } };
    await repo.saveCollection(col);

    const folder = await repo.createFolder(col.id, 'Charges');
    const req = createDefaultRequest('req-1', 'Create Charge');
    req.method = 'POST';
    req.url = 'https://api.example.com/charges';
    req.auth = { type: 'inherit' };

    await repo.saveRequestToCollection(col.id, req, folder.id);

    const reloaded = await repo.getCollection(col.id);
    expect(reloaded?.items).toHaveLength(1);
    const found = repo.findRequest(reloaded!, 'req-1');
    expect(found).toBeDefined();
    expect(found?.request.name).toBe('Create Charge');
    expect(found?.inheritedAuth).toEqual({
      type: 'bearer',
      bearer: { token: '{{apiToken}}' },
    });

    // Rename and duplicate request
    await repo.renameRequest(col.id, 'req-1', 'Create Charge v2');
    const dup = await repo.duplicateRequest(col.id, 'req-1');
    expect(dup?.name).toBe('Create Charge v2 (Copy)');

    // Delete request
    await repo.deleteItem(col.id, 'req-1');
    const afterDelete = await repo.getCollection(col.id);
    expect(repo.findRequest(afterDelete!, 'req-1')).toBeUndefined();
    expect(repo.findRequest(afterDelete!, dup!.id)).toBeDefined();
  });

  it('stores secret environment and global values in SecretStore and blanks them on disk', async () => {
    const env = await repo.createEnvironment('Staging');
    env.variables = [
      { id: 'v1', key: 'baseUrl', value: 'https://staging.local', enabled: true, secret: false },
      { id: 'v2', key: 'apiKey', value: 'super-secret-token', enabled: true, secret: true },
    ];
    await repo.saveEnvironment(env);

    // Raw JSON on disk must NOT contain the secret value
    const rawDisk = await fs.readFile(path.join(tmpDir, 'environments', `${env.id}.json`), 'utf8');
    expect(rawDisk).toContain('https://staging.local');
    expect(rawDisk).not.toContain('super-secret-token');

    // Hydrated read restores secret from SecretStore
    const loaded = await repo.getEnvironment(env.id);
    const secretVar = loaded?.variables.find((v) => v.key === 'apiKey');
    expect(secretVar?.value).toBe('super-secret-token');

    // Globals also isolate secrets
    await repo.saveGlobals([
      { id: 'g1', key: 'globalToken', value: 'global-secret-123', enabled: true, secret: true },
    ]);
    const rawGlobals = await fs.readFile(path.join(tmpDir, 'globals.json'), 'utf8');
    expect(rawGlobals).not.toContain('global-secret-123');
    const loadedGlobals = await repo.getGlobals();
    expect(loadedGlobals[0].value).toBe('global-secret-123');

    // Deleting environment cleans up secret from SecretStore
    await repo.deleteEnvironment(env.id);
    expect(secrets.size()).toBe(1); // Only the global secret remains
  });

  it('enforces history cap safely under concurrent appends', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        repo.appendHistory({
          id: `h-${idx}`,
          timestamp: new Date(1700000000000 + idx * 1000).toISOString(),
          method: 'GET',
          url: `https://example.com/${idx}`,
          resolvedUrl: `https://example.com/${idx}`,
          statusCode: 200,
          statusText: 'OK',
          durationMs: 10,
          responseSizeBytes: 50,
          request: createDefaultRequest(`r-${idx}`, `Req ${idx}`),
        }),
      ),
    );

    const history = await repo.listHistory();
    expect(history).toHaveLength(5);
    expect(history[0].id).toBe('h-11');
  });

  it('tracks active environment and emits change events', async () => {
    const events: string[] = [];
    repo.onDidChange((kind) => events.push(kind));

    const env = await repo.createEnvironment('Local');
    await repo.setActiveEnvironmentId(env.id);
    expect(await repo.getActiveEnvironmentId()).toBe(env.id);
    expect(events).toContain('environments');

    await repo.deleteEnvironment(env.id);
    expect(await repo.getActiveEnvironmentId()).toBeNull();
  });

  it('serializes concurrent applyVariableMutations without losing updates', async () => {
    const env = await repo.createEnvironment('Concurrent');
    await repo.setActiveEnvironmentId(env.id);

    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        repo.applyVariableMutations({
          environmentUpdates: { [`envKey${idx}`]: `val${idx}` },
          globalUpdates: { [`globKey${idx}`]: `gval${idx}` },
        }),
      ),
    );

    const loadedEnv = await repo.getEnvironment(env.id);
    const loadedGlobals = await repo.getGlobals();
    expect(loadedEnv?.variables).toHaveLength(10);
    expect(loadedGlobals).toHaveLength(10);
    for (let i = 0; i < 10; i++) {
      expect(loadedEnv?.variables.find((v) => v.key === `envKey${i}`)?.value).toBe(`val${i}`);
      expect(loadedGlobals.find((v) => v.key === `globKey${i}`)?.value).toBe(`gval${i}`);
    }
  });

  it('stores secret collection variables in SecretStore, blanks them on disk, and deletes secrets on removal/collection delete', async () => {
    const col = await repo.createCollection('Secrets Col');
    await repo.updateCollectionSettings(col.id, {
      description: 'With secret vars',
      auth: { type: 'none' },
      variables: [
        { id: 'cv1', key: 'host', value: 'https://api.local', enabled: true, secret: false },
        { id: 'cv2', key: 'colSecret', value: 'top-secret-col', enabled: true, secret: true },
      ],
    });

    const rawOnDisk = await fs.readFile(
      path.join(tmpDir, 'collections', `${col.id}.json`),
      'utf8',
    );
    expect(rawOnDisk).not.toContain('top-secret-col');
    expect(secrets.size()).toBe(1);

    const hydrated = await repo.getCollection(col.id);
    expect(hydrated?.variables.find((v) => v.key === 'colSecret')?.value).toBe('top-secret-col');
    const listed = await repo.listCollections();
    expect(
      listed.find((c) => c.id === col.id)?.variables.find((v) => v.key === 'colSecret')?.value,
    ).toBe('top-secret-col');

    // Unchecking secret removes it from SecretStore
    await repo.updateCollectionSettings(col.id, {
      description: 'Updated',
      auth: { type: 'none' },
      variables: [
        { id: 'cv1', key: 'host', value: 'https://api.local', enabled: true, secret: false },
        { id: 'cv2', key: 'colSecret', value: 'now-plain', enabled: true, secret: false },
      ],
    });
    expect(secrets.size()).toBe(0);

    // Re-add secret then delete collection purges secret
    await repo.updateCollectionSettings(col.id, {
      description: 'Updated',
      auth: { type: 'none' },
      variables: [
        { id: 'cv3', key: 'tempSecret', value: 'gone-soon', enabled: true, secret: true },
      ],
    });
    expect(secrets.size()).toBe(1);
    await repo.deleteCollection(col.id);
    expect(secrets.size()).toBe(0);
  });

  it('updates collection settings and folder auth, and folder auth=none overrides parent collection bearer auth', async () => {
    const col = await repo.createCollection('Auth Col');
    await repo.updateCollectionSettings(col.id, {
      description: 'Bearer protected',
      auth: { type: 'bearer', bearer: { token: 'col-token' } },
      variables: [],
    });

    const publicFolder = await repo.createFolder(col.id, 'Public');
    const privateFolder = await repo.createFolder(col.id, 'Private');
    await repo.updateFolderAuth(col.id, publicFolder.id, { type: 'none' });

    const pubReq = createDefaultRequest('pub-1', 'Health');
    pubReq.auth = { type: 'inherit' };
    const privReq = createDefaultRequest('priv-1', 'Me');
    privReq.auth = { type: 'inherit' };
    await repo.saveRequestToCollection(col.id, pubReq, publicFolder.id);
    await repo.saveRequestToCollection(col.id, privReq, privateFolder.id);

    const loaded = (await repo.getCollection(col.id))!;
    expect(repo.findRequest(loaded, pubReq.id)?.inheritedAuth).toEqual({ type: 'none' });
    expect(repo.findRequest(loaded, privReq.id)?.inheritedAuth).toEqual({
      type: 'bearer',
      bearer: { token: 'col-token' },
    });
    expect(repo.getFolderWithParentAuth(loaded, publicFolder.id)?.parentAuth).toEqual({
      type: 'bearer',
      bearer: { token: 'col-token' },
    });
  });

  it('upsertVariable updates or creates variables across active environment, globals, and collection scopes', async () => {
    const env = await repo.createEnvironment('Dev');
    await repo.setActiveEnvironmentId(env.id);
    const col = await repo.createCollection('Vars Col');

    expect(
      await repo.upsertVariable({
        scope: 'environment',
        key: 'token',
        value: 'env-secret',
        secret: true,
      }),
    ).toBe(true);
    expect(
      await repo.upsertVariable({
        scope: 'globals',
        key: 'globalHost',
        value: 'https://g.local',
      }),
    ).toBe(true);
    expect(
      await repo.upsertVariable({
        scope: 'collection',
        collectionId: col.id,
        key: 'colKey',
        value: 'col-val',
        secret: true,
      }),
    ).toBe(true);

    // Update existing key in place
    expect(
      await repo.upsertVariable({
        scope: 'environment',
        key: 'token',
        value: 'env-secret-2',
        secret: true,
      }),
    ).toBe(true);

    const loadedEnv = await repo.getEnvironment(env.id);
    expect(loadedEnv?.variables).toHaveLength(1);
    expect(loadedEnv?.variables[0].value).toBe('env-secret-2');
    expect(loadedEnv?.variables[0].secret).toBe(true);

    const loadedGlobals = await repo.getGlobals();
    expect(loadedGlobals.find((v) => v.key === 'globalHost')?.value).toBe('https://g.local');

    const loadedCol = await repo.getCollection(col.id);
    expect(loadedCol?.variables.find((v) => v.key === 'colKey')?.value).toBe('col-val');
    expect(loadedCol?.variables.find((v) => v.key === 'colKey')?.secret).toBe(true);
  });

  it('moveCollectionItem reorders within folder, moves into folder, moves across collections, and rejects folder cycles', async () => {
    const colA = await repo.createCollection('Col A');
    const colB = await repo.createCollection('Col B');
    const f1 = await repo.createFolder(colA.id, 'F1');
    const fChild = await repo.createFolder(colA.id, 'FChild', f1.id);

    const r1 = createDefaultRequest('r1', 'Req 1');
    const r2 = createDefaultRequest('r2', 'Req 2');
    await repo.saveRequestToCollection(colA.id, r1);
    await repo.saveRequestToCollection(colA.id, r2);

    // Reorder r2 before r1 at root
    expect(
      await repo.moveCollectionItem(
        { collectionId: colA.id, itemId: r2.id },
        { collectionId: colA.id, beforeItemId: r1.id },
      ),
    ).toBe(true);
    let loadedA = (await repo.getCollection(colA.id))!;
    expect(loadedA.items.map((i) => i.id)).toEqual([f1.id, r2.id, r1.id]);

    // Move r2 into f1
    expect(
      await repo.moveCollectionItem(
        { collectionId: colA.id, itemId: r2.id },
        { collectionId: colA.id, targetFolderId: f1.id },
      ),
    ).toBe(true);
    loadedA = (await repo.getCollection(colA.id))!;
    expect(repo.findRequest(loadedA, r2.id)?.folderId).toBe(f1.id);

    // Reject dropping f1 into itself or its descendant fChild
    expect(
      await repo.moveCollectionItem(
        { collectionId: colA.id, itemId: f1.id },
        { collectionId: colA.id, targetFolderId: f1.id },
      ),
    ).toBe(false);
    expect(
      await repo.moveCollectionItem(
        { collectionId: colA.id, itemId: f1.id },
        { collectionId: colA.id, targetFolderId: fChild.id },
      ),
    ).toBe(false);

    // Move r1 across collections into colB
    expect(
      await repo.moveCollectionItem(
        { collectionId: colA.id, itemId: r1.id },
        { collectionId: colB.id },
      ),
    ).toBe(true);
    loadedA = (await repo.getCollection(colA.id))!;
    const loadedB = (await repo.getCollection(colB.id))!;
    expect(repo.findRequest(loadedA, r1.id)).toBeUndefined();
    expect(repo.findRequest(loadedB, r1.id)?.request.name).toBe('Req 1');
  });
});
