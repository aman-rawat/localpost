import React from 'react';
import {
  CollectionRunItemResult,
  CollectionRunSummary,
  Environment,
} from '../../../src/shared/types';
import { postToHost, subscribeHostMessages } from '../vscodeApi';

type RunnerFilter = 'all' | 'failed' | 'passed';
type DetailTab = 'body' | 'headers' | 'console' | 'tests';

function isItemFailed(item: CollectionRunItemResult): boolean {
  return Boolean(item.error) || item.failedTests > 0 || !item.statusCode;
}

function formatPreviewBody(body?: string, contentType?: string): string {
  if (!body) return '(empty response body)';
  const looksJson =
    contentType?.toLowerCase().includes('json') ||
    (body.trim().startsWith('{') && body.trim().endsWith('}')) ||
    (body.trim().startsWith('[') && body.trim().endsWith(']'));
  if (looksJson) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body;
    }
  }
  return body;
}

export const CollectionRunnerView: React.FC = () => {
  const [collectionId, setCollectionId] = React.useState('');
  const [collectionName, setCollectionName] = React.useState('');
  const [folderName, setFolderName] = React.useState<string | undefined>();
  const [requestCount, setRequestCount] = React.useState(0);
  const [environments, setEnvironments] = React.useState<Environment[]>([]);
  const [activeEnvironmentId, setActiveEnvironmentId] = React.useState<string | null>(null);
  const [delayMs, setDelayMs] = React.useState(0);
  const [running, setRunning] = React.useState(false);
  const [runnerError, setRunnerError] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState<CollectionRunSummary | null>(null);

  const [statusFilter, setStatusFilter] = React.useState<RunnerFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [expandedRowKey, setExpandedRowKey] = React.useState<string | null>(null);
  const [detailTab, setDetailTab] = React.useState<DetailTab>('body');

  React.useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      if (msg.type === 'initRunner') {
        setCollectionId(msg.collectionId);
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

  const failedItems = React.useMemo(
    () => (summary ? summary.results.filter(isItemFailed) : []),
    [summary],
  );
  const passedItems = React.useMemo(
    () => (summary ? summary.results.filter((r) => !isItemFailed(r)) : []),
    [summary],
  );

  const filteredResults = React.useMemo(() => {
    if (!summary) return [];
    const q = searchQuery.trim().toLowerCase();
    return summary.results.filter((r) => {
      if (statusFilter === 'failed' && !isItemFailed(r)) return false;
      if (statusFilter === 'passed' && isItemFailed(r)) return false;
      if (!q) return true;
      return (
        r.requestName.toLowerCase().includes(q) ||
        r.url.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q)
      );
    });
  }, [summary, statusFilter, searchQuery]);

  const progressPct =
    summary && summary.totalRequests > 0
      ? Math.round((summary.completedRequests / summary.totalRequests) * 100)
      : 0;

  const startRun = (filterRequestIds?: string[]): void => {
    setRunning(true);
    setExpandedRowKey(null);
    postToHost({ type: 'startRunner', delayMs, filterRequestIds });
  };

  return (
    <div className="lp-app">
      <div className="lp-topbar">
        <div className="lp-topbar-left">
          <strong>Collection Runner:</strong> {collectionName}
          {folderName ? ` / ${folderName}` : ''}{' '}
          <span className="lp-badge">{requestCount} requests</span>
        </div>

        <div className="lp-topbar-right">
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

          {!running && summary && failedItems.length > 0 && (
            <button
              type="button"
              onClick={() => startRun(failedItems.map((f) => f.requestId))}
              title="Re-run only the failed requests"
            >
              Re-run Failed ({failedItems.length})
            </button>
          )}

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
              onClick={() => startRun()}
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
            <div>
              Click <strong>Run Collection</strong> to execute all requests sequentially.
            </div>
            <div style={{ fontSize: 12 }}>
              Environment updates from <code>pm.environment.set()</code> automatically flow to
              subsequent requests.
            </div>
          </div>
        ) : (
          <>
            <div className="lp-runner-progress-track" aria-label={`Progress ${progressPct}%`}>
              <div
                className={`lp-runner-progress-fill ${summary.failedRequests > 0 ? 'has-fail' : ''}`}
                style={{ width: `${progressPct}%` }}
              />
            </div>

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

            {summary.aborted && <div className="lp-banner">Run stopped by user.</div>}

            <div className="lp-runner-filter-bar">
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={statusFilter === 'all' ? 'primary' : 'ghost'}
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  onClick={() => setStatusFilter('all')}
                >
                  All ({summary.results.length})
                </button>
                <button
                  type="button"
                  className={statusFilter === 'failed' ? 'primary' : 'ghost'}
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  onClick={() => setStatusFilter('failed')}
                >
                  Failed ({failedItems.length})
                </button>
                <button
                  type="button"
                  className={statusFilter === 'passed' ? 'primary' : 'ghost'}
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  onClick={() => setStatusFilter('passed')}
                >
                  Passed ({passedItems.length})
                </button>
              </div>

              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter requests by name or URL..."
                style={{ width: 240, fontSize: 12, padding: '4px 8px' }}
              />
            </div>

            <table className="lp-kv-table">
              <thead>
                <tr>
                  <th style={{ width: 28 }} />
                  <th style={{ width: 70 }}>Method</th>
                  <th>Request</th>
                  <th style={{ width: 110 }}>Status</th>
                  <th style={{ width: 80 }}>Time</th>
                  <th style={{ width: 100 }}>Tests</th>
                  <th style={{ width: 64 }} />
                </tr>
              </thead>
              <tbody>
                {filteredResults.map((r, idx) => {
                  const rowKey = `${r.requestId}-${idx}`;
                  const isExpanded = expandedRowKey === rowKey;
                  const failed = isItemFailed(r);
                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        className={`lp-runner-row ${failed ? 'failed' : ''}`}
                        onClick={() => {
                          setExpandedRowKey(isExpanded ? null : rowKey);
                          if (!isExpanded) setDetailTab(r.failedTests > 0 ? 'tests' : 'body');
                        }}
                      >
                        <td style={{ textAlign: 'center', color: 'var(--lp-fg-muted)' }}>
                          {isExpanded ? '▾' : '▸'}
                        </td>
                        <td
                          className={`method-${r.method}`}
                          style={{ fontFamily: 'var(--lp-mono)', fontWeight: 700 }}
                        >
                          {r.method}
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>
                            {r.folderPath.length > 0 && (
                              <span style={{ color: 'var(--lp-fg-muted)', fontWeight: 400 }}>
                                {r.folderPath.join(' / ')} /{' '}
                              </span>
                            )}
                            {r.requestName}
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              color: 'var(--lp-fg-muted)',
                              fontFamily: 'var(--lp-mono)',
                            }}
                          >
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
                        <td onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="ghost"
                            style={{ fontSize: 11, padding: '2px 6px' }}
                            title="Open this request in a tab"
                            onClick={() => {
                              if (collectionId) {
                                postToHost({
                                  type: 'openCollectionRequest',
                                  collectionId,
                                  requestId: r.requestId,
                                });
                              }
                            }}
                          >
                            Open
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="lp-runner-detail-row">
                          <td colSpan={7}>
                            <div className="lp-runner-drawer">
                              <div className="lp-runner-drawer-tabs">
                                <button
                                  type="button"
                                  className={detailTab === 'body' ? 'primary' : 'ghost'}
                                  style={{ fontSize: 11, padding: '2px 8px' }}
                                  onClick={() => setDetailTab('body')}
                                >
                                  Body
                                </button>
                                <button
                                  type="button"
                                  className={detailTab === 'headers' ? 'primary' : 'ghost'}
                                  style={{ fontSize: 11, padding: '2px 8px' }}
                                  onClick={() => setDetailTab('headers')}
                                >
                                  Headers ({r.responseHeaders?.length ?? 0})
                                </button>
                                <button
                                  type="button"
                                  className={detailTab === 'console' ? 'primary' : 'ghost'}
                                  style={{ fontSize: 11, padding: '2px 8px' }}
                                  onClick={() => setDetailTab('console')}
                                >
                                  Console ({r.consoleLogs?.length ?? 0})
                                </button>
                                <button
                                  type="button"
                                  className={detailTab === 'tests' ? 'primary' : 'ghost'}
                                  style={{ fontSize: 11, padding: '2px 8px' }}
                                  onClick={() => setDetailTab('tests')}
                                >
                                  Tests ({r.testResults.length})
                                </button>
                              </div>

                              {detailTab === 'body' && (
                                <pre className="lp-pre lp-runner-drawer-pre">
                                  {formatPreviewBody(r.responseBodyPreview, r.responseContentType)}
                                </pre>
                              )}

                              {detailTab === 'headers' && (
                                <div className="lp-runner-drawer-list">
                                  {(r.responseHeaders ?? []).length === 0 ? (
                                    <div style={{ color: 'var(--lp-fg-muted)', fontSize: 12 }}>
                                      No response headers captured.
                                    </div>
                                  ) : (
                                    <table className="lp-kv-table">
                                      <tbody>
                                        {(r.responseHeaders ?? []).map((h, hi) => (
                                          <tr key={`${h.key}-${hi}`}>
                                            <td
                                              style={{
                                                width: '32%',
                                                fontFamily: 'var(--lp-mono)',
                                                fontSize: 11,
                                                fontWeight: 600,
                                              }}
                                            >
                                              {h.key}
                                            </td>
                                            <td
                                              style={{
                                                fontFamily: 'var(--lp-mono)',
                                                fontSize: 11,
                                                wordBreak: 'break-all',
                                              }}
                                            >
                                              {h.value}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  )}
                                </div>
                              )}

                              {detailTab === 'console' && (
                                <div className="lp-runner-drawer-list">
                                  {(r.consoleLogs ?? []).length === 0 ? (
                                    <div style={{ color: 'var(--lp-fg-muted)', fontSize: 12 }}>
                                      No script console logs.
                                    </div>
                                  ) : (
                                    (r.consoleLogs ?? []).map((entry, ci) => (
                                      <div
                                        key={ci}
                                        style={{
                                          fontFamily: 'var(--lp-mono)',
                                          fontSize: 11,
                                          color:
                                            entry.level === 'error'
                                              ? 'var(--lp-red)'
                                              : entry.level === 'warn'
                                                ? 'var(--lp-orange)'
                                                : 'var(--lp-fg)',
                                        }}
                                      >
                                        [{entry.level.toUpperCase()}] {entry.message}
                                      </div>
                                    ))
                                  )}
                                </div>
                              )}

                              {detailTab === 'tests' && (
                                <div className="lp-runner-drawer-list">
                                  {r.testResults.length === 0 ? (
                                    <div style={{ color: 'var(--lp-fg-muted)', fontSize: 12 }}>
                                      No test assertions in this request.
                                    </div>
                                  ) : (
                                    r.testResults.map((t, ti) => (
                                      <div key={ti} style={{ fontSize: 12, padding: '2px 0' }}>
                                        <span
                                          className={`lp-badge ${t.passed ? 'pass' : 'fail'}`}
                                          style={{ marginRight: 8 }}
                                        >
                                          {t.passed ? 'PASS' : 'FAIL'}
                                        </span>
                                        {t.name}
                                        {t.error && (
                                          <span style={{ color: 'var(--lp-red)', marginLeft: 8 }}>
                                            {t.error}
                                          </span>
                                        )}
                                      </div>
                                    ))
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
};
