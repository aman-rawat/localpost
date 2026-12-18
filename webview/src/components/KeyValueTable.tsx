import React from 'react';
import { FormDataItem, KeyValueItem } from '../../../src/shared/types';
import {
  parseBulkToKeyValues,
  serializeKeyValuesToBulk,
} from '../../../src/core/http/bulkKeyValue';

interface KeyValueTableProps {
  rows: KeyValueItem[];
  onChange: (rows: KeyValueItem[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  showDescription?: boolean;
  keySuggestions?: string[];
  readOnlyKeys?: boolean;
  allowBulkEdit?: boolean;
}

function makeRowId(): string {
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const KeyValueTable: React.FC<KeyValueTableProps> = ({
  rows,
  onChange,
  keyPlaceholder = 'Key',
  valuePlaceholder = 'Value',
  showDescription = true,
  keySuggestions,
  readOnlyKeys = false,
  allowBulkEdit = false,
}) => {
  const datalistId = React.useId();
  const [bulkMode, setBulkMode] = React.useState(false);
  const [bulkText, setBulkText] = React.useState('');
  const [draftId, setDraftId] = React.useState(makeRowId);

  const updateRow = (index: number, patch: Partial<KeyValueItem>): void => {
    const next = rows.map((row, idx) => (idx === index ? { ...row, ...patch } : row));
    onChange(next);
  };

  const commitDraftRow = (patch: Partial<KeyValueItem>): void => {
    const newRow: KeyValueItem = {
      id: draftId,
      key: '',
      value: '',
      description: '',
      enabled: true,
      ...patch,
    };
    setDraftId(makeRowId());
    onChange([...rows, newRow]);
  };

  const removeRow = (index: number): void => {
    onChange(rows.filter((_, idx) => idx !== index));
  };

  const toggleBulkMode = (): void => {
    if (!bulkMode) {
      setBulkText(serializeKeyValuesToBulk(rows));
      setBulkMode(true);
    } else {
      setBulkMode(false);
    }
  };

  const handleBulkChange = (text: string): void => {
    setBulkText(text);
    onChange(parseBulkToKeyValues(text, rows, makeRowId));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {allowBulkEdit && !readOnlyKeys && (
        <div className="lp-kv-toolbar">
          <span style={{ fontSize: 11, color: 'var(--lp-fg-muted)' }}>
            {bulkMode
              ? 'One entry per line (key: value). Prefix with // to disable a row.'
              : `${rows.filter((r) => r.enabled && r.key).length} active`}
          </span>
          <button
            type="button"
            className="ghost"
            style={{ fontSize: 11, padding: '2px 7px' }}
            onClick={toggleBulkMode}
          >
            {bulkMode ? 'Key-Value Edit' : 'Bulk Edit'}
          </button>
        </div>
      )}

      {bulkMode ? (
        <textarea
          className="lp-bulk-textarea"
          value={bulkText}
          onChange={(e) => handleBulkChange(e.target.value)}
          placeholder={'Content-Type: application/json\n//X-Disabled-Header: value'}
          rows={Math.max(6, bulkText.split('\n').length + 1)}
          spellCheck={false}
        />
      ) : (
        <>
          {keySuggestions && keySuggestions.length > 0 && (
            <datalist id={datalistId}>
              {keySuggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
          <table className="lp-kv-table">
            <thead>
              <tr>
                <th style={{ width: 30 }} />
                <th style={{ width: '30%' }}>Key</th>
                <th style={{ width: showDescription ? '36%' : '60%' }}>Value</th>
                {showDescription && <th>Description</th>}
                {!readOnlyKeys && <th style={{ width: 36 }} />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={row.id} className={row.enabled ? undefined : 'lp-kv-row-disabled'}>
                  <td>
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      onChange={(e) => updateRow(idx, { enabled: e.target.checked })}
                      aria-label="Enable row"
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      list={keySuggestions ? datalistId : undefined}
                      value={row.key}
                      readOnly={readOnlyKeys}
                      placeholder={keyPlaceholder}
                      onChange={(e) => updateRow(idx, { key: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      value={row.value}
                      placeholder={valuePlaceholder}
                      onChange={(e) => updateRow(idx, { value: e.target.value })}
                    />
                  </td>
                  {showDescription && (
                    <td>
                      <input
                        type="text"
                        value={row.description ?? ''}
                        placeholder="Description"
                        onChange={(e) => updateRow(idx, { description: e.target.value })}
                      />
                    </td>
                  )}
                  {!readOnlyKeys && (
                    <td>
                      <button
                        type="button"
                        className="ghost"
                        title="Delete row"
                        onClick={() => removeRow(idx)}
                      >
                        ✕
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!readOnlyKeys && (
                <tr key={draftId} className="lp-kv-draft-row">
                  <td>
                    <input type="checkbox" disabled checked={false} aria-label="New row" />
                  </td>
                  <td>
                    <input
                      type="text"
                      list={keySuggestions ? datalistId : undefined}
                      value=""
                      placeholder={keyPlaceholder}
                      onChange={(e) => {
                        if (e.target.value) commitDraftRow({ key: e.target.value });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      value=""
                      placeholder={valuePlaceholder}
                      onChange={(e) => {
                        if (e.target.value) commitDraftRow({ value: e.target.value });
                      }}
                    />
                  </td>
                  {showDescription && (
                    <td>
                      <input
                        type="text"
                        value=""
                        placeholder="Description"
                        onChange={(e) => {
                          if (e.target.value) commitDraftRow({ description: e.target.value });
                        }}
                      />
                    </td>
                  )}
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
};

interface FormDataTableProps {
  rows: FormDataItem[];
  onChange: (rows: FormDataItem[]) => void;
  onPickFile: (rowId: string) => void;
}

export const FormDataTable: React.FC<FormDataTableProps> = ({
  rows,
  onChange,
  onPickFile,
}) => {
  const [draftId, setDraftId] = React.useState(makeRowId);

  const updateRow = (index: number, patch: Partial<FormDataItem>): void => {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const commitDraftRow = (patch: Partial<FormDataItem>): string => {
    const id = draftId;
    const newRow: FormDataItem = {
      id,
      key: '',
      value: '',
      description: '',
      enabled: true,
      fieldType: 'text',
      ...patch,
    };
    setDraftId(makeRowId());
    onChange([...rows, newRow]);
    return id;
  };

  const removeRow = (index: number): void => {
    onChange(rows.filter((_, i) => i !== index));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <table className="lp-kv-table">
        <thead>
          <tr>
            <th style={{ width: 30 }} />
            <th style={{ width: '26%' }}>Key</th>
            <th style={{ width: 88 }}>Type</th>
            <th>Value / File</th>
            <th style={{ width: 36 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={row.id} className={row.enabled ? undefined : 'lp-kv-row-disabled'}>
              <td>
                <input
                  type="checkbox"
                  checked={row.enabled}
                  onChange={(e) => updateRow(idx, { enabled: e.target.checked })}
                />
              </td>
              <td>
                <input
                  type="text"
                  value={row.key}
                  placeholder="Field name"
                  onChange={(e) => updateRow(idx, { key: e.target.value })}
                />
              </td>
              <td>
                <select
                  value={row.fieldType}
                  onChange={(e) =>
                    updateRow(idx, {
                      fieldType: e.target.value === 'file' ? 'file' : 'text',
                    })
                  }
                >
                  <option value="text">Text</option>
                  <option value="file">File</option>
                </select>
              </td>
              <td>
                {row.fieldType === 'file' ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button type="button" onClick={() => onPickFile(row.id)}>
                      Select File
                    </button>
                    <span
                      style={{
                        fontFamily: 'var(--lp-mono)',
                        fontSize: 12,
                        color: row.unverifiedFile ? 'var(--lp-orange)' : 'var(--lp-fg-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={row.filePath}
                    >
                      {row.filePath || 'No file selected'}
                      {row.unverifiedFile ? ' (re-select to verify imported file)' : ''}
                    </span>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={row.value}
                    placeholder="Value"
                    onChange={(e) => updateRow(idx, { value: e.target.value })}
                  />
                )}
              </td>
              <td>
                <button
                  type="button"
                  className="ghost"
                  title="Delete row"
                  onClick={() => removeRow(idx)}
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
          <tr key={draftId} className="lp-kv-draft-row">
            <td>
              <input type="checkbox" disabled checked={false} aria-label="New field" />
            </td>
            <td>
              <input
                type="text"
                value=""
                placeholder="Field name"
                onChange={(e) => {
                  if (e.target.value) commitDraftRow({ key: e.target.value });
                }}
              />
            </td>
            <td>
              <select
                value="text"
                onChange={(e) => {
                  const fieldType = e.target.value === 'file' ? 'file' : 'text';
                  const id = commitDraftRow({ fieldType });
                  if (fieldType === 'file') onPickFile(id);
                }}
              >
                <option value="text">Text</option>
                <option value="file">File</option>
              </select>
            </td>
            <td>
              <input
                type="text"
                value=""
                placeholder="Value"
                onChange={(e) => {
                  if (e.target.value) commitDraftRow({ value: e.target.value });
                }}
              />
            </td>
            <td />
          </tr>
        </tbody>
      </table>
    </div>
  );
};
