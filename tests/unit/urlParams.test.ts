import { describe, it, expect } from 'vitest';
import {
  extractPathParams,
  applyPathParamsToUrl,
  syncUrlToParams,
  syncParamsToUrl,
} from '../../src/core/http/urlParams';

describe('urlParams', () => {
  it('extracts :path params without mistaking ports or protocol colons', () => {
    const existing = [
      { id: '1', key: 'orgId', value: 'acme', description: 'Org slug', enabled: true },
    ];
    const params = extractPathParams(
      'http://localhost:8080/orgs/:orgId/users/:userId?active=true',
      existing,
    );
    expect(params.map((p) => ({ key: p.key, value: p.value }))).toEqual([
      { key: 'orgId', value: 'acme' },
      { key: 'userId', value: '' },
    ]);
  });

  it('applies enabled path params cleanly', () => {
    const result = applyPathParamsToUrl(
      'https://api.test:8443/orgs/:orgId/users/:userId?page=1',
      [
        { id: '1', key: 'orgId', value: 'acme corp', enabled: true },
        { id: '2', key: 'userId', value: '99', enabled: true },
      ],
    );
    expect(result).toBe('https://api.test:8443/orgs/acme%20corp/users/99?page=1');
  });

  it('syncs URL query string to params while keeping disabled params', () => {
    const existing = [
      { id: 'd1', key: 'debug', value: '1', enabled: false },
      { id: 'a1', key: 'q', value: 'old', description: 'Search query', enabled: true },
    ];
    const synced = syncUrlToParams('https://api.test/search?q=hello&limit=20', existing);
    expect(synced).toHaveLength(3);
    expect(synced[0]).toMatchObject({ key: 'q', value: 'hello', description: 'Search query', enabled: true });
    expect(synced[1]).toMatchObject({ key: 'limit', value: '20', enabled: true });
    expect(synced[2]).toMatchObject({ key: 'debug', value: '1', enabled: false });
  });

  it('syncs enabled params back into URL while preserving {{variables}}', () => {
    const url = syncParamsToUrl('{{baseUrl}}/items?old=1', [
      { id: '1', key: 'filter', value: '{{status}}', enabled: true },
      { id: '2', key: 'ignored', value: 'x', enabled: false },
      { id: '3', key: 'tag', value: 'a b', enabled: true },
    ]);
    expect(url).toBe('{{baseUrl}}/items?filter={{status}}&tag=a%20b');
  });
});
