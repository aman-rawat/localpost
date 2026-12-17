import { describe, it, expect } from 'vitest';
import { runScript } from '../../src/core/scripts/scriptRunner';

describe('scriptRunner', () => {
  it('runs pm.test and pm.expect assertions and captures console output', () => {
    const result = runScript({
      code: `
        console.log('checking response', pm.response.code);
        pm.test('status is 200', () => {
          pm.expect(pm.response.code).to.equal(200);
        });
        pm.test('json payload checks', () => {
          const data = pm.response.json();
          pm.expect(data).to.have.property('ok', true);
          pm.expect(data.items).to.have.lengthOf(2);
          pm.expect(data.name).to.include('local');
          pm.expect(data.error).to.be.undefined;
          pm.expect(data.items).to.not.include('missing');
        });
        pm.environment.set('authToken', pm.response.json().token);
        pm.globals.set('lastUser', 'alex');
      `,
      environment: { existing: '1' },
      globals: {},
      request: { method: 'GET', url: 'http://localhost:3000/test', headers: {} },
      response: {
        code: 200,
        status: 'OK',
        headers: { 'content-type': 'application/json' },
        bodyText: JSON.stringify({ ok: true, name: 'localpost', items: ['a', 'b'], token: 'tok_99' }),
        responseTime: 42,
        responseSize: 80,
      },
    });

    expect(result.error).toBeUndefined();
    expect(result.testResults).toEqual([
      { name: 'status is 200', passed: true },
      { name: 'json payload checks', passed: true },
    ]);
    expect(result.consoleLogs[0]).toEqual({
      level: 'log',
      message: 'checking response 200',
    });
    expect(result.environmentUpdates).toEqual({ authToken: 'tok_99' });
    expect(result.globalUpdates).toEqual({ lastUser: 'alex' });
  });

  it('records failed pm.test without aborting other tests', () => {
    const result = runScript({
      code: `
        pm.test('fails cleanly', () => {
          pm.expect(1).to.equal(2);
        });
        pm.test('still runs second test', () => {
          pm.expect(true).to.be.true;
        });
      `,
      environment: {},
      globals: {},
      request: { method: 'GET', url: 'http://localhost', headers: {} },
    });

    expect(result.testResults).toHaveLength(2);
    expect(result.testResults[0].passed).toBe(false);
    expect(result.testResults[0].error).toContain('Expected 1 to equal 2');
    expect(result.testResults[1].passed).toBe(true);
  });

  it('does not expose Node globals and aborts infinite loops without committing mutations', () => {
    const isolation = runScript({
      code: `
        pm.test('no node globals', () => {
          pm.expect(typeof require).to.equal('undefined');
          pm.expect(typeof process).to.equal('undefined');
        });
      `,
      environment: {},
      globals: {},
      request: { method: 'GET', url: 'http://localhost', headers: {} },
    });
    expect(isolation.error).toBeUndefined();
    expect(isolation.testResults[0].passed).toBe(true);

    const timeoutRes = runScript({
      code: `
        pm.environment.set('shouldNotCommit', 'bad');
        while (true) {}
      `,
      environment: {},
      globals: {},
      request: { method: 'GET', url: 'http://localhost', headers: {} },
      timeoutMs: 100,
    });
    expect(timeoutRes.error).toMatch(/timed out/i);
    expect(timeoutRes.environmentUpdates).toEqual({});
  });
});
