import React from 'react';
import { KeyValueItem, ResolvedVariableInfo } from '../../../src/shared/types';
import { applyPathParamsToUrl } from '../../../src/core/http/urlParams';

interface VariableUrlInputProps {
  value: string;
  pathParams: KeyValueItem[];
  onChange: (value: string) => void;
  onPasteCurl: (curlText: string) => void;
  onSubmit: () => void;
  variableLookup: Record<string, ResolvedVariableInfo>;
  hasActiveEnvironment: boolean;
  activeEnvironmentName?: string;
  collectionId?: string;
  collectionName?: string;
  onUpsertVariable: (payload: {
    scope: 'environment' | 'globals' | 'collection';
    collectionId?: string;
    key: string;
    value: string;
    secret: boolean;
  }) => void;
  onOpenVariableEditor: (source: 'environment' | 'global' | 'collection') => void;
  onCopyResolvedUrl: (url: string, hasSecret: boolean) => void;
}

const TOKEN_REGEX = /\{\{\s*([^{}\s]+)\s*\}\}/g;
const DYNAMIC_NAMES = new Set([
  '$guid',
  '$uuid',
  '$timestamp',
  '$isoTimestamp',
  '$randomInt',
  '$randomEmail',
  '$randomName',
]);

export const VariableUrlInput: React.FC<VariableUrlInputProps> = ({
  value,
  pathParams,
  onChange,
  onPasteCurl,
  onSubmit,
  variableLookup,
  hasActiveEnvironment,
  activeEnvironmentName,
  collectionId,
  collectionName,
  onUpsertVariable,
  onOpenVariableEditor,
  onCopyResolvedUrl,
}) => {
  const [editingVar, setEditingVar] = React.useState<string | null>(null);
  const [draftValue, setDraftValue] = React.useState('');
  const [draftScope, setDraftScope] = React.useState<'environment' | 'globals' | 'collection'>(
    hasActiveEnvironment ? 'environment' : 'globals',
  );
  const [draftSecret, setDraftSecret] = React.useState(false);
  const [showDraftSecret, setShowDraftSecret] = React.useState(false);
  const popoverRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!editingVar) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setEditingVar(null);
      }
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setEditingVar(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [editingVar]);

  const tokens = React.useMemo(() => {
    const found: string[] = [];
    const seen = new Set<string>();
    const combined = [value, ...pathParams.filter((p) => p.enabled).map((p) => p.value)].join(' ');
    let match: RegExpExecArray | null;
    const rx = new RegExp(TOKEN_REGEX.source, 'g');
    while ((match = rx.exec(combined)) !== null) {
      const name = match[1].trim();
      if (!seen.has(name)) {
        seen.add(name);
        found.push(name);
      }
    }
    return found;
  }, [value, pathParams]);

  const previewInfo = React.useMemo(() => {
    if (!value.trim()) return null;
    const hasPathParams = pathParams.some((p) => p.enabled && p.value.length > 0);
    const hasVars = tokens.length > 0;
    const hasQuery = value.includes('?');
    if (!hasVars && !hasPathParams && !hasQuery) return null;

    let hasSecret = false;
    const resolveStr = (input: string, maskSecrets: boolean): string =>
      input.replace(new RegExp(TOKEN_REGEX.source, 'g'), (full, rawName: string) => {
        const name = rawName.trim();
        if (DYNAMIC_NAMES.has(name)) return `<${name}>`;
        const info = variableLookup[name];
        if (!info) return full;
        if (info.secret) {
          hasSecret = true;
          return maskSecrets ? '••••••' : info.value;
        }
        return info.value;
      });

    const resolvedPathParamsDisplay = pathParams.map((p) => ({
      ...p,
      value: resolveStr(p.value, true),
    }));
    const resolvedPathParamsActual = pathParams.map((p) => ({
      ...p,
      value: resolveStr(p.value, false),
    }));

    const displayUrl = applyPathParamsToUrl(resolveStr(value, true), resolvedPathParamsDisplay);
    const actualUrl = applyPathParamsToUrl(resolveStr(value, false), resolvedPathParamsActual);

    if (displayUrl === value && !hasVars && !hasPathParams) {
      return null;
    }

    return { displayUrl, actualUrl, hasSecret };
  }, [value, pathParams, tokens, variableLookup]);

  const openPillEditor = (name: string): void => {
    if (DYNAMIC_NAMES.has(name)) return;
    if (editingVar === name) {
      setEditingVar(null);
      return;
    }
    const existing = variableLookup[name];
    setEditingVar(name);
    setDraftValue(existing?.value ?? '');
    setDraftSecret(Boolean(existing?.secret));
    setShowDraftSecret(false);
    if (existing?.source === 'collection' && collectionId) {
      setDraftScope('collection');
    } else if (existing?.source === 'global') {
      setDraftScope('globals');
    } else if (existing?.source === 'environment' && hasActiveEnvironment) {
      setDraftScope('environment');
    } else {
      setDraftScope(hasActiveEnvironment ? 'environment' : 'globals');
    }
  };

  const handleSavePill = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!editingVar) return;
    onUpsertVariable({
      scope: draftScope,
      collectionId: draftScope === 'collection' ? collectionId : undefined,
      key: editingVar,
      value: draftValue,
      secret: draftSecret,
    });
    setEditingVar(null);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>): void => {
    const text = e.clipboardData.getData('text');
    if (/^\s*curl(?:\s|$)/i.test(text)) {
      e.preventDefault();
      onPasteCurl(text);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (/^\s*curl(?:\s|$)/i.test(value)) {
        onPasteCurl(value);
      } else {
        onSubmit();
      }
    }
  };

  return (
    <div className="lp-url-input-box">
      <input
        type="text"
        className="lp-url-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        placeholder="Enter URL (e.g. {{baseUrl}}/users) or paste a cURL command to auto-populate..."
        spellCheck={false}
      />
      {(tokens.length > 0 || previewInfo) && (
        <div className="lp-url-meta-row">
          {tokens.length > 0 && (
            <div className="lp-var-strip">
              {tokens.map((name) => {
                if (DYNAMIC_NAMES.has(name)) {
                  return (
                    <span key={name} className="lp-var-pill" title="Dynamic built-in variable">
                      {`{{${name}}}`} = dynamic
                    </span>
                  );
                }
                const info = variableLookup[name];
                const isOpen = editingVar === name;
                const displayVal = info
                  ? info.secret
                    ? '••••••'
                    : info.value.length > 36
                      ? `${info.value.slice(0, 35)}…`
                      : info.value
                  : '';

                return (
                  <span key={name} className="lp-popover-wrap" ref={isOpen ? popoverRef : undefined}>
                    <button
                      type="button"
                      className={`lp-var-pill lp-var-pill-btn ${info ? '' : 'unresolved'}`}
                      title={
                        info
                          ? `Source: ${info.source} (click to edit)`
                          : 'Unresolved variable (click to define)'
                      }
                      onClick={() => openPillEditor(name)}
                    >
                      {info
                        ? `${`{{${name}}}`} = ${displayVal || '(empty)'}`
                        : `${`{{${name}}}`} unresolved`}
                    </button>

                    {isOpen && (
                      <form className="lp-popover lp-var-quick-popover" onSubmit={handleSavePill}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontFamily: 'var(--lp-mono)', fontSize: 12 }}>
                            {`{{${name}}}`}
                          </strong>
                          {info && (
                            <button
                              type="button"
                              className="ghost"
                              style={{ fontSize: 11, padding: '2px 6px' }}
                              onClick={() => {
                                setEditingVar(null);
                                if (
                                  info.source === 'environment' ||
                                  info.source === 'global' ||
                                  info.source === 'collection'
                                ) {
                                  onOpenVariableEditor(info.source);
                                }
                              }}
                            >
                              Open in Editor
                            </button>
                          )}
                        </div>

                        <div className="lp-secret-field">
                          <input
                            type={draftSecret && !showDraftSecret ? 'password' : 'text'}
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            placeholder="Variable value..."
                            autoFocus
                          />
                          {draftSecret && (
                            <button
                              type="button"
                              className="ghost"
                              style={{ fontSize: 11, padding: '2px 6px' }}
                              onClick={() => setShowDraftSecret((v) => !v)}
                            >
                              {showDraftSecret ? 'Hide' : 'Show'}
                            </button>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <select
                            value={draftScope}
                            onChange={(e) =>
                              setDraftScope(
                                e.target.value as 'environment' | 'globals' | 'collection',
                              )
                            }
                            style={{ flex: 1, fontSize: 12 }}
                          >
                            {hasActiveEnvironment && (
                              <option value="environment">
                                Env: {activeEnvironmentName || 'Active'}
                              </option>
                            )}
                            {collectionId && (
                              <option value="collection">
                                Collection: {collectionName || 'Current'}
                              </option>
                            )}
                            <option value="globals">Globals</option>
                          </select>

                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                            <input
                              type="checkbox"
                              checked={draftSecret}
                              onChange={(e) => setDraftSecret(e.target.checked)}
                            />
                            Secret
                          </label>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button
                            type="button"
                            className="ghost"
                            style={{ fontSize: 11 }}
                            onClick={() => setEditingVar(null)}
                          >
                            Cancel
                          </button>
                          <button type="submit" className="primary" style={{ fontSize: 11 }}>
                            Save
                          </button>
                        </div>
                      </form>
                    )}
                  </span>
                );
              })}
            </div>
          )}

          {previewInfo && (
            <div className="lp-url-preview">
              <span className="lp-url-preview-label">Resolved:</span>
              <span className="lp-url-preview-text" title={previewInfo.displayUrl}>
                {previewInfo.displayUrl}
              </span>
              <button
                type="button"
                className="ghost"
                style={{ fontSize: 11, padding: '1px 6px' }}
                title={
                  previewInfo.hasSecret
                    ? 'Copy resolved URL (includes secret)'
                    : 'Copy resolved URL'
                }
                onClick={() => onCopyResolvedUrl(previewInfo.actualUrl, previewInfo.hasSecret)}
              >
                Copy
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
