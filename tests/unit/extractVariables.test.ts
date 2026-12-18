import { describe, it, expect } from 'vitest';
import {
  extractTokensFromText,
  extractUnresolvedBySection,
} from '../../src/core/variables/extract';
import { createDefaultRequest, ResolvedVariableInfo } from '../../src/shared/types';

describe('extractVariables', () => {
  it('extracts unique variable tokens and ignores built-in dynamic tokens', () => {
    expect(extractTokensFromText('{{baseUrl}}/users/{{$guid}}/{{baseUrl}}/{{userId}}')).toEqual([
      'baseUrl',
      '$guid',
      'userId',
    ]);
  });

  it('finds unresolved variables per request section while skipping disabled rows and dynamic tokens', () => {
    const req = createDefaultRequest('r1', 'Test');
    req.url = '{{baseUrl}}/items/:id';
    req.params = [
      { id: 'p1', key: 'q', value: '{{searchTerm}}', enabled: true },
      { id: 'p2', key: 'off', value: '{{disabledVar}}', enabled: false },
    ];
    req.pathParams = [{ id: 'pp1', key: 'id', value: '{{itemId}}', enabled: true }];
    req.headers = [
      { id: 'h1', key: 'X-Key', value: '{{apiKey}}', enabled: true },
      { id: 'h2', key: 'X-Req', value: '{{$uuid}}', enabled: true },
    ];
    req.auth = { type: 'bearer', bearer: { token: '{{authToken}}' } };
    req.body.mode = 'raw';
    req.body.raw = '{"owner": "{{ownerId}}", "existing": "{{knownVar}}"}';

    const lookup: Record<string, ResolvedVariableInfo> = {
      baseUrl: { key: 'baseUrl', value: 'https://api.local', source: 'environment' },
      knownVar: { key: 'knownVar', value: 'ok', source: 'global' },
    };

    const bySection = extractUnresolvedBySection(req, lookup);
    expect(bySection.url).toEqual([]);
    expect(bySection.params).toEqual(['searchTerm', 'itemId']);
    expect(bySection.headers).toEqual(['apiKey']);
    expect(bySection.auth).toEqual(['authToken']);
    expect(bySection.body).toEqual(['ownerId']);
  });

  it('extracts unresolved variables from graphql, urlencoded, and text formdata bodies', () => {
    const req = createDefaultRequest('r2', 'Body Modes');
    req.body.mode = 'graphql';
    req.body.graphql = {
      query: 'query { user(id: "{{gqlId}}") { name } }',
      variables: '{"org": "{{gqlOrg}}"}',
    };
    expect(extractUnresolvedBySection(req, {}).body).toEqual(['gqlId', 'gqlOrg']);

    req.body.mode = 'urlencoded';
    req.body.urlencoded = [{ id: 'u1', key: 'client', value: '{{clientId}}', enabled: true }];
    expect(extractUnresolvedBySection(req, {}).body).toEqual(['clientId']);

    req.body.mode = 'formdata';
    req.body.formdata = [
      { id: 'f1', key: 'note', value: '{{noteVal}}', enabled: true, fieldType: 'text' },
      { id: 'f2', key: 'file', value: '{{ignored}}', enabled: true, fieldType: 'file', filePath: '/tmp/a' },
    ];
    expect(extractUnresolvedBySection(req, {}).body).toEqual(['noteVal']);
  });
});
