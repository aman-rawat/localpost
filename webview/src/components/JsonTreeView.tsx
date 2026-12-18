import React from 'react';

interface JsonTreeViewProps {
  data: unknown;
  searchQuery?: string;
  hasActiveEnvironment: boolean;
  collectionId?: string;
  onCopyText: (text: string, label: string) => void;
  onUpsertVariable: (payload: {
    scope: 'environment' | 'globals' | 'collection';
    collectionId?: string;
    key: string;
    value: string;
    secret: boolean;
  }) => void;
}

interface SaveVarDraft {
  key: string;
  value: string;
  scope: 'environment' | 'globals' | 'collection';
  secret: boolean;
}

function formatJsonValueForCopy(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === null) return 'null';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

function appendJsonPath(parent: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${parent}[${key}]`;
  }
  const simpleIdent = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key);
  if (!parent) return simpleIdent ? key : `["${key}"]`;
  return simpleIdent ? `${parent}.${key}` : `${parent}["${key}"]`;
}

function highlightInline(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let start = 0;
  let idx = lower.indexOf(qLower, start);
  let k = 0;
  while (idx !== -1) {
    if (idx > start) parts.push(text.slice(start, idx));
    parts.push(
      <mark key={k++} className="lp-find-match">
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    start = idx + q.length;
    idx = lower.indexOf(qLower, start);
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts.length > 0 ? parts : text;
}

export const JsonTreeView: React.FC<JsonTreeViewProps> = ({
  data,
  searchQuery = '',
  hasActiveEnvironment,
  collectionId,
  onCopyText,
  onUpsertVariable,
}) => {
  const [collapseOverride, setCollapseOverride] = React.useState<{
    mode: 'default' | 'expandAll' | 'collapseAll';
    version: number;
  }>({ mode: 'default', version: 0 });
  const [saveDraft, setSaveDraft] = React.useState<SaveVarDraft | null>(null);

  const openSaveVar = (suggestedKey: string, val: unknown): void => {
    const cleanedKey = suggestedKey.replace(/[^a-zA-Z0-9_]/g, '_') || 'responseVar';
    setSaveDraft({
      key: cleanedKey,
      value: formatJsonValueForCopy(val),
      scope: hasActiveEnvironment ? 'environment' : 'globals',
      secret: false,
    });
  };

  const handleSaveVar = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!saveDraft || !saveDraft.key.trim()) return;
    onUpsertVariable({
      scope: saveDraft.scope,
      collectionId: saveDraft.scope === 'collection' ? collectionId : undefined,
      key: saveDraft.key.trim(),
      value: saveDraft.value,
      secret: saveDraft.secret,
    });
    setSaveDraft(null);
  };

  return (
    <div className="lp-json-tree-wrap">
      <div className="lp-json-tree-toolbar">
        <button
          type="button"
          className="ghost"
          style={{ fontSize: 11, padding: '2px 7px' }}
          onClick={() =>
            setCollapseOverride((prev) => ({ mode: 'expandAll', version: prev.version + 1 }))
          }
        >
          Expand All
        </button>
        <button
          type="button"
          className="ghost"
          style={{ fontSize: 11, padding: '2px 7px' }}
          onClick={() =>
            setCollapseOverride((prev) => ({ mode: 'collapseAll', version: prev.version + 1 }))
          }
        >
          Collapse All
        </button>
        <span style={{ fontSize: 11, color: 'var(--lp-fg-muted)', marginLeft: 'auto' }}>
          Hover any node to copy value, path, or save as variable
        </span>
      </div>

      {saveDraft && (
        <form className="lp-banner lp-tree-save-bar" onSubmit={handleSaveVar}>
          <span style={{ fontWeight: 600, fontSize: 12 }}>Save as var:</span>
          <input
            type="text"
            value={saveDraft.key}
            onChange={(e) => setSaveDraft({ ...saveDraft, key: e.target.value })}
            placeholder="Variable name"
            style={{ width: 140, fontSize: 12, padding: '3px 6px' }}
            autoFocus
            required
          />
          <select
            value={saveDraft.scope}
            onChange={(e) =>
              setSaveDraft({
                ...saveDraft,
                scope: e.target.value as 'environment' | 'globals' | 'collection',
              })
            }
            style={{ fontSize: 12, padding: '3px 6px' }}
          >
            {hasActiveEnvironment && <option value="environment">Active Environment</option>}
            {collectionId && <option value="collection">Collection</option>}
            <option value="globals">Globals</option>
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
            <input
              type="checkbox"
              checked={saveDraft.secret}
              onChange={(e) => setSaveDraft({ ...saveDraft, secret: e.target.checked })}
            />
            Secret
          </label>
          <button type="submit" className="primary" style={{ fontSize: 11, padding: '3px 8px' }}>
            Save
          </button>
          <button
            type="button"
            className="ghost"
            style={{ fontSize: 11, padding: '3px 6px' }}
            onClick={() => setSaveDraft(null)}
          >
            Cancel
          </button>
        </form>
      )}

      <div className="lp-json-tree-body">
        <TreeNode
          nodeKey={undefined}
          value={data}
          path=""
          depth={0}
          searchQuery={searchQuery}
          collapseOverride={collapseOverride}
          onCopyText={onCopyText}
          onSaveVar={openSaveVar}
        />
      </div>
    </div>
  );
};

interface TreeNodeProps {
  nodeKey: string | number | undefined;
  value: unknown;
  path: string;
  depth: number;
  searchQuery: string;
  collapseOverride: { mode: 'default' | 'expandAll' | 'collapseAll'; version: number };
  onCopyText: (text: string, label: string) => void;
  onSaveVar: (suggestedKey: string, val: unknown) => void;
}

const TreeNode: React.FC<TreeNodeProps> = ({
  nodeKey,
  value,
  path,
  depth,
  searchQuery,
  collapseOverride,
  onCopyText,
  onSaveVar,
}) => {
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object' && !isArray;
  const isContainer = isArray || isObject;

  const [expanded, setExpanded] = React.useState(depth < 2);

  React.useEffect(() => {
    if (collapseOverride.version === 0) return;
    if (collapseOverride.mode === 'expandAll') setExpanded(true);
    else if (collapseOverride.mode === 'collapseAll') setExpanded(depth === 0);
  }, [collapseOverride, depth]);

  const entries: Array<[string | number, unknown]> = isArray
    ? (value as unknown[]).map((v, idx) => [idx, v])
    : isObject
      ? Object.entries(value as Record<string, unknown>)
      : [];

  const summary = isArray
    ? `[${entries.length} ${entries.length === 1 ? 'item' : 'items'}]`
    : isObject
      ? `{${entries.length} ${entries.length === 1 ? 'key' : 'keys'}}`
      : '';

  const keyLabel =
    nodeKey === undefined
      ? null
      : typeof nodeKey === 'number'
        ? <span className="lp-tree-index">{nodeKey}: </span>
        : <span className="json-key">&quot;{highlightInline(nodeKey, searchQuery)}&quot;: </span>;

  const renderPrimitive = (): React.ReactNode => {
    if (value === null) return <span className="json-null">null</span>;
    if (typeof value === 'boolean') {
      return <span className="json-boolean">{highlightInline(String(value), searchQuery)}</span>;
    }
    if (typeof value === 'number') {
      return <span className="json-number">{highlightInline(String(value), searchQuery)}</span>;
    }
    if (typeof value === 'string') {
      return (
        <span className="json-string">
          &quot;{highlightInline(value, searchQuery)}&quot;
        </span>
      );
    }
    return <span>{String(value)}</span>;
  };

  const suggestedVarKey =
    typeof nodeKey === 'string'
      ? nodeKey
      : path
        ? path.split(/[.\[\]]+/).filter(Boolean).pop() || 'value'
        : 'responseValue';

  return (
    <div className="lp-tree-node" style={{ paddingLeft: depth === 0 ? 0 : 16 }}>
      <div className="lp-tree-row">
        {isContainer ? (
          <button
            type="button"
            className="lp-tree-toggle"
            onClick={() => setExpanded((e) => !e)}
            aria-label={expanded ? 'Collapse' : 'Expand'}
          >
            {expanded ? '▾' : '▸'}
          </button>
        ) : (
          <span className="lp-tree-toggle-spacer" />
        )}

        <span className="lp-tree-content">
          {keyLabel}
          {isContainer ? (
            <span className="lp-tree-summary" onClick={() => setExpanded((e) => !e)}>
              {summary}
            </span>
          ) : (
            renderPrimitive()
          )}
        </span>

        <span className="lp-tree-actions">
          <button
            type="button"
            className="ghost"
            style={{ fontSize: 10, padding: '1px 5px' }}
            onClick={() => onCopyText(formatJsonValueForCopy(value), 'JSON value')}
          >
            Copy
          </button>
          {path && (
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 10, padding: '1px 5px' }}
              onClick={() => onCopyText(path, 'JSON path')}
            >
              Path
            </button>
          )}
          <button
            type="button"
            className="ghost"
            style={{ fontSize: 10, padding: '1px 5px' }}
            onClick={() => onSaveVar(suggestedVarKey, value)}
          >
            Save var
          </button>
        </span>
      </div>

      {isContainer && expanded && entries.length > 0 && (
        <div>
          {entries.map(([childKey, childVal]) => {
            const childPath = appendJsonPath(path, childKey);
            return (
              <TreeNode
                key={String(childKey)}
                nodeKey={childKey}
                value={childVal}
                path={childPath}
                depth={depth + 1}
                searchQuery={searchQuery}
                collapseOverride={collapseOverride}
                onCopyText={onCopyText}
                onSaveVar={onSaveVar}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
