import { describe, it, expect } from 'vitest';
import { computeUrlPreview } from '../../src/core/http/urlPreview';

describe('urlPreview', () => {
  it('masks secret pathParam values as literal bullets without percent-encoding', () => {
    const result = computeUrlPreview(
      'https://api.example.com/tokens/:tok',
      [{ id: '1', key: 'tok', value: '{{secretTok}}', enabled: true }],
      {
        secretTok: { key: 'secretTok', value: 'super-secret', source: 'environment', secret: true },
      },
    );
    expect(result).not.toBeNull();
    expect(result!.displayUrl).toBe('https://api.example.com/tokens/••••••');
    expect(result!.actualUrl).toBe('https://api.example.com/tokens/super-secret');
    expect(result!.hasSecret).toBe(true);
  });

  it('does not flag hasSecret when secret variable is only inside a disabled pathParam', () => {
    const result = computeUrlPreview(
      'https://api.example.com/users/:id?page=1',
      [{ id: '1', key: 'id', value: '{{secretTok}}', enabled: false }],
      {
        secretTok: { key: 'secretTok', value: 'super-secret', source: 'environment', secret: true },
      },
    );
    expect(result?.hasSecret ?? false).toBe(false);
  });
});
