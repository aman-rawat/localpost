import React from 'react';
import {
  beautifyJsonTemplate,
  validateJsonTemplate,
} from '../../../src/core/http/jsonTemplate';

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

const OPEN_TO_CLOSE: Record<string, string> = {
  '"': '"',
  '{': '}',
  '[': ']',
  '(': ')',
};

const CLOSING_CHARS = new Set(['"', '}', ']', ')']);
const AUTO_CLOSE_NEXT = /^($|\s|[}\]),;:])/;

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
    return validateJsonTemplate(value);
  }, [showFormatJson, value]);

  const handleFormat = (): void => {
    const formatted = beautifyJsonTemplate(value);
    if (formatted !== null) {
      onChange(formatted);
    }
  };

  const handleScroll = (): void => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const setValueWithCursor = (
    target: HTMLTextAreaElement,
    next: string,
    selStart: number,
    selEnd: number = selStart,
  ): void => {
    onChange(next);
    requestAnimationFrame(() => {
      target.selectionStart = selStart;
      target.selectionEnd = selEnd;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    const target = e.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;

    // Tab / Shift+Tab (single-line or multi-line indent/unindent)
    if (e.key === 'Tab') {
      e.preventDefault();
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const hasMultiLine = value.slice(start, end).includes('\n');

      if (!e.shiftKey && !hasMultiLine) {
        const next = value.slice(0, start) + '  ' + value.slice(end);
        setValueWithCursor(target, next, start + 2);
        return;
      }

      const block = value.slice(lineStart, end);
      const lines = block.split('\n');
      if (e.shiftKey) {
        let firstRemoved = 0;
        let totalRemoved = 0;
        const out = lines.map((line, idx) => {
          const match = /^ {1,2}|\t/.exec(line);
          if (!match) return line;
          const len = match[0].length;
          if (idx === 0) firstRemoved = len;
          totalRemoved += len;
          return line.slice(len);
        });
        const next = value.slice(0, lineStart) + out.join('\n') + value.slice(end);
        const nextStart = Math.max(lineStart, start - firstRemoved);
        const nextEnd = Math.max(nextStart, end - totalRemoved);
        setValueWithCursor(target, next, nextStart, nextEnd);
      } else {
        const out = lines.map((line) => '  ' + line);
        const next = value.slice(0, lineStart) + out.join('\n') + value.slice(end);
        setValueWithCursor(target, next, start + 2, end + lines.length * 2);
      }
      return;
    }

    // Enter auto-indent (and 3-line split inside {} or [])
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const currentLineBefore = value.slice(lineStart, start);
      const baseIndent = /^[\t ]*/.exec(currentLineBefore)?.[0] ?? '';
      const prevChar = value[start - 1] ?? '';
      const nextChar = value[end] ?? '';

      if ((prevChar === '{' && nextChar === '}') || (prevChar === '[' && nextChar === ']')) {
        const innerIndent = baseIndent + '  ';
        const insert = `\n${innerIndent}\n${baseIndent}`;
        const next = value.slice(0, start) + insert + value.slice(end);
        setValueWithCursor(target, next, start + 1 + innerIndent.length);
        return;
      }

      const extraIndent = prevChar === '{' || prevChar === '[' ? '  ' : '';
      const insert = `\n${baseIndent}${extraIndent}`;
      const next = value.slice(0, start) + insert + value.slice(end);
      setValueWithCursor(target, next, start + insert.length);
      return;
    }

    // Backspace deletes empty auto-closed pair
    if (e.key === 'Backspace' && start === end && start > 0) {
      const prevChar = value[start - 1];
      const nextChar = value[start];
      if (OPEN_TO_CLOSE[prevChar] === nextChar) {
        e.preventDefault();
        const next = value.slice(0, start - 1) + value.slice(start + 1);
        setValueWithCursor(target, next, start - 1);
        return;
      }
    }

    // Skip over matching closing delimiter
    if (!e.metaKey && !e.ctrlKey && !e.altKey && start === end && CLOSING_CHARS.has(e.key)) {
      if (value[start] === e.key) {
        e.preventDefault();
        setValueWithCursor(target, value, start + 1);
        return;
      }
    }

    // Auto-close pairs or wrap selection
    if (!e.metaKey && !e.ctrlKey && !e.altKey && OPEN_TO_CLOSE[e.key]) {
      const close = OPEN_TO_CLOSE[e.key];
      const nextChar = value[end] ?? '';
      if (start !== end) {
        e.preventDefault();
        const selected = value.slice(start, end);
        const next = value.slice(0, start) + e.key + selected + close + value.slice(end);
        setValueWithCursor(target, next, start + 1, end + 1);
        return;
      }
      if (AUTO_CLOSE_NEXT.test(nextChar)) {
        e.preventDefault();
        const next = value.slice(0, start) + e.key + close + value.slice(end);
        setValueWithCursor(target, next, start + 1);
      }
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
              {jsonStatus.valid
                ? 'Valid JSON'
                : `Invalid JSON${jsonStatus.line ? ` (Ln ${jsonStatus.line}${jsonStatus.column ? `, Col ${jsonStatus.column}` : ''})` : ''}`}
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

      {jsonStatus && !jsonStatus.valid && (
        <div className="lp-code-error-bar" role="alert">
          {jsonStatus.line
            ? `Ln ${jsonStatus.line}${jsonStatus.column ? `, Col ${jsonStatus.column}` : ''}: `
            : ''}
          {jsonStatus.message}
        </div>
      )}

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
