import React from 'react';
import { Environment, VariableItem } from '../../../src/shared/types';
import { postToHost, subscribeHostMessages } from '../vscodeApi';
import { resolveNextEnvSelection } from './envSelection';

function makeVarId(): string {
  return `var-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

type PendingSwitchAction =
  | { kind: 'select'; id: string | 'globals' }
  | { kind: 'create'; name: string };

export const EnvironmentEditor: React.FC = () => {
  const [environments, setEnvironments] = React.useState<Environment[]>([]);
  const [globals, setGlobals] = React.useState<VariableItem[]>([]);
  const [activeEnvironmentId, setActiveEnvironmentId] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | 'globals'>('globals');

  const [draftName, setDraftName] = React.useState('');
  const [draftVars, setDraftVars] = React.useState<VariableItem[]>([]);
  const [draftRowId, setDraftRowId] = React.useState(makeVarId);
  const [isDirty, setIsDirty] = React.useState(false);
  const [initialized, setInitialized] = React.useState(false);
  const [revealedSecrets, setRevealedSecrets] = React.useState<Record<string, boolean>>({});
  const [newEnvName, setNewEnvName] = React.useState('');
  const [pendingSwitch, setPendingSwitch] = React.useState<PendingSwitchAction | null>(null);
  const [toast, setToast] = React.useState<{ level: 'info' | 'error'; message: string } | null>(
    null,
  );

  const isDirtyRef = React.useRef(false);
  isDirtyRef.current = isDirty;
  const initializedRef = React.useRef(false);
  initializedRef.current = initialized;
  const selectedIdRef = React.useRef<string | 'globals'>('globals');
  selectedIdRef.current = selectedId;

  const loadSelection = React.useCallback(
    (id: string | 'globals', envs: Environment[], globs: VariableItem[]) => {
      setSelectedId(id);
      setIsDirty(false);
      setPendingSwitch(null);
      if (id === 'globals') {
        setDraftName('Globals');
        setDraftVars(globs.map((v) => ({ ...v })));
      } else {
        const found = envs.find((e) => e.id === id);
        if (found) {
          setDraftName(found.name);
          setDraftVars(found.variables.map((v) => ({ ...v })));
        } else {
          setSelectedId('globals');
          setDraftName('Globals');
          setDraftVars(globs.map((v) => ({ ...v })));
        }
      }
    },
    [],
  );

  React.useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      if (msg.type === 'initEnvironments') {
        setEnvironments(msg.environments);
        setGlobals(msg.globals);
        setActiveEnvironmentId(msg.activeEnvironmentId);
        // Preserve user's unsaved draft when a background broadcastSyncState fires
        if (!initializedRef.current || !isDirtyRef.current || msg.forceSelect) {
          const targetId = resolveNextEnvSelection({
            initialized: initializedRef.current,
            currentSelectedId: selectedIdRef.current,
            incomingSelectedId: msg.selectedId,
            forceSelect: msg.forceSelect,
            environments: msg.environments,
          });
          setInitialized(true);
          if (!isDirtyRef.current || msg.forceSelect) {
            loadSelection(targetId, msg.environments, msg.globals);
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
  }, [loadSelection]);

  const handleSave = React.useCallback((): void => {
    const cleaned = draftVars.filter((v) => v.key.trim().length > 0 || v.value.length > 0);
    setIsDirty(false);
    setPendingSwitch(null);
    if (selectedId === 'globals') {
      postToHost({ type: 'saveGlobals', variables: cleaned });
    } else {
      const existing = environments.find((e) => e.id === selectedId);
      if (!existing) return;
      postToHost({
        type: 'saveEnvironment',
        environment: {
          ...existing,
          name: draftName.trim() || existing.name,
          variables: cleaned,
        },
      });
    }
  }, [draftVars, draftName, selectedId, environments]);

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

  const requestSelect = (nextId: string | 'globals'): void => {
    if (nextId === selectedId) return;
    if (isDirty) {
      setPendingSwitch({ kind: 'select', id: nextId });
      return;
    }
    loadSelection(nextId, environments, globals);
  };

  const handleCreateEnv = (e: React.FormEvent): void => {
    e.preventDefault();
    const trimmed = newEnvName.trim();
    if (!trimmed) return;
    if (isDirty) {
      setPendingSwitch({ kind: 'create', name: trimmed });
      return;
    }
    postToHost({ type: 'createEnvironment', name: trimmed });
    setNewEnvName('');
  };

  const executePendingSwitch = (saveFirst: boolean): void => {
    if (!pendingSwitch) return;
    const action = pendingSwitch;
    setPendingSwitch(null);

    if (saveFirst) {
      handleSave();
      if (action.kind === 'create') {
        postToHost({ type: 'createEnvironment', name: action.name });
        setNewEnvName('');
      } else {
        selectedIdRef.current = action.id;
        loadSelection(action.id, environments, globals);
      }
      return;
    }

    setIsDirty(false);
    if (action.kind === 'select') {
      loadSelection(action.id, environments, globals);
    } else {
      postToHost({ type: 'createEnvironment', name: action.name });
      setNewEnvName('');
    }
  };

  const updateVar = (idx: number, patch: Partial<VariableItem>): void => {
    setIsDirty(true);
    setDraftVars((prev) => prev.map((v, i) => (i === idx ? { ...v, ...patch } : v)));
  };

  const commitDraftVar = (patch: Partial<VariableItem>): void => {
    const id = draftRowId;
    setDraftRowId(makeVarId());
    setIsDirty(true);
    setDraftVars((prev) => [
      ...prev,
      { id, key: '', value: '', enabled: true, secret: false, description: '', ...patch },
    ]);
  };

  const removeVar = (idx: number): void => {
    setIsDirty(true);
    setDraftVars((prev) => prev.filter((_, i) => i !== idx));
  };

  const currentLabel = selectedId === 'globals' ? 'Globals' : draftName || 'this environment';

  return (
    <div className="lp-app">
      <div className="lp-topbar">
        <strong>Local Environments &amp; Variables</strong>
        <span style={{ fontSize: 12, color: 'var(--lp-fg-muted)' }}>
          Secret values are stored in your OS Keychain via VS Code SecretStorage, never in plaintext JSON.
        </span>
      </div>

      <div className="lp-sidebar-split">
        <div className="lp-sidebar-list">
          <div
            className={`lp-sidebar-item ${selectedId === 'globals' ? 'active' : ''}`}
            onClick={() => requestSelect('globals')}
          >
            <span>Globals</span>
            <span className="lp-badge">{globals.length}</span>
          </div>

          <div
            style={{
              fontSize: 11,
              color: 'var(--lp-fg-muted)',
              textTransform: 'uppercase',
              padding: '8px 6px 2px',
            }}
          >
            Environments
          </div>

          {environments.map((env) => (
            <div
              key={env.id}
              className={`lp-sidebar-item ${selectedId === env.id ? 'active' : ''}`}
              onClick={() => requestSelect(env.id)}
            >
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {env.name}
              </span>
              {activeEnvironmentId === env.id && <span className="lp-badge pass">Active</span>}
            </div>
          ))}

          <form
            onSubmit={handleCreateEnv}
            style={{ marginTop: 'auto', paddingTop: 10, display: 'flex', gap: 4 }}
          >
            <input
              type="text"
              value={newEnvName}
              onChange={(e) => setNewEnvName(e.target.value)}
              placeholder="New environment..."
              style={{ flex: 1, minWidth: 0, fontSize: 12 }}
            />
            <button type="submit" className="primary" style={{ padding: '4px 8px' }}>
              +
            </button>
          </form>
        </div>

        <div className="lp-tab-panel">
          {pendingSwitch && (
            <div className="lp-banner" role="alert">
              <span>
                You have unsaved changes in <strong>{currentLabel}</strong>.
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="primary"
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  onClick={() => executePendingSwitch(true)}
                >
                  Save &amp; Switch
                </button>
                <button
                  type="button"
                  className="danger"
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  onClick={() => executePendingSwitch(false)}
                >
                  Discard &amp; Switch
                </button>
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  onClick={() => setPendingSwitch(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            {selectedId === 'globals' ? (
              <h3 style={{ margin: 0 }}>Global Variables</h3>
            ) : (
              <input
                type="text"
                value={draftName}
                onChange={(e) => {
                  setIsDirty(true);
                  setDraftName(e.target.value);
                }}
                style={{ fontWeight: 600, fontSize: 14, minWidth: 220 }}
              />
            )}

            <div style={{ display: 'flex', gap: 6 }}>
              {selectedId !== 'globals' && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      postToHost({
                        type: 'setActiveEnvironment',
                        environmentId: activeEnvironmentId === selectedId ? null : selectedId,
                      })
                    }
                  >
                    {activeEnvironmentId === selectedId ? 'Deactivate' : 'Set Active'}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() =>
                      postToHost({ type: 'deleteEnvironment', environmentId: selectedId })
                    }
                  >
                    Delete
                  </button>
                </>
              )}
              <button
                type="button"
                className="primary"
                onClick={handleSave}
                title="Save changes (Cmd/Ctrl+S)"
              >
                {isDirty ? '• Save Changes' : 'Save Changes'}
              </button>
            </div>
          </div>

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
              {draftVars.map((v, idx) => {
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
                        placeholder="e.g. baseUrl"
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
                            title={isHidden ? 'Reveal secret' : 'Hide secret'}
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
              <tr key={draftRowId} className="lp-kv-draft-row">
                <td>
                  <input type="checkbox" disabled checked={false} />
                </td>
                <td>
                  <input
                    type="text"
                    value=""
                    placeholder="Add variable..."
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
        </div>
      </div>

      {toast && <div className={`lp-toast ${toast.level}`}>{toast.message}</div>}
    </div>
  );
};
