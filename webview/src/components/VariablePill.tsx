import React from 'react';
import { ResolvedVariableInfo } from '../../../src/shared/types';
import { DYNAMIC_VARIABLE_NAMES } from '../../../src/core/variables/extract';

export interface VariablePillProps {
  name: string;
  info?: ResolvedVariableInfo;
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
  onOpenVariableEditor?: (source: 'environment' | 'global' | 'collection') => void;
}

export const VariablePill: React.FC<VariablePillProps> = ({
  name,
  info,
  hasActiveEnvironment,
  activeEnvironmentName,
  collectionId,
  collectionName,
  onUpsertVariable,
  onOpenVariableEditor,
}) => {
  const [open, setOpen] = React.useState(false);
  const [draftValue, setDraftValue] = React.useState('');
  const [draftScope, setDraftScope] = React.useState<'environment' | 'globals' | 'collection'>(
    hasActiveEnvironment ? 'environment' : 'globals',
  );
  const [draftSecret, setDraftSecret] = React.useState(false);
  const [showDraftSecret, setShowDraftSecret] = React.useState(false);
  const popoverRef = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [open]);

  if (DYNAMIC_VARIABLE_NAMES.has(name)) {
    return (
      <span className="lp-var-pill" title="Dynamic built-in variable">
        {`{{${name}}}`} = dynamic
      </span>
    );
  }

  const toggleOpen = (): void => {
    if (open) {
      setOpen(false);
      return;
    }
    setDraftValue(info?.value ?? '');
    setDraftSecret(Boolean(info?.secret));
    setShowDraftSecret(false);
    if (info?.source === 'collection' && collectionId) {
      setDraftScope('collection');
    } else if (info?.source === 'global') {
      setDraftScope('globals');
    } else if (info?.source === 'environment' && hasActiveEnvironment) {
      setDraftScope('environment');
    } else {
      setDraftScope(hasActiveEnvironment ? 'environment' : 'globals');
    }
    setOpen(true);
  };

  const handleSave = (e: React.FormEvent): void => {
    e.preventDefault();
    onUpsertVariable({
      scope: draftScope,
      collectionId: draftScope === 'collection' ? collectionId : undefined,
      key: name,
      value: draftValue,
      secret: draftSecret,
    });
    setOpen(false);
  };

  const displayVal = info
    ? info.secret
      ? '••••••'
      : info.value.length > 36
        ? `${info.value.slice(0, 35)}…`
        : info.value
    : '';

  return (
    <span className="lp-popover-wrap" ref={popoverRef}>
      <button
        type="button"
        className={`lp-var-pill lp-var-pill-btn ${info ? '' : 'unresolved'}`}
        title={
          info
            ? `Source: ${info.source} (click to edit)`
            : `Variable "{{${name}}}" is not set. Click to create it.`
        }
        onClick={toggleOpen}
      >
        {info ? `${`{{${name}}}`} = ${displayVal || '(empty)'}` : `+ Create {{${name}}}`}
      </button>

      {open && (
        <form className="lp-popover lp-var-quick-popover" onSubmit={handleSave}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontFamily: 'var(--lp-mono)', fontSize: 12 }}>
              {info ? `Edit {{${name}}}` : `Create {{${name}}}`}
            </strong>
            {info && onOpenVariableEditor && (
              <button
                type="button"
                className="ghost"
                style={{ fontSize: 11, padding: '2px 6px' }}
                onClick={() => {
                  setOpen(false);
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
              placeholder={`Value for {{${name}}}...`}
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
                setDraftScope(e.target.value as 'environment' | 'globals' | 'collection')
              }
              style={{ flex: 1, fontSize: 12 }}
            >
              {hasActiveEnvironment && (
                <option value="environment">Env: {activeEnvironmentName || 'Active'}</option>
              )}
              {collectionId && (
                <option value="collection">Collection: {collectionName || 'Current'}</option>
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
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="primary" style={{ fontSize: 11 }}>
              {info ? 'Save' : 'Create Variable'}
            </button>
          </div>
        </form>
      )}
    </span>
  );
};
