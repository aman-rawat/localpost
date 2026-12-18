import React from 'react';
import { KeyValueItem, ResolvedVariableInfo } from '../../../src/shared/types';
import { extractTokensFromText } from '../../../src/core/variables/extract';
import { VariablePill } from './VariablePill';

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
}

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
}) => {
  const tokens = React.useMemo(() => {
    const combined = [value, ...pathParams.filter((p) => p.enabled).map((p) => p.value)].join(' ');
    return extractTokensFromText(combined);
  }, [value, pathParams]);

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
          {tokens.map((name) => (
            <VariablePill
              key={name}
              name={name}
              info={variableLookup[name]}
              hasActiveEnvironment={hasActiveEnvironment}
              activeEnvironmentName={activeEnvironmentName}
              collectionId={collectionId}
              collectionName={collectionName}
              onUpsertVariable={onUpsertVariable}
              onOpenVariableEditor={onOpenVariableEditor}
            />
          ))}
        </div>
      )}
    </div>
  );
};
