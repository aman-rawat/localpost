import React from 'react';
import { AuthConfig, Collection, VariableItem } from '../../../src/shared/types';
import { postToHost, subscribeHostMessages } from '../vscodeApi';
import { AuthEditor } from '../components/AuthEditor';

function makeVarId(): string {
  return `cvar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

type SettingsState =
  | {
      target: 'collection';
      collection: Collection;
    }
  | {
      target: 'folder';
      collectionId: string;
      collectionName: string;
      folderId: string;
      folderName: string;
      auth: AuthConfig;
      parentAuth: AuthConfig;
    };

export const CollectionSettingsView: React.FC = () => {
  const [state, setState] = React.useState<SettingsState | null>(null);
  const [description, setDescription] = React.useState('');
  const [auth, setAuth] = React.useState<AuthConfig>({ type: 'none' });
  const [variables, setVariables] = React.useState<VariableItem[]>([]);
  const [draftVarId, setDraftVarId] = React.useState(makeVarId);
  const [revealedSecrets, setRevealedSecrets] = React.useState<Record<string, boolean>>({});
  const [isDirty, setIsDirty] = React.useState(false);
  const [toast, setToast] = React.useState<{ level: 'info' | 'error'; message: string } | null>(
    null,
  );

  const isDirtyRef = React.useRef(false);
  isDirtyRef.current = isDirty;
  const initializedRef = React.useRef(false);

  React.useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      if (msg.type === 'initCollectionSettings') {
        if (!initializedRef.current || !isDirtyRef.current) {
          initializedRef.current = true;
          setIsDirty(false);
          if (msg.target === 'collection') {
            setState({ target: 'collection', collection: msg.collection });
            setDescription(msg.collection.description ?? '');
            setAuth(msg.collection.auth ?? { type: 'none' });
            setVariables((msg.collection.variables ?? []).map((v) => ({ ...v })));
          } else {
            setState({
              target: 'folder',
              collectionId: msg.collectionId,
              collectionName: msg.collectionName,
              folderId: msg.folderId,
              folderName: msg.folderName,
              auth: msg.auth,
              parentAuth: msg.parentAuth,
            });
            setAuth(msg.auth ?? { type: 'inherit' });
          }
        }
      } else if (msg.type === 'toast') {
        setToast({ level: msg.level, message: msg.message });
        window.setTimeout(() => {
          setToast((prev) => (prev?.message === msg.message ? null : prev));
        }, 2800);
      }
    });
    postToHost({ type: 'ready' });
    return unsub;
  }, []);

  const handleSave = React.useCallback((): void => {
    if (!state) return;
    setIsDirty(false);
    if (state.target === 'collection') {
      const cleaned = variables.filter((v) => v.key.trim().length > 0 || v.value.length > 0);
      postToHost({
        type: 'saveCollectionSettings',
        collectionId: state.collection.id,
        description,
        auth,
        variables: cleaned,
      });
    } else {
      postToHost({
        type: 'saveFolderAuth',
        collectionId: state.collectionId,
        folderId: state.folderId,
        auth,
      });
    }
  }, [state, description, auth, variables]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  if (!state) {
    return <div className="lp-empty">Loading settings...</div>;
  }

  const updateVar = (idx: number, patch: Partial<VariableItem>): void => {
    setIsDirty(true);
    setVariables((prev) => prev.map((v, i) => (i === idx ? { ...v, ...patch } : v)));
  };

  const commitDraftVar = (patch: Partial<VariableItem>): void => {
    const id = draftVarId;
    setDraftVarId(makeVarId());
    setIsDirty(true);
    setVariables((prev) => [
      ...prev,
      { id, key: '', value: '', enabled: true, secret: false, description: '', ...patch },
    ]);
  };

  const removeVar = (idx: number): void => {
    setIsDirty(true);
    setVariables((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="lp-app">
      <div className="lp-topbar">
        <div className="lp-topbar-left">
          {state.target === 'collection' ? (
            <strong>Collection Settings: {state.collection.name}</strong>
          ) : (
            <strong>
              Folder Settings: {state.collectionName} / {state.folderName}
            </strong>
          )}
          {isDirty && <span className="lp-dirty-dot" title="Unsaved changes" />}
        </div>
        <div className="lp-topbar-right">
          <button type="button" className="primary" onClick={handleSave}>
            {isDirty ? '• Save Changes' : 'Save Changes'}
          </button>
        </div>
      </div>

      <div className="lp-tab-panel" style={{ gap: 18 }}>
        {state.target === 'collection' && (
          <section className="lp-settings-section">
            <h4 className="lp-section-title">Description</h4>
            <textarea
              value={description}
              onChange={(e) => {
                setIsDirty(true);
                setDescription(e.target.value);
              }}
              placeholder="Optional description for this collection..."
              rows={2}
              style={{ maxWidth: 620, resize: 'vertical' }}
            />
          </section>
        )}

        <section className="lp-settings-section">
          <h4 className="lp-section-title">Authorization</h4>
          <p className="lp-section-hint">
            {state.target === 'collection'
              ? 'Requests and folders set to "Inherit auth from parent" will use this auth configuration.'
              : 'Choose "Inherit auth from parent" to pass through collection/parent auth, or "No Auth" to explicitly opt out for requests inside this folder.'}
          </p>
          <AuthEditor
            auth={auth}
            onChange={(next) => {
              setIsDirty(true);
              setAuth(next);
            }}
            allowInherit={state.target === 'folder'}
            inheritedAuth={state.target === 'folder' ? state.parentAuth : undefined}
          />
        </section>

        {state.target === 'collection' && (
          <section className="lp-settings-section">
            <h4 className="lp-section-title">Collection Variables</h4>
            <p className="lp-section-hint">
              Scope precedence: Active Environment &gt; Collection &gt; Globals. Variables marked Secret are stored in your OS Keychain via VS Code SecretStorage, never written to plaintext JSON.
            </p>
            <table className="lp-kv-table">
              <thead>
                <tr>
                  <th style={{ width: 30 }} />
                  <th style={{ width: '24%' }}>Variable</th>
                  <th style={{ width: '32%' }}>Value</th>
                  <th style={{ width: 90 }}>Secret</th>
                  <th>Description</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {variables.map((v, idx) => {
                  const isHidden = Boolean(v.secret && !revealedSecrets[v.id]);
                  return (
                    <tr key={v.id} className={v.enabled ? undefined : 'lp-kv-row-disabled'}>
                      <td>
                        <input
                          type="checkbox"
                          checked={v.enabled}
                          onChange={(e) => updateVar(idx, { enabled: e.target.checked })}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          value={v.key}
                          placeholder="e.g. apiVersion"
                          onChange={(e) => updateVar(idx, { key: e.target.value })}
                        />
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <input
                            type={isHidden ? 'password' : 'text'}
                            value={v.value}
                            placeholder="Value"
                            onChange={(e) => updateVar(idx, { value: e.target.value })}
                          />
                          {v.secret && (
                            <button
                              type="button"
                              className="ghost"
                              style={{ fontSize: 11, padding: '2px 5px' }}
                              onClick={() =>
                                setRevealedSecrets((prev) => ({ ...prev, [v.id]: !prev[v.id] }))
                              }
                            >
                              {isHidden ? 'Show' : 'Hide'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                          <input
                            type="checkbox"
                            checked={Boolean(v.secret)}
                            onChange={(e) => updateVar(idx, { secret: e.target.checked })}
                          />
                          Secret
                        </label>
                      </td>
                      <td>
                        <input
                          type="text"
                          value={v.description ?? ''}
                          placeholder="Optional note"
                          onChange={(e) => updateVar(idx, { description: e.target.value })}
                        />
                      </td>
                      <td>
                        <button type="button" className="ghost" onClick={() => removeVar(idx)}>
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
                <tr key={draftVarId} className="lp-kv-draft-row">
                  <td>
                    <input type="checkbox" disabled checked={false} />
                  </td>
                  <td>
                    <input
                      type="text"
                      value=""
                      placeholder="Add collection variable..."
                      onChange={(e) => {
                        if (e.target.value) commitDraftVar({ key: e.target.value });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      value=""
                      placeholder="Value"
                      onChange={(e) => {
                        if (e.target.value) commitDraftVar({ value: e.target.value });
                      }}
                    />
                  </td>
                  <td />
                  <td>
                    <input
                      type="text"
                      value=""
                      placeholder="Optional note"
                      onChange={(e) => {
                        if (e.target.value) commitDraftVar({ description: e.target.value });
                      }}
                    />
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          </section>
        )}
      </div>

      {toast && <div className={`lp-toast ${toast.level}`}>{toast.message}</div>}
    </div>
  );
};
