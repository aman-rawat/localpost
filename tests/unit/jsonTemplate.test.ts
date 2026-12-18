import { describe, it, expect } from 'vitest';
import {
  validateJsonTemplate,
  beautifyJsonTemplate,
} from '../../src/core/http/jsonTemplate';

describe('jsonTemplate', () => {
  it('accepts valid JSON with unquoted {{var}} tokens in values and arrays alongside quoted {{var}} strings', () => {
    const input =
      '{"url": "https://{{host}}/{{id}}", "count": {{count}}, "active": {{ isActive }}, "tags": [{{firstTag}}, "b"]}';
    const res = validateJsonTemplate(input);
    expect(res.valid).toBe(true);
    expect(res.message).toBe('Valid JSON');
  });

  it('reports invalid JSON with line and column for trailing commas and broken syntax', () => {
    const trailing = '{\n  "a": 1,\n}';
    const res1 = validateJsonTemplate(trailing);
    expect(res1.valid).toBe(false);
    expect(res1.message.length).toBeGreaterThan(0);
    expect(res1.line).toBeGreaterThanOrEqual(2);

    const broken = '{\n  "a": {{val}}\n  "b": 2\n}';
    const res2 = validateJsonTemplate(broken);
    expect(res2.valid).toBe(false);
    expect(res2.line).toBeGreaterThanOrEqual(2);
  });

  it('beautifyJsonTemplate formats with 2-space indent while keeping unquoted {{var}} tokens unquoted', () => {
    const input =
      '{"url":"https://{{host}}/{{id}}","count":{{count}},"tags":[{{firstTag}},"b"]}';
    const formatted = beautifyJsonTemplate(input);
    expect(formatted).toBe(
      [
        '{',
        '  "url": "https://{{host}}/{{id}}",',
        '  "count": {{count}},',
        '  "tags": [',
        '    {{firstTag}},',
        '    "b"',
        '  ]',
        '}',
      ].join('\n'),
    );
  });

  it('beautifyJsonTemplate returns null on invalid JSON', () => {
    expect(beautifyJsonTemplate('{"a": 1,}')).toBeNull();
    expect(beautifyJsonTemplate('')).toBeNull();
  });

  it('reports accurate original column after an unquoted {{var}} on the same line', () => {
    // Line 1: {"a": {{x}}, } -> trailing '}' at column 14 (1-based)
    const input = '{"a": {{x}}, }';
    const res = validateJsonTemplate(input);
    expect(res.valid).toBe(false);
    expect(res.line).toBe(1);
    expect(res.column).toBe(14);
  });
});
