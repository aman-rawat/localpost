import React from 'react';
import { HttpResponseData, ResolvedVariableInfo } from '../../../src/shared/types';
import { buildJsonFindSegments } from '../../../src/core/http/responseHighlight';
import { JsonTreeView } from './JsonTreeView';
import { VariablePill } from './VariablePill';

interface ResponseViewerProps {
  loading: boolean;
  response?: HttpResponseData;
  error?: {
    message: string;
    code?: string;
    canDisableSslVerify?: boolean;
  };
  wordWrap: boolean;
  onToggleWordWrap: () => void;
  onCopyBody: (text: string) => void;
  onCopyText: (text: string, label: string) => void;
  onSaveBody: (content: string, isBase64: boolean, ext: string) => void;
  onOpenInEditor: (content: string, language: string) => void;
  onDisableSslAndRetry: () => void;
  hasActiveEnvironment: boolean;
  activeEnvironmentName?: string;
  collectionId?: string;
  collectionName?: string;
  variableLookup: Record<string, ResolvedVariableInfo>;
  onUpsertVariable: (payload: {
    scope: 'environment' | 'globals' | 'collection';
    collectionId?: string;
    key: string;
    value: string;
    secret: boolean;
  }) => void;
  onOpenVariableEditor: (source: 'environment' | 'global' | 'collection') => void;
}

type RespTab = 'body' | 'headers' | 'cookies' | 'tests' | 'console';
type BodyViewMode = 'pretty' | 'tree' | 'raw' | 'preview';
type SearchMode = 'find' | 'filter';

