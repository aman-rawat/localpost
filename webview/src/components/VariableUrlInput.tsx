import React from 'react';
import { ResolvedVariableInfo } from '../../../src/shared/types';

interface VariableUrlInputProps {
  value: string;
  onChange: (value: string) => void;
  onPasteCurl: (curlText: string) => void;
  onSubmit: () => void;
  variableLookup: Record<string, ResolvedVariableInfo>;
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
  onChange,
  onPasteCurl,
  onSubmit,
  variableLookup,
}) => {
  const tokens = React.useMemo(() => {
    const found: string[] = [];
    const seen = new Set<string>();
    let match: RegExpExecArray | null;
    const rx = new RegExp(TOKEN_REGEX.source, 'g');
    while ((match = rx.exec(value)) !== null) {
      const name = match[1].trim();
      if (!seen.has(name)) {
        seen.add(name);
        found.push(name);
      }
    }
    return found;
  }, [value]);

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
            if (!info) {
              return (
                <span
                  key={name}
                  className="lp-var-pill unresolved"
                  title="Variable not found in active environment, collection, or globals"
                >
                  {`{{${name}}}`} unresolved
                </span>
              );
            }
            const displayVal = info.secret
              ? '••••••'
              : info.value.length > 36
                ? `${info.value.slice(0, 35)}…`
                : info.value;
            return (
              <span
                key={name}
                className="lp-var-pill"
                title={`Source: ${info.source}`}
              >
                {`{{${name}}}`} = {displayVal || '(empty)'}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};
