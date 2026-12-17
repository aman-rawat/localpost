import { describe, it, expect } from 'vitest';
import {
  exportPostmanCollection,
  importPostmanCollection,
  exportPostmanEnvironment,
  importPostmanEnvironment,
} from '../../src/core/importExport/postmanCodec';
import { Collection, Environment, createDefaultRequest } from '../../src/shared/types';

describe('postmanCodec', () => {
  it('round-trips a Postman v2.1 collection with folders, auth, variables, body, and scripts', () => {
    const req = createDefaultRequest('r1', 'Login');
    req.method = 'POST';
    req.url = '{{baseUrl}}/auth/login?remember=1';
    req.params = [{ id: 'p1', key: 'remember', value: '1', enabled: true }];
    req.headers = [{ id: 'h1', key: 'X-Client', value: 'vscode', enabled: true }];
    req.auth = { type: 'inherit' };
    req.body.mode = 'raw';
    req.body.rawLanguage = 'json';
    req.body.raw = '{"email":"a@b.com"}';
    req.preRequestScript = 'console.log("before");';
    req.testScript = 'pm.test("ok", () => pm.expect(pm.response.code).to.equal(200));';

    const col: Collection = {
      id: 'col-1',
      name: 'Demo API',
      description: 'Local demo',
      auth: { type: 'bearer', bearer: { token: '{{jwt}}' } },
      variables: [{ id: 'v1', key: 'baseUrl', value: 'http://localhost:4000', enabled: true }],
      items: [
        {
          type: 'folder',
          id: 'f1',
          name: 'Auth',
          auth: { type: 'inherit' },
          items: [{ type: 'request', id: 'r1', request: req }],
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const exported = exportPostmanCollection(col);
    expect((exported.info as { schema: string }).schema).toContain('v2.1.0');

    const imported = importPostmanCollection(exported);
    expect(imported.name).toBe('Demo API');
    expect(imported.auth).toEqual({ type: 'bearer', bearer: { token: '{{jwt}}' } });
    expect(imported.variables[0]).toMatchObject({
      key: 'baseUrl',
      value: 'http://localhost:4000',
      enabled: true,
    });
    expect(imported.items).toHaveLength(1);
    const folder = imported.items[0];
    expect(folder.type).toBe('folder');
    if (folder.type === 'folder') {
      expect(folder.name).toBe('Auth');
      const item = folder.items[0];
      expect(item.type).toBe('request');
      if (item.type === 'request') {
        expect(item.request.method).toBe('POST');
        expect(item.request.body.raw).toBe('{"email":"a@b.com"}');
        expect(item.request.preRequestScript).toContain('console.log("before")');
        expect(item.request.testScript).toContain('pm.test');
      }
    }
  });

  it('omits secret values by default when exporting Postman environment JSON', () => {
    const env: Environment = {
      id: 'env-1',
      name: 'Prod',
      variables: [
        { id: '1', key: 'host', value: 'https://prod.example.com', enabled: true, secret: false },
        { id: '2', key: 'apiSecret', value: 'top-secret', enabled: true, secret: true },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const exportedDefault = exportPostmanEnvironment(env, false);
    const importedDefault = importPostmanEnvironment(exportedDefault);
    expect(importedDefault.variables.find((v) => v.key === 'host')?.value).toBe(
      'https://prod.example.com',
    );
    expect(importedDefault.variables.find((v) => v.key === 'apiSecret')?.value).toBe('');
    expect(importedDefault.variables.find((v) => v.key === 'apiSecret')?.secret).toBe(true);

    const exportedWithSecrets = exportPostmanEnvironment(env, true);
    const importedWithSecrets = importPostmanEnvironment(exportedWithSecrets);
    expect(importedWithSecrets.variables.find((v) => v.key === 'apiSecret')?.value).toBe(
      'top-secret',
    );
  });
});
