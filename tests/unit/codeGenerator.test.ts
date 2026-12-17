import { describe, it, expect } from 'vitest';
import { generateCodeSnippet } from '../../src/core/importExport/codeGenerator';
import { parseCurlCommand } from '../../src/core/importExport/curlParser';
import { createDefaultRequest } from '../../src/shared/types';

describe('codeGenerator', () => {
  it('generates valid cURL that round-trips cleanly through parseCurlCommand', () => {
    const req = createDefaultRequest('1', 'Create Item');
    req.method = 'POST';
    req.url = 'https://api.example.com/items?draft=true';
    req.params = [{ id: 'p1', key: 'draft', value: 'true', enabled: true }];
    req.headers = [{ id: 'h1', key: 'X-Trace', value: 't-123', enabled: true }];
    req.auth = { type: 'bearer', bearer: { token: '{{token}}' } };
    req.body.mode = 'raw';
    req.body.rawLanguage = 'json';
    req.body.raw = '{"name":"O\'Brien"}';
    req.settings.verifySsl = false;

    const curlWithEnv = generateCodeSnippet(req, 'curl', {
      resolveVariables: true,
      scopes: {
        environment: [{ id: 'e1', key: 'token', value: 'live-secret', enabled: true }],
      },
    });

    expect(curlWithEnv).toContain("curl -k -L -X POST 'https://api.example.com/items?draft=true'");
    expect(curlWithEnv).toContain("Authorization: Bearer live-secret");
    expect(curlWithEnv).toContain("X-Trace: t-123");

    const reparsed = parseCurlCommand(curlWithEnv);
    expect(reparsed.method).toBe('POST');
    expect(reparsed.auth).toEqual({ type: 'bearer', bearer: { token: 'live-secret' } });
    expect(JSON.parse(reparsed.body.raw)).toEqual({ name: "O'Brien" });
    expect(reparsed.settings.verifySsl).toBe(false);

    const curlTemplated = generateCodeSnippet(req, 'curl', { resolveVariables: false });
    expect(curlTemplated).toContain('Bearer {{token}}');
  });

  it('generates fetch, axios, and python requests snippets', () => {
    const req = createDefaultRequest('2', 'List Users');
    req.method = 'GET';
    req.url = 'https://api.example.com/users';
    req.headers = [{ id: 'h1', key: 'Accept', value: 'application/json', enabled: true }];

    const fetchCode = generateCodeSnippet(req, 'fetch');
    expect(fetchCode).toContain('fetch("https://api.example.com/users"');
    expect(fetchCode).toContain('"Accept": "application/json"');

    const axiosCode = generateCodeSnippet(req, 'axios');
    expect(axiosCode).toContain('axios({');
    expect(axiosCode).toContain('method: "GET"');

    const pyCode = generateCodeSnippet(req, 'python');
    expect(pyCode).toContain('import requests');
    expect(pyCode).toContain('requests.request(');
  });
});
