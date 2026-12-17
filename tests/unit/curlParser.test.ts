import { describe, it, expect } from 'vitest';
import { isCurlCommand, parseCurlCommand } from '../../src/core/importExport/curlParser';

describe('curlParser', () => {
  it('detects curl commands cleanly including multiline paste', () => {
    expect(isCurlCommand("curl 'https://api.example.com/v1'")).toBe(true);
    expect(isCurlCommand('  CURL -X POST https://api.example.com')).toBe(true);
    expect(isCurlCommand('https://api.example.com/curl')).toBe(false);
    expect(isCurlCommand('curlify https://example.com')).toBe(false);
  });

  it('parses Chrome DevTools multiline Copy as cURL with $ ANSI-C quotes, headers, cookies, and JSON body', () => {
    const devtoolsCurl = `curl 'https://api.example.com/v1/orders?limit=25&status=open' \\
  -H 'accept: application/json' \\
  -H 'authorization: Bearer my-jwt-token' \\
  -b 'session_id=abc123; theme=dark' \\
  -H 'content-type: application/json' \\
  --data-raw $'{"customer":"O\\'Reilly","amount":4200}' \\
  --compressed -k`;

    const req = parseCurlCommand(devtoolsCurl);
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://api.example.com/v1/orders?limit=25&status=open');
    expect(req.params.map((p) => [p.key, p.value])).toEqual([
      ['limit', '25'],
      ['status', 'open'],
    ]);
    expect(req.auth).toEqual({
      type: 'bearer',
      bearer: { token: 'my-jwt-token' },
    });
    expect(req.headers.find((h) => h.key.toLowerCase() === 'cookie')?.value).toBe(
      'session_id=abc123; theme=dark',
    );
    expect(req.body.mode).toBe('raw');
    expect(req.body.rawLanguage).toBe('json');
    expect(JSON.parse(req.body.raw)).toEqual({ customer: "O'Reilly", amount: 4200 });
    expect(req.settings.verifySsl).toBe(false);
  });

  it('parses -u basic auth, -G query data, urlencoded forms, and marks -F file paths unverified', () => {
    const basicGet = parseCurlCommand(
      'curl -G -u alice:s3cr3t --data-urlencode "q=hello world" https://search.local/items',
    );
    expect(basicGet.method).toBe('GET');
    expect(basicGet.auth).toEqual({
      type: 'basic',
      basic: { username: 'alice', password: 's3cr3t' },
    });
    expect(basicGet.params.find((p) => p.key === 'q')?.value).toBe('hello world');

    const multipart = parseCurlCommand(
      'curl -X POST https://upload.local/files -F "title=report" -F "file=@/etc/passwd"',
    );
    expect(multipart.body.mode).toBe('formdata');
    expect(multipart.body.formdata).toHaveLength(2);
    expect(multipart.body.formdata[0]).toMatchObject({
      key: 'title',
      value: 'report',
      fieldType: 'text',
    });
    expect(multipart.body.formdata[1]).toMatchObject({
      key: 'file',
      fieldType: 'file',
      filePath: '/etc/passwd',
      unverifiedFile: true,
    });
  });

  it('parses form-urlencoded --data and --json shorthand', () => {
    const form = parseCurlCommand(
      'curl -X POST https://auth.local/token -H "Content-Type: application/x-www-form-urlencoded" -d "grant_type=client_credentials" -d "scope=read"',
    );
    expect(form.body.mode).toBe('urlencoded');
    expect(form.body.urlencoded.map((x) => [x.key, x.value])).toEqual([
      ['grant_type', 'client_credentials'],
      ['scope', 'read'],
    ]);

    const jsonShorthand = parseCurlCommand(
      `curl --json '{"ping":true}' https://api.local/ping`,
    );
    expect(jsonShorthand.method).toBe('POST');
    expect(jsonShorthand.body.mode).toBe('raw');
    expect(jsonShorthand.body.rawLanguage).toBe('json');
    expect(jsonShorthand.body.raw).toBe('{"ping":true}');
  });
});
