import { describe, it, expect } from 'vitest';
import { buildJsonFindSegments } from '../../src/core/http/responseHighlight';

describe('responseHighlight', () => {
  it('highlights matches spanning across JSON token boundaries', () => {
    const line = '  "id": 123,';
    const counter = { current: 0 };
    const segments = buildJsonFindSegments(line, '"id": 1', counter, 0);

    expect(counter.current).toBe(1);
    const matchedText = segments
      .filter((s) => s.matchIndex !== undefined)
      .map((s) => s.text)
      .join('');
    expect(matchedText).toBe('"id": 1');
    expect(segments.some((s) => s.isActiveMatch)).toBe(true);
    expect(segments.map((s) => s.text).join('')).toBe(line);
  });

  it('preserves JSON syntax classes alongside active and inactive match flags', () => {
    const line = '  "name": "alice", "alias": "alice"';
    const counter = { current: 0 };
    const segments = buildJsonFindSegments(line, 'alice', counter, 1);

    expect(counter.current).toBe(2);
    const active = segments.filter((s) => s.isActiveMatch);
    expect(active).toHaveLength(1);
    expect(active[0].text).toBe('alice');
    expect(active[0].cls).toBe('json-string');
  });
});
