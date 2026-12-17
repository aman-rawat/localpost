import React from 'react';
import { HttpResponseData } from '../../../src/shared/types';

interface ResponseViewerProps {
  loading: boolean;
  response?: HttpResponseData;
  error?: {
    message: string;
    code?: string;
    canDisableSslVerify?: boolean;
  };
  onCopyBody: (text: string) => void;
  onSaveBody: (content: string, isBase64: boolean, ext: string) => void;
  onDisableSslAndRetry: () => void;
}

type RespTab = 'body' | 'headers' | 'cookies' | 'tests' | 'console';
type BodyViewMode = 'pretty' | 'raw' | 'preview';

export const ResponseViewer: React.FC<ResponseViewerProps> = ({
  loading,
  response,
  error,
  onCopyBody,
  onSaveBody,
  onDisableSslAndRetry,
}) => {
  const [tab, setTab] = React.useState<RespTab>('body');
  const [bodyMode, setBodyMode] = React.useState<BodyViewMode>('pretty');
  const [search, setSearch] = React.useState('');
  const [showSentHeaders, setShowSentHeaders] = React.useState(false);

  const isJson = Boolean(
    response &&
      (response.contentType.toLowerCase().includes('json') ||
        looksLikeJson(response.bodyText)),
  );

  const prettyText = React.useMemo(() => {
    if (!response) return '';
    if (response.isBinary || response.isLargeBody) return response.bodyText;
    if (isJson) {
      try {
        return JSON.stringify(JSON.parse(response.bodyText), null, 2);
      } catch {
        return response.bodyText;
      }
    }
    return response.bodyText;
  }, [response, isJson]);

  if (loading) {
    return (
      <div className="lp-empty">
        <div style={{ fontWeight: 600 }}>Sending request...</div>
        <div style={{ fontSize: 12 }}>Waiting for response from server</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="lp-error-card">
        <div style={{ fontWeight: 700, color: 'var(--lp-red)' }}>
          Request Failed {error.code ? `(${error.code})` : ''}
        </div>
        <div style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, whiteSpace: 'pre-wrap' }}>
          {error.message}
        </div>
        {error.canDisableSslVerify && (
          <div style={{ marginTop: 4 }}>
            <button type="button" className="primary" onClick={onDisableSslAndRetry}>
              Disable SSL Verification &amp; Retry
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!response) {
    return (
      <div className="lp-empty">
        <div style={{ fontSize: 14, fontWeight: 600 }}>Ready to send</div>
        <div style={{ fontSize: 12 }}>
          Enter a URL (or paste a cURL command into the URL bar) and press{' '}
          <code>Cmd/Ctrl+Enter</code>
        </div>
      </div>
    );
  }

  const statusClass =
    response.statusCode >= 200 && response.statusCode < 300
      ? 'status-2xx'
      : response.statusCode >= 300 && response.statusCode < 400
        ? 'status-3xx'
        : response.statusCode >= 400 && response.statusCode < 500
          ? 'status-4xx'
          : 'status-5xx';

  const isImage = response.contentType.toLowerCase().startsWith('image/');
  const isHtml = response.contentType.toLowerCase().includes('html');

  const passedTests = response.testResults.filter((t) => t.passed).length;
  const failedTests = response.testResults.length - passedTests;

  const timingTooltip = [
    `DNS: ${response.timing.dnsMs} ms`,
    `TCP: ${response.timing.tcpMs} ms`,
    response.timing.tlsMs > 0 ? `TLS: ${response.timing.tlsMs} ms` : null,
    `TTFB: ${response.timing.firstByteMs} ms`,
    `Download: ${response.timing.downloadMs} ms`,
    `Total: ${response.timing.totalMs} ms`,
  ]
    .filter(Boolean)
    .join('\n');

  const suggestedExt = isJson
    ? 'json'
    : isHtml
      ? 'html'
      : response.contentType.includes('xml')
        ? 'xml'
        : isImage
          ? response.contentType.split('/')[1]?.split(';')[0] || 'png'
          : 'txt';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="lp-resp-meta">
        <div className="lp-resp-stats">
          <span className={`lp-status-pill ${statusClass}`}>
            {response.statusCode} {response.statusText}
          </span>
          <span title={timingTooltip} style={{ color: 'var(--lp-fg-muted)' }}>
            Time: <strong style={{ color: 'var(--lp-fg)' }}>{response.timing.totalMs} ms</strong>
          </span>
          <span style={{ color: 'var(--lp-fg-muted)' }}>
            Size: <strong style={{ color: 'var(--lp-fg)' }}>{formatBytes(response.sizeBytes)}</strong>
          </span>
          {response.redirectCount > 0 && (
            <span style={{ color: 'var(--lp-blue)' }}>
              {response.redirectCount} redirect{response.redirectCount === 1 ? '' : 's'}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {!response.isBinary && (
            <button
              type="button"
              className="ghost"
              onClick={() => onCopyBody(bodyMode === 'pretty' ? prettyText : response.bodyText)}
            >
              Copy Body
            </button>
          )}
          <button
            type="button"
            className="ghost"
            onClick={() =>
              onSaveBody(
                response.isBinary && response.bodyBase64 ? response.bodyBase64 : response.bodyText,
                Boolean(response.isBinary && response.bodyBase64),
                suggestedExt,
              )
            }
          >
            Save Response
          </button>
        </div>
      </div>

      {response.unresolvedVariables.length > 0 && (
        <div className="lp-banner" style={{ margin: '6px 12px 0' }}>
          <span>
            Unresolved variables sent verbatim:{' '}
            <strong>{response.unresolvedVariables.map((v) => `{{${v}}}`).join(', ')}</strong>
          </span>
        </div>
      )}

      {response.scriptError && (
        <div className="lp-banner error" style={{ margin: '6px 12px 0' }}>
          <span>{response.scriptError}</span>
        </div>
      )}

      <div className="lp-tabs">
        <div className="lp-tab-list">
          <button
            type="button"
            className={`lp-tab ${tab === 'body' ? 'active' : ''}`}
            onClick={() => setTab('body')}
          >
            Body
          </button>
          <button
            type="button"
            className={`lp-tab ${tab === 'headers' ? 'active' : ''}`}
            onClick={() => setTab('headers')}
          >
            Headers <span className="lp-badge">{response.headers.length}</span>
          </button>
          <button
            type="button"
            className={`lp-tab ${tab === 'cookies' ? 'active' : ''}`}
            onClick={() => setTab('cookies')}
          >
            Cookies <span className="lp-badge">{response.cookies.length}</span>
          </button>
          <button
            type="button"
            className={`lp-tab ${tab === 'tests' ? 'active' : ''}`}
            onClick={() => setTab('tests')}
          >
            Test Results{' '}
            {response.testResults.length > 0 && (
              <span className={`lp-badge ${failedTests > 0 ? 'fail' : 'pass'}`}>
                {passedTests}/{response.testResults.length}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`lp-tab ${tab === 'console' ? 'active' : ''}`}
            onClick={() => setTab('console')}
          >
            Console{' '}
            {response.consoleLogs.length > 0 && (
              <span className="lp-badge">{response.consoleLogs.length}</span>
            )}
          </button>
        </div>

        {tab === 'body' && !response.isBinary && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0' }}>
            <button
              type="button"
              className={`ghost ${bodyMode === 'pretty' ? 'primary' : ''}`}
              style={{ fontSize: 11, padding: '2px 7px' }}
              onClick={() => setBodyMode('pretty')}
            >
              Pretty
            </button>
            <button
              type="button"
              className={`ghost ${bodyMode === 'raw' ? 'primary' : ''}`}
              style={{ fontSize: 11, padding: '2px 7px' }}
              onClick={() => setBodyMode('raw')}
            >
              Raw
            </button>
            <button
              type="button"
              className={`ghost ${bodyMode === 'preview' ? 'primary' : ''}`}
              style={{ fontSize: 11, padding: '2px 7px' }}
              onClick={() => setBodyMode('preview')}
            >
              Preview
            </button>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter lines..."
              style={{ width: 140, fontSize: 11, padding: '3px 6px' }}
            />
          </div>
        )}
      </div>

      {tab === 'body' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          {isImage && response.bodyBase64 ? (
            <div className="lp-tab-panel" style={{ alignItems: 'center', justifyContent: 'center' }}>
              <img
                src={`data:${response.contentType.split(';')[0]};base64,${response.bodyBase64}`}
                alt="Response preview"
                style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
              />
            </div>
          ) : response.isBinary ? (
            <div className="lp-empty">
              <div>Binary response ({response.contentType || 'application/octet-stream'})</div>
              <div style={{ fontSize: 12 }}>{formatBytes(response.sizeBytes)} — use "Save Response" to download locally.</div>
            </div>
          ) : bodyMode === 'preview' ? (
            <div className="lp-tab-panel">
              <iframe
                className="lp-preview-iframe"
                sandbox=""
                title="Sandboxed response preview"
                srcDoc={response.bodyText}
              />
            </div>
          ) : response.isLargeBody ? (
            <pre className="lp-pre">{filterText(response.bodyText.slice(0, 500_000), search)}</pre>
          ) : bodyMode === 'pretty' && isJson ? (
            <pre className="lp-pre">{renderHighlightedJson(filterText(prettyText, search))}</pre>
          ) : (
            <pre className="lp-pre">
              {filterText(bodyMode === 'pretty' ? prettyText : response.bodyText, search)}
            </pre>
          )}
        </div>
      )}

      {tab === 'headers' && (
        <div className="lp-tab-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className={!showSentHeaders ? 'primary' : 'ghost'}
              style={{ fontSize: 11 }}
              onClick={() => setShowSentHeaders(false)}
            >
              Response Headers ({response.headers.length})
            </button>
            <button
              type="button"
              className={showSentHeaders ? 'primary' : 'ghost'}
              style={{ fontSize: 11 }}
              onClick={() => setShowSentHeaders(true)}
            >
              Sent Request Headers ({response.sentHeaders.length})
            </button>
          </div>
          <table className="lp-kv-table">
            <thead>
              <tr>
                <th style={{ width: '35%' }}>Header</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {(showSentHeaders ? response.sentHeaders : response.headers).map((h, i) => (
                <tr key={`${h.key}-${i}`}>
                  <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, fontWeight: 600 }}>
                    {h.key}
                  </td>
                  <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, wordBreak: 'break-all' }}>
                    {h.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'cookies' && (
        <div className="lp-tab-panel">
          {response.cookies.length === 0 ? (
            <div className="lp-empty">No Set-Cookie headers returned by this response.</div>
          ) : (
            <table className="lp-kv-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Value</th>
                  <th>Domain</th>
                  <th>Path</th>
                  <th>Flags</th>
                </tr>
              </thead>
              <tbody>
                {response.cookies.map((c, i) => (
                  <tr key={`${c.name}-${i}`}>
                    <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12 }}>{c.name}</td>
                    <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, wordBreak: 'break-all' }}>{c.value}</td>
                    <td style={{ fontSize: 12 }}>{c.domain || '—'}</td>
                    <td style={{ fontSize: 12 }}>{c.path || '/'}</td>
                    <td style={{ fontSize: 11, color: 'var(--lp-fg-muted)' }}>
                      {[
                        c.httpOnly ? 'HttpOnly' : null,
                        c.secure ? 'Secure' : null,
                        c.sameSite ? `SameSite=${c.sameSite}` : null,
                      ]
                        .filter(Boolean)
                        .join(', ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'tests' && (
        <div className="lp-tab-panel">
          {response.testResults.length === 0 ? (
            <div className="lp-empty">
              No test assertions executed. Add <code>pm.test(...)</code> assertions in the Tests tab.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {response.testResults.map((t, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 4,
                    border: `1px solid ${t.passed ? 'rgba(78,201,176,0.35)' : 'rgba(241,76,76,0.45)'}`,
                    background: t.passed ? 'rgba(78,201,176,0.08)' : 'rgba(241,76,76,0.1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                    <span className={`lp-badge ${t.passed ? 'pass' : 'fail'}`}>
                      {t.passed ? 'PASS' : 'FAIL'}
                    </span>
                    <span>{t.name}</span>
                  </div>
                  {t.error && (
                    <div
                      style={{
                        marginTop: 4,
                        fontFamily: 'var(--lp-mono)',
                        fontSize: 12,
                        color: 'var(--lp-red)',
                      }}
                    >
                      {t.error}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'console' && (
        <div className="lp-tab-panel">
          {response.consoleLogs.length === 0 ? (
            <div className="lp-empty">No console output from pre-request or test scripts.</div>
          ) : (
            <div style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {response.consoleLogs.map((entry, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: '3px 6px',
                    borderBottom: '1px solid rgba(128,128,128,0.12)',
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
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function looksLikeJson(text: string): boolean {
  const t = text.trim();
  return (t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function filterText(text: string, query: string): string {
  const q = query.trim().toLowerCase();
  if (!q) return text;
  return text
    .split('\n')
    .filter((line) => line.toLowerCase().includes(q))
    .join('\n');
}

function renderHighlightedJson(jsonText: string): React.ReactNode[] {
  const tokenRx =
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRx.exec(jsonText)) !== null) {
    if (match.index > lastIdx) {
      parts.push(jsonText.slice(lastIdx, match.index));
    }
    const token = match[0];
    let cls = 'json-number';
    if (token.startsWith('"')) {
      cls = match[2] ? 'json-key' : 'json-string';
    } else if (token === 'true' || token === 'false') {
      cls = 'json-boolean';
    } else if (token === 'null') {
      cls = 'json-null';
    }
    parts.push(
      <span key={keyIdx++} className={cls}>
        {token}
      </span>,
    );
    lastIdx = match.index + token.length;
  }

  if (lastIdx < jsonText.length) {
    parts.push(jsonText.slice(lastIdx));
  }
  return parts;
}
