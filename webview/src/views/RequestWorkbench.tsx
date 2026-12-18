import React from 'react';
import {
  ApiRequest,
  BodyMode,
  CodeSnippetLanguage,
  CollectionTargetOption,
  DEFAULT_UI_PREFERENCES,
  Environment,
  HTTP_METHODS,
  HttpMethod,
  HttpResponseData,
  RawBodyLanguage,
  RequestPanelContext,
  ResolvedVariableInfo,
  VariableItem,
} from '../../../src/shared/types';
import {
  extractPathParams,
  syncParamsToUrl,
  syncUrlToParams,
} from '../../../src/core/http/urlParams';
import { extractUnresolvedBySection } from '../../../src/core/variables/extract';
import { postToHost, subscribeHostMessages } from '../vscodeApi';
import { FormDataTable, KeyValueTable } from '../components/KeyValueTable';
import { VariableUrlInput } from '../components/VariableUrlInput';
import { VariablePill } from '../components/VariablePill';
import { CodeEditor } from '../components/CodeEditor';
import { ResponseViewer } from '../components/ResponseViewer';
import { CodeSnippetModal } from '../components/CodeSnippetModal';
import { SaveRequestModal } from '../components/SaveRequestModal';
import { AuthEditor } from '../components/AuthEditor';

type ReqTab =
  | 'params'
  | 'auth'
  | 'headers'
  | 'body'
  | 'prerequest'
  | 'tests'
  | 'settings';

const COMMON_HEADERS = [
  'Accept',
  'Accept-Language',
  'Authorization',
  'Cache-Control',
  'Content-Type',
  'Cookie',
  'If-None-Match',
  'Origin',
  'Referer',
  'User-Agent',
  'X-API-Key',
  'X-Request-ID',
  'X-Requested-With',
];

const PRE_REQUEST_SNIPPETS = [
  {
    label: 'Set env var',
    code: `pm.environment.set('timestamp', String(Date.now()));`,
  },
  {
    label: 'Log request URL',
    code: `console.log('Sending to:', pm.request.url);`,
  },
];

const TEST_SNIPPETS = [
  {
    label: 'Status is 200',
    code: `pm.test('Status code is 200', () => {\n  pm.expect(pm.response.code).to.equal(200);\n});`,
  },
  {
    label: 'Response time < 500ms',
    code: `pm.test('Response time is below 500ms', () => {\n  pm.expect(pm.response.responseTime).to.be.below(500);\n});`,
  },
  {
    label: 'JSON property check',
    code: `pm.test('Body contains expected field', () => {\n  const json = pm.response.json();\n  pm.expect(json).to.have.property('id');\n});`,
  },
  {
    label: 'Save token to env',
    code: `const data = pm.response.json();\nif (data.token) {\n  pm.environment.set('authToken', data.token);\n}`,
  },
];

