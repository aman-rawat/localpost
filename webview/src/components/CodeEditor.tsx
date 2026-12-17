import React from 'react';

interface SnippetOption {
  label: string;
  code: string;
}

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language?: string;
  placeholder?: string;
  showFormatJson?: boolean;
  snippets?: SnippetOption[];
  minHeight?: number;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  value,
  onChange,
  language,
  placeholder,
  showFormatJson = false,
  snippets,
  minHeight = 160,
}) => {
  const gutterRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  const lineCount = Math.max(1, value.split('\n').length);

  const jsonStatus = React.useMemo(() => {
    if (!showFormatJson || !value.trim()) return undefined;
    try {
      JSON.parse(value);
      return { valid: true, message: 'Valid JSON' };
    } catch (err) {
      return {
        valid: false,
        message: err instanceof Error ? err.message : 'Invalid JSON',
      };
    }
  }, [showFormatJson, value]);

  const handleFormat = (): void => {
    try {
      const formatted = JSON.stringify(JSON.parse(value), null, 2);
      onChange(formatted);
    } catch {
      // ignore invalid JSON
    }
  };

  const handleScroll = (): void => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = value.slice(0, start) + '  ' + value.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  const appendSnippet = (snippet: string): void => {
    const sep = value.trim() ? '\n\n' : '';
    onChange(`${value}${sep}${snippet}`);
  };

  return (
    <div className="lp-code-wrap" style={{ minHeight }}>
      <div className="lp-code-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {language && (
            <span style={{ color: 'var(--lp-fg-muted)', textTransform: 'uppercase' }}>
              {language}
            </span>
          )}
          {jsonStatus && (
            <span
              style={{
                color: jsonStatus.valid ? 'var(--lp-green)' : 'var(--lp-orange)',
              }}
              title={jsonStatus.message}
            >
              {jsonStatus.valid ? 'Valid JSON' : 'Invalid JSON'}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {snippets &&
            snippets.map((s) => (
              <button
                key={s.label}
                type="button"
                className="ghost"
                style={{ fontSize: 11, padding: '2px 6px' }}
                onClick={() => appendSnippet(s.code)}
              >
                + {s.label}
              </button>
            ))}
          {showFormatJson && (
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, padding: '2px 6px' }}
              disabled={!jsonStatus?.valid}
              onClick={handleFormat}
            >
              Beautify JSON
            </button>
          )}
        </div>
      </div>
      <div className="lp-code-body">
        <div ref={gutterRef} className="lp-code-gutter" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          className="lp-code-textarea"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          spellCheck={false}
        />
      </div>
    </div>
  );
};
