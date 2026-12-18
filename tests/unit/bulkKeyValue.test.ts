import { describe, it, expect } from 'vitest';
import {
  serializeKeyValuesToBulk,
  parseBulkToKeyValues,
} from '../../src/core/http/bulkKeyValue';
import { KeyValueItem } from '../../src/shared/types';

describe('bulkKeyValue', () => {
  it('serializes enabled and disabled rows with // prefix', () => {
    const rows: KeyValueItem[] = [
      { id: '1', key: 'Accept', value: 'application/json', enabled: true, description: 'json' },
      { id: '2', key: 'X-Debug', value: 'true', enabled: false },
      { id: '3', key: '', value: '', enabled: true },
      { id: '4', key: 'X-Empty', value: '', enabled: true },
    ];

    expect(serializeKeyValuesToBulk(rows)).toBe(
      ['Accept: application/json', '//X-Debug: true', 'X-Empty:'].join('\n'),
    );
  });

  it('parses lines with multiple colons, disabled // lines, blank lines, and key-only lines', () => {
    const input = [
      'Authorization: Bearer abc:def:123',
      '',
      '  //X-Time: 12:30:00  ',
      'debugFlag',
      'X-Blank:',
    ].join('\n');

    let seq = 0;
    const rows = parseBulkToKeyValues(input, [], () => `id-${++seq}`);

    expect(rows).toEqual([
      { id: 'id-1', key: 'Authorization', value: 'Bearer abc:def:123', enabled: true, description: '' },
      { id: 'id-2', key: 'X-Time', value: '12:30:00', enabled: false, description: '' },
      { id: 'id-3', key: 'debugFlag', value: '', enabled: true, description: '' },
      { id: 'id-4', key: 'X-Blank', value: '', enabled: true, description: '' },
    ]);
  });

  it('preserves existing row id and description when round-tripping matching keys', () => {
    const existing: KeyValueItem[] = [
      { id: 'keep-1', key: 'page', value: '1', enabled: true, description: 'Page number' },
      { id: 'keep-2', key: 'tag', value: 'a', enabled: true, description: 'First tag' },
      { id: 'keep-3', key: 'tag', value: 'b', enabled: false, description: 'Second tag' },
    ];

    const bulk = ['page: 2', 'tag: a', '//tag: c', 'newKey: hello'].join('\n');
    let seq = 0;
    const parsed = parseBulkToKeyValues(bulk, existing, () => `new-${++seq}`);

    expect(parsed).toEqual([
      { id: 'keep-1', key: 'page', value: '2', enabled: true, description: 'Page number' },
      { id: 'keep-2', key: 'tag', value: 'a', enabled: true, description: 'First tag' },
      { id: 'keep-3', key: 'tag', value: 'c', enabled: false, description: 'Second tag' },
      { id: 'new-1', key: 'newKey', value: 'hello', enabled: true, description: '' },
    ]);
  });
});