export const RequestWorkbench: React.FC = () => {
  const [request, setRequest] = React.useState<ApiRequest | null>(null);
  const [context, setContext] = React.useState<RequestPanelContext>({});
  const [isDirty, setIsDirty] = React.useState(false);

  const [environments, setEnvironments] = React.useState<Environment[]>([]);
  const [activeEnvironmentId, setActiveEnvironmentId] = React.useState<string | null>(null);
  const [globals, setGlobals] = React.useState<VariableItem[]>([]);
  const [collectionVariables, setCollectionVariables] = React.useState<VariableItem[]>([]);
  const [collectionTargets, setCollectionTargets] = React.useState<CollectionTargetOption[]>([]);

  const [activeTab, setActiveTab] = React.useState<ReqTab>('params');
  const [splitMode, setSplitMode] = React.useState<'vertical' | 'horizontal'>(
    DEFAULT_UI_PREFERENCES.splitMode,
  );
  const [splitRatio, setSplitRatio] = React.useState(DEFAULT_UI_PREFERENCES.splitRatio);
  const [responseWordWrap, setResponseWordWrap] = React.useState(
    DEFAULT_UI_PREFERENCES.responseWordWrap,
  );
  const splitContainerRef = React.useRef<HTMLDivElement>(null);
  const splitRatioRef = React.useRef(splitRatio);
  splitRatioRef.current = splitRatio;

  const [sending, setSending] = React.useState(false);
  const [response, setResponse] = React.useState<HttpResponseData | undefined>();
  const [requestError, setRequestError] = React.useState<
    { message: string; code?: string; canDisableSslVerify?: boolean } | undefined
  >();

  const [curlNotice, setCurlNotice] = React.useState<string | undefined>();
  const [previousBeforeCurl, setPreviousBeforeCurl] = React.useState<ApiRequest | undefined>();
  const [showVarPopover, setShowVarPopover] = React.useState(false);
  const [varFilter, setVarFilter] = React.useState('');
  const [quickCreateVar, setQuickCreateVar] = React.useState<{
    key: string;
    value: string;
    scope: 'environment' | 'globals' | 'collection';
    secret: boolean;
  } | null>(null);
  const varPopoverRef = React.useRef<HTMLDivElement>(null);
  const [showSaveModal, setShowSaveModal] = React.useState(false);

  const [showCodeModal, setShowCodeModal] = React.useState(false);
  const [codeLang, setCodeLang] = React.useState<CodeSnippetLanguage>('curl');
  const [codeResolveVars, setCodeResolveVars] = React.useState(true);
  const [generatedCode, setGeneratedCode] = React.useState('');

  const [toast, setToast] = React.useState<{ level: 'info' | 'error'; message: string } | null>(
    null,
  );

  const requestRef = React.useRef<ApiRequest | null>(null);
  requestRef.current = request;

  const showToast = React.useCallback((level: 'info' | 'error', message: string) => {
    setToast({ level, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3000);
  }, []);

  React.useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      if (msg.type === 'initRequest') {
        setRequest(msg.request);
        setContext(msg.context);
        setEnvironments(msg.environments);
        setActiveEnvironmentId(msg.activeEnvironmentId);
        setGlobals(msg.globals);
        setCollectionVariables(msg.collectionVariables);
        setCollectionTargets(msg.collectionTargets);
        setIsDirty(msg.isDirty);
        if (msg.uiPreferences) {
          setSplitMode(msg.uiPreferences.splitMode);
          setSplitRatio(msg.uiPreferences.splitRatio);
          setResponseWordWrap(msg.uiPreferences.responseWordWrap);
        }
      } else if (msg.type === 'syncState') {
        setEnvironments(msg.environments);
        setActiveEnvironmentId(msg.activeEnvironmentId);
        setGlobals(msg.globals);
        setCollectionVariables(msg.collectionVariables);
        setCollectionTargets(msg.collectionTargets);
        if (msg.context) {
          setContext(msg.context);
        } else if (msg.inheritedAuth !== undefined) {
          setContext((prev) => ({ ...prev, inheritedAuth: msg.inheritedAuth }));
        }
      } else if (msg.type === 'requestSending') {
        setSending(true);
        setRequestError(undefined);
      } else if (msg.type === 'requestResponse') {
        setSending(false);
        setRequestError(undefined);
        setResponse(msg.response);
      } else if (msg.type === 'requestError') {
        setSending(false);
        setResponse(undefined);
        setRequestError({
          message: msg.error,
          code: msg.code,
          canDisableSslVerify: msg.canDisableSslVerify,
        });
      } else if (msg.type === 'requestCancelled') {
        setSending(false);
        showToast('info', 'Request cancelled');
      } else if (msg.type === 'requestSaved') {
        setRequest(msg.request);
        setContext(msg.context);
        setIsDirty(false);
        setShowSaveModal(false);
      } else if (msg.type === 'curlParsed') {
        setRequest(msg.request);
        setIsDirty(true);
        setCurlNotice(msg.notice);
      } else if (msg.type === 'curlParseError') {
        showToast('error', msg.error);
      } else if (msg.type === 'codeSnippetGenerated') {
        setGeneratedCode(msg.code);
      } else if (msg.type === 'filePicked') {
        setRequest((prev) => {
          if (!prev) return prev;
          let updated: ApiRequest;
          if (msg.target === 'binary') {
            updated = {
              ...prev,
              body: {
                ...prev.body,
                binaryFilePath: msg.filePath,
                binaryUnverifiedFile: false,
              },
            };
          } else {
            updated = {
              ...prev,
              body: {
                ...prev.body,
                formdata: prev.body.formdata.map((row) =>
                  row.id === msg.rowId
                    ? { ...row, filePath: msg.filePath, unverifiedFile: false }
                    : row,
                ),
              },
            };
          }
          postToHost({ type: 'requestChanged', request: updated, isDirty: true });
          setIsDirty(true);
          return updated;
        });
      } else if (msg.type === 'toast') {
        showToast(msg.level, msg.message);
      }
    });

    postToHost({ type: 'ready' });
    return unsub;
  }, [showToast]);

  const updateRequest = React.useCallback((updater: (prev: ApiRequest) => ApiRequest) => {
    setRequest((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      setIsDirty(true);
      postToHost({ type: 'requestChanged', request: next, isDirty: true });
      return next;
    });
  }, []);

  const handleSend = React.useCallback(() => {
    const current = requestRef.current;
    if (!current || sending) return;
    if (/^\s*curl(?:\s|$)/i.test(current.url)) {
      setPreviousBeforeCurl(structuredClone(current));
      postToHost({
        type: 'parseCurl',
        curlText: current.url,
        currentRequest: current,
      });
      return;
    }
    postToHost({ type: 'sendRequest', request: current });
  }, [sending]);

  const handleSaveShortcut = React.useCallback(() => {
    const current = requestRef.current;
    if (!current) return;
    if (context.collectionId) {
      postToHost({ type: 'saveRequest', request: current });
    } else {
      setShowSaveModal(true);
    }
  }, [context.collectionId]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSend();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveShortcut();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSend, handleSaveShortcut]);

  const activeEnv = React.useMemo(
    () => environments.find((e) => e.id === activeEnvironmentId),
    [environments, activeEnvironmentId],
  );

  const variableLookup = React.useMemo(() => {
    const map: Record<string, ResolvedVariableInfo> = {};
    for (const v of globals) {
      if (v.enabled && v.key) {
        map[v.key] = { key: v.key, value: v.value, source: 'global', secret: v.secret };
      }
    }
    for (const v of collectionVariables) {
      if (v.enabled && v.key) {
        map[v.key] = { key: v.key, value: v.value, source: 'collection', secret: v.secret };
      }
    }
    for (const v of activeEnv?.variables ?? []) {
      if (v.enabled && v.key) {
        map[v.key] = { key: v.key, value: v.value, source: 'environment', secret: v.secret };
      }
    }
    return map;
  }, [globals, collectionVariables, activeEnv]);

  const unresolvedBySection = React.useMemo(
    () => (request ? extractUnresolvedBySection(request, variableLookup) : null),
    [request, variableLookup],
  );

  const activeTabUnresolved = React.useMemo(() => {
    if (!unresolvedBySection) return [];
    if (activeTab === 'params') return unresolvedBySection.params;
    if (activeTab === 'auth') return unresolvedBySection.auth;
    if (activeTab === 'headers') return unresolvedBySection.headers;
    if (activeTab === 'body') return unresolvedBySection.body;
    return [];
  }, [unresolvedBySection, activeTab]);

  const handleOpenVariableEditor = React.useCallback(
    (source: 'environment' | 'global' | 'collection') => {
      if (source === 'collection' && context.collectionId) {
        postToHost({
          type: 'openCollectionSettings',
          collectionId: context.collectionId,
        });
      } else {
        postToHost({
          type: 'openEnvironmentEditor',
          environmentId: source === 'global' ? 'globals' : activeEnvironmentId ?? 'globals',
        });
      }
    },
    [context.collectionId, activeEnvironmentId],
  );

  const openCodeModal = (): void => {
    if (!request) return;
    setShowCodeModal(true);
    postToHost({
      type: 'generateCode',
      request,
      language: codeLang,
      resolveVariables: codeResolveVars,
    });
  };

  const handleChangeCodeOpts = (lang: CodeSnippetLanguage, resolve: boolean): void => {
    setCodeLang(lang);
    setCodeResolveVars(resolve);
    if (request) {
      postToHost({
        type: 'generateCode',
        request,
        language: lang,
        resolveVariables: resolve,
      });
    }
  };

  const handlePasteCurl = (curlText: string): void => {
    if (!request) return;
    setPreviousBeforeCurl(structuredClone(request));
    postToHost({
      type: 'parseCurl',
      curlText,
      currentRequest: request,
    });
  };

  const handleUndoCurl = (): void => {
    if (!previousBeforeCurl) return;
    setRequest(previousBeforeCurl);
    postToHost({ type: 'requestChanged', request: previousBeforeCurl, isDirty: true });
    setPreviousBeforeCurl(undefined);
    setCurlNotice(undefined);
  };

  React.useEffect(() => {
    if (!showVarPopover) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setShowVarPopover(false);
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (varPopoverRef.current && !varPopoverRef.current.contains(e.target as Node)) {
        setShowVarPopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [showVarPopover]);

  const startDragDivider = (e: React.MouseEvent): void => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMove = (moveEv: MouseEvent): void => {
      const pct =
        splitMode === 'vertical'
          ? ((moveEv.clientY - rect.top) / rect.height) * 100
          : ((moveEv.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.round(Math.max(20, Math.min(80, pct)));
      splitRatioRef.current = clamped;
      setSplitRatio(clamped);
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      postToHost({
        type: 'saveUiPreferences',
        preferences: { splitRatio: splitRatioRef.current },
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (!request) {
    return <div className="lp-empty">Loading LocalPost workbench...</div>;
  }

  const enabledParamsCount = request.params.filter((p) => p.enabled && p.key).length + request.pathParams.length;
  const enabledHeadersCount = request.headers.filter((h) => h.enabled && h.key).length;

  return (
    <div className="lp-app">
      {/* Top Bar */}
      <div className="lp-topbar">
        <div className="lp-topbar-left">
          {context.collectionName && (
            <span className="lp-breadcrumb">{context.collectionName} /</span>
          )}
          <input
            type="text"
            className="lp-name-input"
            value={request.name}
            onChange={(e) => updateRequest((r) => ({ ...r, name: e.target.value }))}
            aria-label="Request name"
          />
          {isDirty && <span className="lp-dirty-dot" title="Unsaved changes" />}
        </div>

        <div className="lp-topbar-right">
          {/* Active Environment Selector */}
          <select
            value={activeEnvironmentId ?? ''}
            onChange={(e) => {
              const nextId = e.target.value || null;
              setActiveEnvironmentId(nextId);
              postToHost({
                type: 'setActiveEnvironment',
                environmentId: nextId,
              });
            }}
            title="Active local environment"
            style={{ maxWidth: 160 }}
          >
            <option value="">No Environment</option>
            {environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name}
              </option>
            ))}
          </select>

          {/* Quick Variables Inspector Popover */}
          <div className="lp-popover-wrap" ref={varPopoverRef}>
            <button
              type="button"
              className="ghost"
              title="Inspect active environment & global variables"
              onClick={() => {
                setShowVarPopover((v) => !v);
                setVarFilter('');
                setQuickCreateVar(null);
              }}
            >
              Vars ({Object.keys(variableLookup).length})
            </button>
            {showVarPopover && (
              <div className="lp-popover">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>Active Variables</strong>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11 }}
                      onClick={() =>
                        setQuickCreateVar({
                          key: varFilter.trim(),
                          value: '',
                          scope: activeEnvironmentId ? 'environment' : 'globals',
                          secret: false,
                        })
                      }
                    >
                      + New
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11 }}
                      onClick={() => {
                        setShowVarPopover(false);
                        postToHost({
                          type: 'openEnvironmentEditor',
                          environmentId: activeEnvironmentId ?? 'globals',
                        });
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11 }}
                      onClick={() => setShowVarPopover(false)}
                    >
                      ✕
                    </button>
                  </div>
                </div>
                {quickCreateVar && (
                  <form
                    className="lp-var-inline-create"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const key = quickCreateVar.key.trim();
                      if (!key) return;
                      postToHost({
                        type: 'upsertVariable',
                        scope: quickCreateVar.scope,
                        collectionId:
                          quickCreateVar.scope === 'collection' ? context.collectionId : undefined,
                        key,
                        value: quickCreateVar.value,
                        secret: quickCreateVar.secret,
                      });
                      setQuickCreateVar(null);
                      setVarFilter('');
                    }}
                  >
                    <input
                      type="text"
                      value={quickCreateVar.key}
                      onChange={(e) =>
                        setQuickCreateVar({ ...quickCreateVar, key: e.target.value })
                      }
                      placeholder="Variable name (e.g. apiKey)"
                      style={{ fontSize: 12, padding: '4px 6px' }}
                      autoFocus
                      required
                    />
                    <input
                      type={quickCreateVar.secret ? 'password' : 'text'}
                      value={quickCreateVar.value}
                      onChange={(e) =>
                        setQuickCreateVar({ ...quickCreateVar, value: e.target.value })
                      }
                      placeholder="Value"
                      style={{ fontSize: 12, padding: '4px 6px' }}
                    />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <select
                        value={quickCreateVar.scope}
                        onChange={(e) =>
                          setQuickCreateVar({
                            ...quickCreateVar,
                            scope: e.target.value as 'environment' | 'globals' | 'collection',
                          })
                        }
                        style={{ flex: 1, fontSize: 11, padding: '3px 6px' }}
                      >
                        {activeEnvironmentId && (
                          <option value="environment">Env: {activeEnv?.name || 'Active'}</option>
                        )}
                        {context.collectionId && (
                          <option value="collection">
                            Collection: {context.collectionName || 'Current'}
                          </option>
                        )}
                        <option value="globals">Globals</option>
                      </select>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                        <input
                          type="checkbox"
                          checked={quickCreateVar.secret}
                          onChange={(e) =>
                            setQuickCreateVar({ ...quickCreateVar, secret: e.target.checked })
                          }
                        />
                        Secret
                      </label>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="ghost"
                        style={{ fontSize: 11, padding: '2px 6px' }}
                        onClick={() => setQuickCreateVar(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="primary"
                        style={{ fontSize: 11, padding: '2px 8px' }}
                      >
                        Create
                      </button>
                    </div>
                  </form>
                )}
                <input
                  type="text"
                  value={varFilter}
                  onChange={(e) => setVarFilter(e.target.value)}
                  placeholder="Filter or type new variable name..."
                  style={{ fontSize: 12, padding: '4px 7px' }}
                  autoFocus={!quickCreateVar}
                />
                {varFilter.trim() &&
                  !Object.prototype.hasOwnProperty.call(variableLookup, varFilter.trim()) &&
                  !quickCreateVar && (
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11, justifyContent: 'flex-start', color: 'var(--lp-orange)' }}
                      onClick={() =>
                        setQuickCreateVar({
                          key: varFilter.trim(),
                          value: '',
                          scope: activeEnvironmentId ? 'environment' : 'globals',
                          secret: false,
                        })
                      }
                    >
                      + Create variable &quot;{varFilter.trim()}&quot;
                    </button>
                  )}
                {Object.keys(variableLookup).length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--lp-fg-muted)' }}>
                    No active variables yet. Click Edit to add environment or global variables.
                  </div>
                ) : (
                  <table className="lp-kv-table">
                    <thead>
                      <tr>
                        <th>Variable</th>
                        <th>Value</th>
                        <th style={{ width: 62 }}>Scope</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.values(variableLookup)
                        .filter((v) => {
                          const q = varFilter.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            v.key.toLowerCase().includes(q) ||
                            (!v.secret && v.value.toLowerCase().includes(q)) ||
                            v.source.toLowerCase().includes(q)
                          );
                        })
                        .map((v) => (
                          <tr key={v.key}>
                            <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 11 }}>{v.key}</td>
                            <td
                              style={{
                                fontFamily: 'var(--lp-mono)',
                                fontSize: 11,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={v.secret ? '(secret)' : v.value}
                            >
                              {v.secret ? '••••••' : v.value}
                            </td>
                            <td style={{ fontSize: 10, color: 'var(--lp-fg-muted)' }}>{v.source}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            title="Copy this request as a cURL command"
            onClick={() =>
              postToHost({ type: 'copyCurl', request, resolveVariables: true })
            }
          >
            Copy cURL
          </button>

          <button type="button" className="ghost" onClick={openCodeModal} title="Generate code snippets">
            &lt;/&gt; Code
          </button>

          <button
            type="button"
            className="ghost"
            title="Toggle horizontal/vertical split layout"
            onClick={() => {
              const nextMode = splitMode === 'vertical' ? 'horizontal' : 'vertical';
              setSplitMode(nextMode);
              postToHost({
                type: 'saveUiPreferences',
                preferences: { splitMode: nextMode },
              });
            }}
          >
            {splitMode === 'vertical' ? 'Split ⇄' : 'Split ⇅'}
          </button>

          <button type="button" onClick={handleSaveShortcut} title="Save request (Cmd/Ctrl+S)">
            Save
          </button>
          {context.collectionId && (
            <button
              type="button"
              className="ghost"
              onClick={() => setShowSaveModal(true)}
              title="Save copy into another collection"
            >
              Save As
            </button>
          )}
        </div>
      </div>

      {/* URL Bar */}
      <div className="lp-url-bar-wrap">
        <div className="lp-url-bar">
          <select
            className={`lp-method-select method-${request.method}`}
            value={request.method}
            onChange={(e) =>
              updateRequest((r) => ({ ...r, method: e.target.value as HttpMethod }))
            }
            aria-label="HTTP Method"
          >
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <VariableUrlInput
            value={request.url}
            pathParams={request.pathParams}
            variableLookup={variableLookup}
            hasActiveEnvironment={Boolean(activeEnvironmentId)}
            activeEnvironmentName={activeEnv?.name}
            collectionId={context.collectionId}
            collectionName={context.collectionName}
            onChange={(newUrl) => {
              updateRequest((r) => ({
                ...r,
                url: newUrl,
                params: syncUrlToParams(newUrl, r.params),
                pathParams: extractPathParams(newUrl, r.pathParams),
              }));
            }}
            onPasteCurl={handlePasteCurl}
            onSubmit={handleSend}
            onUpsertVariable={(payload) => postToHost({ type: 'upsertVariable', ...payload })}
            onOpenVariableEditor={handleOpenVariableEditor}
          />

          {sending ? (
            <button
              type="button"
              className="danger"
              style={{ minWidth: 86, justifyContent: 'center' }}
              onClick={() => postToHost({ type: 'cancelRequest' })}
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              style={{ minWidth: 86, justifyContent: 'center' }}
              onClick={handleSend}
            >
              Send
            </button>
          )}
        </div>

        {curlNotice && (
          <div className="lp-banner">
            <span>{curlNotice}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              {previousBeforeCurl && (
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 11, padding: '2px 6px' }}
                  onClick={handleUndoCurl}
                >
                  Undo
                </button>
              )}
              <button
                type="button"
                className="ghost"
                style={{ fontSize: 11, padding: '2px 6px' }}
                onClick={() => setCurlNotice(undefined)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Split Pane: Request Config & Response Viewer */}
      <div ref={splitContainerRef} className={`lp-split ${splitMode}`}>
        {/* Request Config Pane */}
        <div
          className="lp-pane"
          style={
            splitMode === 'vertical'
              ? { height: `${splitRatio}%`, flexShrink: 0 }
              : { width: `${splitRatio}%`, flexShrink: 0 }
          }
        >
          <div className="lp-tabs">
            <div className="lp-tab-list">
              <button
                type="button"
                className={`lp-tab ${activeTab === 'params' ? 'active' : ''}`}
                onClick={() => setActiveTab('params')}
              >
                Params {enabledParamsCount > 0 && <span className="lp-badge">{enabledParamsCount}</span>}
              </button>
              <button
                type="button"
                className={`lp-tab ${activeTab === 'auth' ? 'active' : ''}`}
                onClick={() => setActiveTab('auth')}
              >
                Authorization{' '}
                {request.auth.type !== 'none' && <span className="lp-badge">{request.auth.type}</span>}
              </button>
              <button
                type="button"
                className={`lp-tab ${activeTab === 'headers' ? 'active' : ''}`}
                onClick={() => setActiveTab('headers')}
              >
                Headers{' '}
                {enabledHeadersCount > 0 && <span className="lp-badge">{enabledHeadersCount}</span>}
              </button>
              <button
                type="button"
                className={`lp-tab ${activeTab === 'body' ? 'active' : ''}`}
                onClick={() => setActiveTab('body')}
              >
                Body{' '}
                {request.body.mode !== 'none' && <span className="lp-badge">{request.body.mode}</span>}
              </button>
              <button
                type="button"
                className={`lp-tab ${activeTab === 'prerequest' ? 'active' : ''}`}
                onClick={() => setActiveTab('prerequest')}
              >
                Pre-request {request.preRequestScript.trim() && <span className="lp-badge">•</span>}
              </button>
              <button
                type="button"
                className={`lp-tab ${activeTab === 'tests' ? 'active' : ''}`}
                onClick={() => setActiveTab('tests')}
              >
                Tests {request.testScript.trim() && <span className="lp-badge">•</span>}
              </button>
              <button
                type="button"
                className={`lp-tab ${activeTab === 'settings' ? 'active' : ''}`}
                onClick={() => setActiveTab('settings')}
              >
                Settings
              </button>
            </div>
          </div>

          <div className="lp-tab-panel">
            {activeTabUnresolved.length > 0 && (
              <div className="lp-unset-vars-bar">
                <span className="lp-unset-vars-label">Unset variables:</span>
                <div className="lp-var-strip">
                  {activeTabUnresolved.map((varName) => (
                    <VariablePill
                      key={varName}
                      name={varName}
                      info={variableLookup[varName]}
                      hasActiveEnvironment={Boolean(activeEnvironmentId)}
                      activeEnvironmentName={activeEnv?.name}
                      collectionId={context.collectionId}
                      collectionName={context.collectionName}
                      onUpsertVariable={(payload) =>
                        postToHost({ type: 'upsertVariable', ...payload })
                      }
                      onOpenVariableEditor={handleOpenVariableEditor}
                    />
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'params' && (
              <>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--lp-fg-muted)' }}>
                  Query Parameters
                </div>
                <KeyValueTable
                  rows={request.params}
                  keyPlaceholder="Query key"
                  valuePlaceholder="Value (supports {{var}})"
                  allowBulkEdit
                  onChange={(params) =>
                    updateRequest((r) => ({
                      ...r,
                      params,
                      url: syncParamsToUrl(r.url, params),
                    }))
                  }
                />
                {request.pathParams.length > 0 && (
                  <>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--lp-fg-muted)',
                        marginTop: 8,
                      }}
                    >
                      Path Variables (:param segments in URL)
                    </div>
                    <KeyValueTable
                      rows={request.pathParams}
                      readOnlyKeys
                      valuePlaceholder="Path value"
                      onChange={(pathParams) => updateRequest((r) => ({ ...r, pathParams }))}
                    />
                  </>
                )}
              </>
            )}

            {activeTab === 'auth' && (
              <AuthEditor
                auth={request.auth}
                allowInherit
                inheritedAuth={context.inheritedAuth}
                onChange={(auth) => updateRequest((r) => ({ ...r, auth }))}
              />
            )}

            {activeTab === 'headers' && (
              <KeyValueTable
                rows={request.headers}
                keyPlaceholder="Header name"
                valuePlaceholder="Header value"
                keySuggestions={COMMON_HEADERS}
                allowBulkEdit
                onChange={(headers) => updateRequest((r) => ({ ...r, headers }))}
              />
            )}

            {activeTab === 'body' && (
              <>
                <div className="lp-radio-row">
                  {(
                    [
                      ['none', 'none'],
                      ['raw', 'raw'],
                      ['urlencoded', 'x-www-form-urlencoded'],
                      ['formdata', 'form-data'],
                      ['binary', 'binary'],
                      ['graphql', 'GraphQL'],
                    ] as Array<[BodyMode, string]>
                  ).map(([mode, label]) => (
                    <label key={mode}>
                      <input
                        type="radio"
                        name="bodyMode"
                        checked={request.body.mode === mode}
                        onChange={() =>
                          updateRequest((r) => ({ ...r, body: { ...r.body, mode } }))
                        }
                      />
                      {label}
                    </label>
                  ))}

                  {request.body.mode === 'raw' && (
                    <select
                      value={request.body.rawLanguage}
                      onChange={(e) =>
                        updateRequest((r) => ({
                          ...r,
                          body: {
                            ...r.body,
                            rawLanguage: e.target.value as RawBodyLanguage,
                          },
                        }))
                      }
                      style={{ marginLeft: 'auto' }}
                    >
                      <option value="json">JSON</option>
                      <option value="text">Text</option>
                      <option value="xml">XML</option>
                      <option value="html">HTML</option>
                      <option value="javascript">JavaScript</option>
                    </select>
                  )}
                </div>

                {request.body.mode === 'none' && (
                  <div className="lp-empty" style={{ minHeight: 80 }}>
                    This request has no body.
                  </div>
                )}

                {request.body.mode === 'raw' && (
                  <CodeEditor
                    value={request.body.raw}
                    language={request.body.rawLanguage}
                    showFormatJson={request.body.rawLanguage === 'json'}
                    placeholder={
                      request.body.rawLanguage === 'json'
                        ? '{\n  "key": "value"\n}'
                        : 'Request body...'
                    }
                    onChange={(raw) =>
                      updateRequest((r) => ({ ...r, body: { ...r.body, raw } }))
                    }
                  />
                )}

                {request.body.mode === 'urlencoded' && (
                  <KeyValueTable
                    rows={request.body.urlencoded}
                    keyPlaceholder="Key"
                    valuePlaceholder="Value"
                    allowBulkEdit
                    onChange={(urlencoded) =>
                      updateRequest((r) => ({ ...r, body: { ...r.body, urlencoded } }))
                    }
                  />
                )}

                {request.body.mode === 'formdata' && (
                  <FormDataTable
                    rows={request.body.formdata}
                    onChange={(formdata) =>
                      updateRequest((r) => ({ ...r, body: { ...r.body, formdata } }))
                    }
                    onPickFile={(rowId) =>
                      postToHost({ type: 'pickFile', target: 'formdata', rowId })
                    }
                  />
                )}

                {request.body.mode === 'binary' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <button
                      type="button"
                      onClick={() => postToHost({ type: 'pickFile', target: 'binary' })}
                    >
                      Select Local File
                    </button>
                    <span
                      style={{
                        fontFamily: 'var(--lp-mono)',
                        fontSize: 12,
                        color: request.body.binaryUnverifiedFile
                          ? 'var(--lp-orange)'
                          : 'var(--lp-fg-muted)',
                      }}
                    >
                      {request.body.binaryFilePath || 'No file selected'}
                      {request.body.binaryUnverifiedFile
                        ? ' (re-select to verify imported file)'
                        : ''}
                    </span>
                  </div>
                )}

                {request.body.mode === 'graphql' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, flex: 1 }}>
                    <CodeEditor
                      value={request.body.graphql.query}
                      language="GraphQL Query"
                      placeholder={'query {\n  viewer { id name }\n}'}
                      onChange={(query) =>
                        updateRequest((r) => ({
                          ...r,
                          body: {
                            ...r.body,
                            graphql: { ...r.body.graphql, query },
                          },
                        }))
                      }
                    />
                    <CodeEditor
                      value={request.body.graphql.variables}
                      language="Variables (JSON)"
                      showFormatJson
                      placeholder="{}"
                      onChange={(variables) =>
                        updateRequest((r) => ({
                          ...r,
                          body: {
                            ...r.body,
                            graphql: { ...r.body.graphql, variables },
                          },
                        }))
                      }
                    />
                  </div>
                )}
              </>
            )}

            {activeTab === 'prerequest' && (
              <CodeEditor
                value={request.preRequestScript}
                language="JavaScript (Pre-request)"
                snippets={PRE_REQUEST_SNIPPETS}
                placeholder="// Runs before the request is sent. Available: pm.environment, pm.globals, pm.variables, console"
                onChange={(preRequestScript) =>
                  updateRequest((r) => ({ ...r, preRequestScript }))
                }
              />
            )}

            {activeTab === 'tests' && (
              <CodeEditor
                value={request.testScript}
                language="JavaScript (Post-response Tests)"
                snippets={TEST_SNIPPETS}
                placeholder="// Runs after response arrives. Available: pm.test, pm.expect, pm.response, pm.environment, pm.globals"
                onChange={(testScript) => updateRequest((r) => ({ ...r, testScript }))}
              />
            )}

            {activeTab === 'settings' && (
              <div className="lp-form-grid">
                <label>Request Timeout (ms)</label>
                <input
                  type="number"
                  min={500}
                  max={300000}
                  value={request.settings.timeoutMs}
                  onChange={(e) =>
                    updateRequest((r) => ({
                      ...r,
                      settings: {
                        ...r.settings,
                        timeoutMs: Math.max(500, Number(e.target.value) || 30000),
                      },
                    }))
                  }
                />

                <label>Follow Redirects</label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={request.settings.followRedirects}
                    onChange={(e) =>
                      updateRequest((r) => ({
                        ...r,
                        settings: { ...r.settings, followRedirects: e.target.checked },
                      }))
                    }
                  />
                  Automatically follow HTTP 3xx redirects
                </label>

                <label>Max Redirects</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={request.settings.maxRedirects}
                  onChange={(e) =>
                    updateRequest((r) => ({
                      ...r,
                      settings: {
                        ...r.settings,
                        maxRedirects: Math.max(0, Number(e.target.value) || 0),
                      },
                    }))
                  }
                />

                <label>Verify SSL Certificates</label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={request.settings.verifySsl}
                    onChange={(e) =>
                      updateRequest((r) => ({
                        ...r,
                        settings: { ...r.settings, verifySsl: e.target.checked },
                      }))
                    }
                  />
                  Disable for local self-signed HTTPS servers
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Draggable Divider */}
        <div
          className="lp-divider"
          onMouseDown={startDragDivider}
          title="Drag to resize"
        />

        {/* Response Pane */}
        <div className="lp-pane" style={{ flex: 1 }}>
          <ResponseViewer
            loading={sending}
            response={response}
            error={requestError}
            wordWrap={responseWordWrap}
            onToggleWordWrap={() => {
              const nextWrap = !responseWordWrap;
              setResponseWordWrap(nextWrap);
              postToHost({
                type: 'saveUiPreferences',
                preferences: { responseWordWrap: nextWrap },
              });
            }}
            onCopyBody={(text) =>
              postToHost({ type: 'copyText', text, label: 'response body' })
            }
            onCopyText={(text, label) => postToHost({ type: 'copyText', text, label })}
            onSaveBody={(content, isBase64, suggestedExt) =>
              postToHost({ type: 'saveResponseToFile', content, isBase64, suggestedExt })
            }
            onOpenInEditor={(content, language) =>
              postToHost({ type: 'openResponseInEditor', content, language })
            }
            hasActiveEnvironment={Boolean(activeEnvironmentId)}
            activeEnvironmentName={activeEnv?.name}
            collectionId={context.collectionId}
            collectionName={context.collectionName}
            variableLookup={variableLookup}
            onUpsertVariable={(payload) => postToHost({ type: 'upsertVariable', ...payload })}
            onOpenVariableEditor={handleOpenVariableEditor}
            onDisableSslAndRetry={() => {
              const updated: ApiRequest = {
                ...request,
                settings: { ...request.settings, verifySsl: false },
              };
              setRequest(updated);
              setIsDirty(true);
              postToHost({ type: 'requestChanged', request: updated, isDirty: true });
              postToHost({ type: 'sendRequest', request: updated });
            }}
          />
        </div>
      </div>

      {/* Modals */}
      {showCodeModal && (
        <CodeSnippetModal
          language={codeLang}
          code={generatedCode}
          resolveVariables={codeResolveVars}
          onChangeLanguage={(lang) => handleChangeCodeOpts(lang, codeResolveVars)}
          onChangeResolve={(res) => handleChangeCodeOpts(codeLang, res)}
          onCopy={(code) => postToHost({ type: 'copyText', text: code, label: `${codeLang} snippet` })}
          onClose={() => setShowCodeModal(false)}
        />
      )}

      {showSaveModal && (
        <SaveRequestModal
          initialName={request.name}
          targets={collectionTargets}
          initialCollectionId={context.collectionId}
          initialFolderId={context.folderId}
          onSave={({ name, collectionId, folderId, newCollectionName }) => {
            const reqToSave: ApiRequest = { ...request, name };
            setRequest(reqToSave);
            postToHost({
              type: 'saveRequest',
              request: reqToSave,
              target: { collectionId, folderId, newCollectionName },
            });
          }}
          onClose={() => setShowSaveModal(false)}
        />
      )}

      {toast && <div className={`lp-toast ${toast.level}`}>{toast.message}</div>}
    </div>
  );
};