export const ResponseViewer: React.FC<ResponseViewerProps> = ({
  loading,
  response,
  error,
  wordWrap,
  onToggleWordWrap,
  onCopyBody,
  onCopyText,
  onSaveBody,
  onOpenInEditor,
  onDisableSslAndRetry,
  hasActiveEnvironment,
  activeEnvironmentName,
  collectionId,
  collectionName,
  variableLookup,
  onUpsertVariable,
  onOpenVariableEditor,
}) => {
  const [tab, setTab] = React.useState<RespTab>('body');
  const [bodyMode, setBodyMode] = React.useState<BodyViewMode>('pretty');
  const [search, setSearch] = React.useState('');
  const [searchMode, setSearchMode] = React.useState<SearchMode>('find');
  const [activeMatchIdx, setActiveMatchIdx] = React.useState(0);
  const [showSentHeaders, setShowSentHeaders] = React.useState(false);
  const [showTimingPopover, setShowTimingPopover] = React.useState(false);
  const [elapsedMs, setElapsedMs] = React.useState(0);

  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const bodyContainerRef = React.useRef<HTMLDivElement>(null);
  const timingPopoverRef = React.useRef<HTMLDivElement>(null);

  // Live sending elapsed timer
  React.useEffect(() => {
    if (!loading) {
      setElapsedMs(0);
      return;
    }
    const started = performance.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - started));
    }, 100);
    return () => window.clearInterval(id);
  }, [loading]);

  // Dismiss timing popover on Escape or click outside
  React.useEffect(() => {
    if (!showTimingPopover) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setShowTimingPopover(false);
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (timingPopoverRef.current && !timingPopoverRef.current.contains(e.target as Node)) {
        setShowTimingPopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [showTimingPopover]);

  // Cmd/Ctrl+F focuses response search when response is visible and no modal is open
  React.useEffect(() => {
    if (!response) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (document.querySelector('.lp-modal-backdrop')) return;
        e.preventDefault();
        setTab('body');
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [response]);

  const isJson = Boolean(
    response &&
      (response.contentType.toLowerCase().includes('json') ||
        looksLikeJson(response.bodyText)),
  );

  const parsedJson = React.useMemo(() => {
    if (!response || !isJson || response.isBinary || response.isLargeBody) return undefined;
    try {
      return { ok: true as const, data: JSON.parse(response.bodyText) as unknown };
    } catch {
      return undefined;
    }
  }, [response, isJson]);

  // Reset from tree mode if a non-JSON response arrives
  React.useEffect(() => {
    if (bodyMode === 'tree' && !parsedJson) {
      setBodyMode('pretty');
    }
  }, [bodyMode, parsedJson]);

  const prettyText = React.useMemo(() => {
    if (!response) return '';
    if (response.isBinary || response.isLargeBody) return response.bodyText;
    if (parsedJson) {
      return JSON.stringify(parsedJson.data, null, 2);
    }
    return response.bodyText;
  }, [response, parsedJson]);

  const displayedSource = React.useMemo(() => {
    if (!response) return '';
    if (response.isLargeBody) return response.bodyText.slice(0, 500_000);
    return bodyMode === 'pretty' ? prettyText : response.bodyText;
  }, [response, bodyMode, prettyText]);

  const totalMatches = React.useMemo(() => {
    const q = search.trim();
    if (!q || searchMode !== 'find' || bodyMode === 'preview' || bodyMode === 'tree') return 0;
    return countMatches(displayedSource, q);
  }, [displayedSource, search, searchMode, bodyMode]);

  React.useEffect(() => {
    setActiveMatchIdx(0);
  }, [search, searchMode, bodyMode, response]);

  // Scroll active Find match into view
  React.useEffect(() => {
    if (searchMode !== 'find' || totalMatches === 0) return;
    const container = bodyContainerRef.current;
    if (!container) return;
    const activeEl = container.querySelector('mark.lp-find-match.active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [activeMatchIdx, totalMatches, searchMode, search]);

  const stepMatch = (delta: number): void => {
    if (totalMatches === 0) return;
    setActiveMatchIdx((prev) => (prev + delta + totalMatches) % totalMatches);
  };

  if (loading) {
    return (
      <div className="lp-empty">
        <div className="lp-spinner" aria-hidden="true" />
        <div style={{ fontWeight: 600 }}>
          Sending request... <span className="lp-elapsed">{(elapsedMs / 1000).toFixed(1)}s</span>
        </div>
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
  const isXml = response.contentType.toLowerCase().includes('xml');

  const passedTests = response.testResults.filter((t) => t.passed).length;
  const failedTests = response.testResults.length - passedTests;

  const suggestedExt = isJson
    ? 'json'
    : isHtml
      ? 'html'
      : isXml
        ? 'xml'
        : isImage
          ? response.contentType.split('/')[1]?.split(';')[0] || 'png'
          : 'txt';

  const editorLanguage = isJson ? 'json' : isHtml ? 'html' : isXml ? 'xml' : 'plaintext';

  const timingPhases = [
    { label: 'DNS Lookup', ms: response.timing.dnsMs, color: 'var(--lp-blue)' },
    { label: 'TCP Connect', ms: response.timing.tcpMs, color: 'var(--lp-purple)' },
    ...(response.timing.tlsMs > 0
      ? [{ label: 'TLS Handshake', ms: response.timing.tlsMs, color: 'var(--lp-orange)' }]
      : []),
    { label: 'Waiting (TTFB)', ms: response.timing.firstByteMs, color: 'var(--lp-green)' },
    { label: 'Content Download', ms: response.timing.downloadMs, color: 'var(--lp-yellow)' },
  ];
  const timingTotal = Math.max(1, response.timing.totalMs);

  const renderLinesBody = (): React.ReactNode => {
    const query = search.trim();
    const isFilter = searchMode === 'filter' && query.length > 0;
    const rawLines = displayedSource.split('\n');
    const visibleLines = isFilter
      ? rawLines
          .map((text, idx) => ({ text, lineNo: idx + 1 }))
          .filter((l) => l.text.toLowerCase().includes(query.toLowerCase()))
      : rawLines.map((text, idx) => ({ text, lineNo: idx + 1 }));

    const matchCounter = { current: 0 };
    const highlightJson = bodyMode === 'pretty' && isJson && !response.isLargeBody;

    return (
      <div
        ref={bodyContainerRef}
        className={`lp-code-lines ${wordWrap ? 'wrap' : 'nowrap'}`}
      >
        {visibleLines.length === 0 ? (
          <div className="lp-empty" style={{ minHeight: 80 }}>
            No lines matched &quot;{query}&quot;.
          </div>
        ) : (
          visibleLines.map(({ text, lineNo }) => (
            <div key={lineNo} className="lp-code-line">
              <span className="lp-line-no" aria-hidden="true">
                {lineNo}
              </span>
              <span className="lp-line-text">
                {highlightJson
                  ? renderHighlightedJsonLine(
                      text,
                      searchMode === 'find' ? query : '',
                      matchCounter,
                      activeMatchIdx,
                    )
                  : renderPlainWithFind(
                      text,
                      searchMode === 'find' ? query : '',
                      matchCounter,
                      activeMatchIdx,
                    )}
                {text.length === 0 ? '\u00a0' : null}
              </span>
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="lp-resp-meta">
        <div className="lp-resp-stats">
          <span className={`lp-status-pill ${statusClass}`}>
            {response.statusCode} {response.statusText}
          </span>

          <div className="lp-popover-wrap" ref={timingPopoverRef}>
            <button
              type="button"
              className="ghost lp-timing-trigger"
              onClick={() => setShowTimingPopover((v) => !v)}
              title="Click to inspect timing breakdown"
            >
              Time: <strong style={{ color: 'var(--lp-fg)' }}>{response.timing.totalMs} ms</strong> ▾
            </button>

            {showTimingPopover && (
              <div className="lp-popover lp-timing-popover">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>Timing Breakdown</strong>
                  <span style={{ fontFamily: 'var(--lp-mono)', fontSize: 12 }}>
                    {response.timing.totalMs} ms total
                  </span>
                </div>
                <div className="lp-timing-rows">
                  {timingPhases.map((phase) => {
                    const pct = Math.max(2, Math.round((phase.ms / timingTotal) * 100));
                    return (
                      <div key={phase.label} className="lp-timing-row">
                        <span className="lp-timing-label">{phase.label}</span>
                        <div className="lp-timing-bar-track">
                          <div
                            className="lp-timing-bar-fill"
                            style={{ width: `${Math.min(100, pct)}%`, background: phase.color }}
                          />
                        </div>
                        <span className="lp-timing-ms">{phase.ms} ms</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <span style={{ color: 'var(--lp-fg-muted)' }}>
            Size: <strong style={{ color: 'var(--lp-fg)' }}>{formatBytes(response.sizeBytes)}</strong>
          </span>
          {response.redirectCount > 0 && (
            <span style={{ color: 'var(--lp-blue)' }}>
              {response.redirectCount} redirect{response.redirectCount === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {!response.isBinary && (
            <>
              <button
                type="button"
                className="ghost"
                onClick={() => onCopyBody(bodyMode === 'pretty' ? prettyText : response.bodyText)}
              >
                Copy Body
              </button>
              <button
                type="button"
                className="ghost"
                title="Open response in a native VS Code editor tab"
                onClick={() =>
                  onOpenInEditor(
                    bodyMode === 'pretty' ? prettyText : response.bodyText,
                    editorLanguage,
                  )
                }
              >
                Open in Editor
              </button>
            </>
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
        <div className="lp-banner" style={{ margin: '6px 12px 0', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span>Unresolved variables sent verbatim:</span>
            {response.unresolvedVariables.map((v) => (
              <VariablePill
                key={v}
                name={v}
                info={variableLookup[v]}
                hasActiveEnvironment={hasActiveEnvironment}
                activeEnvironmentName={activeEnvironmentName}
                collectionId={collectionId}
                collectionName={collectionName}
                onUpsertVariable={onUpsertVariable}
                onOpenVariableEditor={onOpenVariableEditor}
              />
            ))}
          </div>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 0', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`ghost ${bodyMode === 'pretty' ? 'primary' : ''}`}
              style={{ fontSize: 11, padding: '2px 7px' }}
              onClick={() => setBodyMode('pretty')}
            >
              Pretty
            </button>
            {parsedJson && (
              <button
                type="button"
                className={`ghost ${bodyMode === 'tree' ? 'primary' : ''}`}
                style={{ fontSize: 11, padding: '2px 7px' }}
                onClick={() => setBodyMode('tree')}
              >
                Tree
              </button>
            )}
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

            {(bodyMode === 'pretty' || bodyMode === 'raw') && (
              <button
                type="button"
                className={`ghost ${wordWrap ? 'lp-toggle-on' : ''}`}
                style={{ fontSize: 11, padding: '2px 7px' }}
                title="Toggle line wrapping"
                onClick={onToggleWordWrap}
              >
                Wrap
              </button>
            )}

            {bodyMode !== 'preview' && (
              <div className="lp-find-bar">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchMode === 'find') {
                      e.preventDefault();
                      stepMatch(e.shiftKey ? -1 : 1);
                    } else if (e.key === 'Escape') {
                      setSearch('');
                    }
                  }}
                  placeholder={searchMode === 'find' ? 'Find (Cmd/Ctrl+F)...' : 'Filter lines...'}
                  style={{ width: 145, fontSize: 11, padding: '2px 6px' }}
                />
                {searchMode === 'find' && bodyMode !== 'tree' && search.trim() && (
                  <>
                    <span className="lp-find-count">
                      {totalMatches === 0 ? '0 / 0' : `${activeMatchIdx + 1} / ${totalMatches}`}
                    </span>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 10, padding: '1px 4px' }}
                      disabled={totalMatches === 0}
                      onClick={() => stepMatch(-1)}
                      title="Previous match (Shift+Enter)"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 10, padding: '1px 4px' }}
                      disabled={totalMatches === 0}
                      onClick={() => stepMatch(1)}
                      title="Next match (Enter)"
                    >
                      ▼
                    </button>
                  </>
                )}
                {bodyMode !== 'tree' && (
                  <button
                    type="button"
                    className={`ghost ${searchMode === 'filter' ? 'lp-toggle-on' : ''}`}
                    style={{ fontSize: 10, padding: '2px 5px' }}
                    title="Switch between in-place Find and line Filter"
                    onClick={() => setSearchMode((m) => (m === 'find' ? 'filter' : 'find'))}
                  >
                    {searchMode === 'find' ? 'Find' : 'Filter'}
                  </button>
                )}
              </div>
            )}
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
              <div style={{ fontSize: 12 }}>
                {formatBytes(response.sizeBytes)} — use &quot;Save Response&quot; to download locally.
              </div>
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
          ) : bodyMode === 'tree' && parsedJson ? (
            <JsonTreeView
              data={parsedJson.data}
              searchQuery={search}
              hasActiveEnvironment={hasActiveEnvironment}
              collectionId={collectionId}
              onCopyText={onCopyText}
              onUpsertVariable={onUpsertVariable}
            />
          ) : (
            renderLinesBody()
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
                <th style={{ width: '32%' }}>Header</th>
                <th>Value</th>
                <th style={{ width: 58 }} />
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
                  <td>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11, padding: '2px 6px' }}
                      onClick={() => onCopyText(h.value, `header ${h.key}`)}
                    >
                      Copy
                    </button>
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
                  <th style={{ width: 58 }} />
                </tr>
              </thead>
              <tbody>
                {response.cookies.map((c, i) => (
                  <tr key={`${c.name}-${i}`}>
                    <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12 }}>{c.name}</td>
                    <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, wordBreak: 'break-all' }}>
                      {c.value}
                    </td>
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
                    <td>
                      <button
                        type="button"
                        className="ghost"
                        style={{ fontSize: 11, padding: '2px 6px' }}
                        onClick={() => onCopyText(c.value, `cookie ${c.name}`)}
                      >
                        Copy
                      </button>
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

function countMatches(text: string, query: string): number {
  const lower = text.toLowerCase();
  const qLower = query.toLowerCase();
  let count = 0;
  let pos = 0;
  while ((pos = lower.indexOf(qLower, pos)) !== -1) {
    count++;
    pos += qLower.length;
  }
  return count;
}

function renderPlainWithFind(
  text: string,
  query: string,
  matchCounter: { current: number },
  activeMatchIdx: number,
): React.ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const qLower = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let idx = lower.indexOf(qLower, start);
  let k = 0;

  while (idx !== -1) {
    if (idx > start) parts.push(text.slice(start, idx));
    const thisMatch = matchCounter.current++;
    parts.push(
      <mark
        key={k++}
        className={`lp-find-match ${thisMatch === activeMatchIdx ? 'active' : ''}`}
      >
        {text.slice(idx, idx + query.length)}
      </mark>,
    );
    start = idx + query.length;
    idx = lower.indexOf(qLower, start);
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts.length > 0 ? parts : text;
}

function renderHighlightedJsonLine(
  lineText: string,
  query: string,
  matchCounter: { current: number },
  activeMatchIdx: number,
): React.ReactNode[] {
  const segments = buildJsonFindSegments(lineText, query, matchCounter, activeMatchIdx);
  return segments.map((seg, idx) => {
    const content =
      seg.matchIndex !== undefined ? (
        <mark className={`lp-find-match ${seg.isActiveMatch ? 'active' : ''}`}>
          {seg.text}
        </mark>
      ) : (
        seg.text
      );
    return seg.cls ? (
      <span key={idx} className={seg.cls}>
        {content}
      </span>
    ) : (
      <React.Fragment key={idx}>{content}</React.Fragment>
    );
  });
}
