import { describe, it, expect } from 'vitest';
import {
  resolveVariables,
  resolveRequestVariables,
  buildVariableLookup,
} from '../../src/core/variables/resolver';
import { createDefaultRequest } from '../../src/shared/types';

describe('Variable Resolver', () => {
  it('applies scope precedence: local > environment > collection > globals', () => {
    const scopes = {
      globals: [{ id: 'g1', key: 'host', value: 'global.test', enabled: true }],
      collection: [{ id: 'c1', key: 'host', value: 'collection.test', enabled: true }],
      environment: [{ id: 'e1', key: 'host', value: 'env.test', enabled: true }],
      local: { host: 'local.test' },
    };

    expect(resolveVariables('https://{{host}}/v1', scopes).value).toBe('https://local.test/v1');
    expect(resolveVariables('https://{{host}}/v1', { ...scopes, local: {} }).value).toBe(
      'https://env.test/v1',
    );
    expect(
      resolveVariables('https://{{host}}/v1', { ...scopes, local: {}, environment: [] }).value,
    ).toBe('https://collection.test/v1');
    expect(
      resolveVariables('https://{{host}}/v1', {
        ...scopes,
        local: {},
        environment: [],
        collection: [],
      }).value,
    ).toBe('https://global.test/v1');
  });

  it('ignores disabled variables and reports unresolved tokens', () => {
    const res = resolveVariables('https://{{base}}/{{missing}}/{{missing}}', {
      environment: [
        { id: '1', key: 'base', value: 'disabled.test', enabled: false },
      ],
      globals: [{ id: '2', key: 'base', value: 'fallback.test', enabled: true }],
    });

    expect(res.value).toBe('https://fallback.test/{{missing}}/{{missing}}');
    expect(res.unresolved).toEqual(['missing']);
  });

  it('evaluates built-in dynamic variables', () => {
    const res = resolveVariables(
      '{{$guid}}|{{$timestamp}}|{{$isoTimestamp}}|{{$randomInt}}|{{$randomEmail}}',
      {},
    );
    expect(res.unresolved).toEqual([]);
    const [guid, ts, iso, num, email] = res.value.split('|');
    expect(guid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(Number(ts)).toBeGreaterThan(1_600_000_000);
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Number.isInteger(Number(num))).toBe(true);
    expect(email).toContain('@');
  });

  it('resolves variables across every field of ApiRequest without mutating input', () => {
    const req = createDefaultRequest('r1', 'Create');
    req.method = 'POST';
    req.url = '{{baseUrl}}/users/:userId';
    req.pathParams = [{ id: 'p1', key: 'userId', value: '{{uid}}', enabled: true }];
    req.params = [{ id: 'q1', key: 'org', value: '{{orgId}}', enabled: true }];
    req.headers = [{ id: 'h1', key: 'X-Api', value: '{{secretKey}}', enabled: true }];
    req.auth = { type: 'bearer', bearer: { token: '{{token}}' } };
    req.body.mode = 'raw';
    req.body.raw = '{"user":"{{uid}}"}';

    const { request: resolved, unresolved } = resolveRequestVariables(req, {
      environment: [
        { id: '1', key: 'baseUrl', value: 'http://localhost:3000', enabled: true },
        { id: '2', key: 'uid', value: '42', enabled: true },
        { id: '3', key: 'orgId', value: 'acme', enabled: true },
        { id: '4', key: 'secretKey', value: 's3cr3t', enabled: true, secret: true },
        { id: '5', key: 'token', value: 'tok-abc', enabled: true, secret: true },
      ],
    });

    expect(unresolved).toEqual([]);
    expect(resolved.url).toBe('http://localhost:3000/users/:userId');
    expect(resolved.pathParams[0].value).toBe('42');
    expect(resolved.params[0].value).toBe('acme');
    expect(resolved.headers[0].value).toBe('s3cr3t');
    expect(resolved.auth.bearer?.token).toBe('tok-abc');
    expect(resolved.body.raw).toBe('{"user":"42"}');
    // Original untouched
    expect(req.url).toBe('{{baseUrl}}/users/:userId');
  });

  it('builds lookup metadata showing variable source and secret flag', () => {
    const map = buildVariableLookup({
      environment: [{ id: 'e1', key: 'token', value: 'abc', enabled: true, secret: true }],
      globals: [{ id: 'g1', key: 'host', value: 'localhost', enabled: true }],
    });
    expect(map.token).toEqual({ key: 'token', value: 'abc', source: 'environment', secret: true });
    expect(map.host).toEqual({ key: 'host', value: 'localhost', source: 'global', secret: false });
  });
});
