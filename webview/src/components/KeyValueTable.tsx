import React from 'react';
import { FormDataItem, KeyValueItem } from '../../../src/shared/types';

interface KeyValueTableProps {
  rows: KeyValueItem[];
  onChange: (rows: KeyValueItem[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  showDescription?: boolean;
  keySuggestions?: string[];
  readOnlyKeys?: boolean;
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
}) => {
  const datalistId = React.useId();

  const updateRow = (index: number, patch: Partial<KeyValueItem>): void => {
    const next = rows.map((row, idx) => (idx === index ? { ...row, ...patch } : row));
    onChange(next);
  };

  const addRow = (): void => {
    onChange([
      ...rows,
      { id: makeRowId(), key: '', value: '', description: '', enabled: true },
    ]);
  };

  const removeRow = (index: number): void => {
    onChange(rows.filter((_, idx) => idx !== index));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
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
        </tbody>
      </table>
      {!readOnlyKeys && (
        <div>
          <button type="button" className="ghost" onClick={addRow}>
            + Add Row
          </button>
        </div>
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
  const updateRow = (index: number, patch: Partial<FormDataItem>): void => {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const addRow = (): void => {
    onChange([
      ...rows,
      {
        id: makeRowId(),
        key: '',
        value: '',
        description: '',
        enabled: true,
        fieldType: 'text',
      },
    ]);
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
        </tbody>
      </table>
      <div>
        <button type="button" className="ghost" onClick={addRow}>
          + Add Field
        </button>
      </div>
    </div>
  );
};
