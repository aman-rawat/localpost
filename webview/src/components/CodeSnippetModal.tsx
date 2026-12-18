import React from 'react';
import { CodeSnippetLanguage } from '../../../src/shared/types';

interface CodeSnippetModalProps {
  language: CodeSnippetLanguage;
  code: string;
  resolveVariables: boolean;
  onChangeLanguage: (lang: CodeSnippetLanguage) => void;
  onChangeResolve: (resolve: boolean) => void;
  onCopy: (code: string) => void;
  onClose: () => void;
}

const LANGUAGES: Array<{ id: CodeSnippetLanguage; label: string }> = [
  { id: 'curl', label: 'cURL' },
  { id: 'fetch', label: 'JavaScript (fetch)' },
  { id: 'axios', label: 'Node (axios)' },
  { id: 'python', label: 'Python (requests)' },
];

export const CodeSnippetModal: React.FC<CodeSnippetModalProps> = ({
  language,
  code,
  resolveVariables,
  onChangeLanguage,
  onChangeResolve,
  onCopy,
  onClose,
}) => {
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div className="lp-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lp-modal-header">
          <span>Code Snippet</span>
          <button type="button" className="ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="lp-modal-body">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', gap: 4 }}>
              {LANGUAGES.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={language === l.id ? 'primary' : 'ghost'}
                  onClick={() => onChangeLanguage(l.id)}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={resolveVariables}
                onChange={(e) => onChangeResolve(e.target.checked)}
              />
              Resolve {'{{variables}}'}
            </label>
          </div>
          <pre
            className="lp-pre"
            style={{
              background: 'var(--lp-bg)',
              border: '1px solid var(--lp-border)',
              borderRadius: 4,
              maxHeight: 380,
            }}
          >
            {code || 'Generating snippet...'}
          </pre>
        </div>
        <div className="lp-modal-footer">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button type="button" className="primary" onClick={() => onCopy(code)}>
            Copy Snippet
          </button>
        </div>
      </div>
    </div>
  );
};
