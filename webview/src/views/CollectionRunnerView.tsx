import React from 'react';
import { CollectionRunSummary, Environment } from '../../../src/shared/types';
import { postToHost, subscribeHostMessages } from '../vscodeApi';

export const CollectionRunnerView: React.FC = () => {
  const [collectionName, setCollectionName] = React.useState('');
  const [folderName, setFolderName] = React.useState<string | undefined>();
  const [requestCount, setRequestCount] = React.useState(0);
  const [environments, setEnvironments] = React.useState<Environment[]>([]);
  const [activeEnvironmentId, setActiveEnvironmentId] = React.useState<string | null>(null);
  const [delayMs, setDelayMs] = React.useState(0);
  const [running, setRunning] = React.useState(false);
  const [runnerError, setRunnerError] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState<CollectionRunSummary | null>(null);

  React.useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      if (msg.type === 'initRunner') {
        setCollectionName(msg.collectionName);
        setFolderName(msg.folderName);
        setRequestCount(msg.requestCount);
        setEnvironments(msg.environments);
        setActiveEnvironmentId(msg.activeEnvironmentId);
      } else if (msg.type === 'runnerProgress') {
        setRunnerError(null);
        setSummary(msg.summary);
        setRunning(!msg.summary.finishedAt);
      } else if (msg.type === 'runnerComplete') {
        setRunnerError(null);
        setSummary(msg.summary);
        setRunning(false);
      } else if (msg.type === 'runnerError') {
        setRunnerError(msg.error);
        setRunning(false);
      }
    });
    postToHost({ type: 'ready' });
    return unsub;
  }, []);

  return (
    <div className="lp-app">
      <div className="lp-topbar">
        <div>
          <strong>Collection Runner:</strong> {collectionName}
          {folderName ? ` / ${folderName}` : ''}{' '}
          <span className="lp-badge">{requestCount} requests</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <select
            value={activeEnvironmentId ?? ''}
            onChange={(e) => {
              const id = e.target.value || null;
              setActiveEnvironmentId(id);
              postToHost({ type: 'setActiveEnvironment', environmentId: id });
            }}
            disabled={running}
          >
            <option value="">No Environment</option>
            {environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name}
              </option>
            ))}
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
            Delay (ms)
            <input
              type="number"
              min={0}
              max={10000}
              value={delayMs}
              onChange={(e) => setDelayMs(Math.max(0, Number(e.target.value) || 0))}
              style={{ width: 72 }}
              disabled={running}
            />
          </label>

          {running ? (
            <button
              type="button"
              className="danger"
              onClick={() => postToHost({ type: 'stopRunner' })}
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={requestCount === 0}
              onClick={() => {
                setRunning(true);
                postToHost({ type: 'startRunner', delayMs });
              }}
            >
              Run Collection
            </button>
          )}
        </div>
      </div>

      <div className="lp-tab-panel">
        {runnerError && (
          <div className="lp-banner error">
            <span>Collection run failed: {runnerError}</span>
          </div>
        )}
        {!summary ? (
          <div className="lp-empty">
            <div>Click <strong>Run Collection</strong> to execute all requests sequentially.</div>
            <div style={{ fontSize: 12 }}>
              Environment updates from <code>pm.environment.set()</code> automatically flow to subsequent requests.
            </div>
          </div>
        ) : (
          <>
            <div className="lp-kpi-grid">
              <div className="lp-kpi">
                <div className="lp-kpi-label">Progress</div>
                <div className="lp-kpi-value">
                  {summary.completedRequests} / {summary.totalRequests}
                </div>
              </div>
              <div className="lp-kpi">
                <div className="lp-kpi-label">Passed Tests</div>
                <div className="lp-kpi-value" style={{ color: 'var(--lp-green)' }}>
                  {summary.passedTests}
                </div>
              </div>
              <div className="lp-kpi">
                <div className="lp-kpi-label">Failed Tests</div>
                <div
                  className="lp-kpi-value"
                  style={{ color: summary.failedTests > 0 ? 'var(--lp-red)' : undefined }}
                >
                  {summary.failedTests}
                </div>
              </div>
              <div className="lp-kpi">
                <div className="lp-kpi-label">Failed Requests</div>
                <div
                  className="lp-kpi-value"
                  style={{ color: summary.failedRequests > 0 ? 'var(--lp-red)' : undefined }}
                >
                  {summary.failedRequests}
                </div>
              </div>
            </div>

            {summary.aborted && (
              <div className="lp-banner">Run stopped by user.</div>
            )}

            <table className="lp-kv-table">
              <thead>
                <tr>
                  <th style={{ width: 70 }}>Method</th>
                  <th>Request</th>
                  <th style={{ width: 110 }}>Status</th>
                  <th style={{ width: 80 }}>Time</th>
                  <th style={{ width: 110 }}>Tests</th>
                </tr>
              </thead>
              <tbody>
                {summary.results.map((r, idx) => (
                  <React.Fragment key={`${r.requestId}-${idx}`}>
                    <tr>
                      <td className={`method-${r.method}`} style={{ fontFamily: 'var(--lp-mono)', fontWeight: 700 }}>
                        {r.method}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.requestName}</div>
                        <div style={{ fontSize: 11, color: 'var(--lp-fg-muted)', fontFamily: 'var(--lp-mono)' }}>
                          {r.url}
                        </div>
                        {r.error && (
                          <div style={{ fontSize: 11, color: 'var(--lp-red)', marginTop: 2 }}>
                            {r.error}
                          </div>
                        )}
                      </td>
                      <td style={{ fontFamily: 'var(--lp-mono)' }}>
                        {r.statusCode ? `${r.statusCode} ${r.statusText ?? ''}` : 'ERR'}
                      </td>
                      <td>{r.durationMs} ms</td>
                      <td>
                        {r.testResults.length === 0 ? (
                          <span style={{ color: 'var(--lp-fg-muted)' }}>—</span>
                        ) : (
                          <span className={`lp-badge ${r.failedTests > 0 ? 'fail' : 'pass'}`}>
                            {r.passedTests}/{r.testResults.length}
                          </span>
                        )}
                      </td>
                    </tr>
                    {r.testResults.map((t, tIdx) => (
                      <tr key={`${r.requestId}-t-${tIdx}`}>
                        <td />
                        <td colSpan={4} style={{ fontSize: 12, paddingLeft: 16 }}>
                          <span className={`lp-badge ${t.passed ? 'pass' : 'fail'}`} style={{ marginRight: 8 }}>
                            {t.passed ? 'PASS' : 'FAIL'}
                          </span>
                          {t.name}
                          {t.error && (
                            <span style={{ color: 'var(--lp-red)', marginLeft: 8 }}>
                              — {t.error}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
};
