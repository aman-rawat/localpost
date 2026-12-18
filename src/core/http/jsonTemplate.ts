export interface JsonTemplateValidation {
  valid: boolean;
  message: string;
  line?: number;
  column?: number;
}

interface MaskedTemplate {
  masked: string;
  tokens: Array<{ sentinel: string; raw: string; startInOriginal: number; lengthDiff: number }>;
}

const TEMPLATE_AT_START = /^\{\{\s*[^{}\s]+\s*\}\}/;

function maskUnquotedTemplates(text: string): MaskedTemplate {
  let out = '';
  const tokens: MaskedTemplate['tokens'] = [];
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '{' && text[i + 1] === '{') {
      const m = TEMPLATE_AT_START.exec(text.slice(i));
      if (m) {
        const raw = m[0];
        const sentinel = `"__LP_TPL_${tokens.length}__"`;
        tokens.push({
          sentinel,
          raw,
          startInOriginal: i,
          lengthDiff: sentinel.length - raw.length,
        });
        out += sentinel;
        i += raw.length;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return { masked: out, tokens };
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let col = 1;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, column: col };
}

function extractErrorLocation(
  message: string,
  masked: string,
  original: string,
  tokens: MaskedTemplate['tokens'],
): { line?: number; column?: number } {
  const posMatch = /position\s+(\d+)/i.exec(message);
  if (posMatch) {
    const maskedPos = Number(posMatch[1]);
    let adjustment = 0;
    for (const tok of tokens) {
      const tokStartInMasked = tok.startInOriginal + adjustment;
      if (tokStartInMasked + tok.sentinel.length <= maskedPos) {
        adjustment += tok.lengthDiff;
      } else {
        break;
      }
    }
    const origOffset = Math.max(0, maskedPos - adjustment);
    return offsetToLineCol(original, origOffset);
  }

  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message);
  if (lineColMatch) {
    return {
      line: Number(lineColMatch[1]),
      column: Number(lineColMatch[2]),
    };
  }

  // Fallback: detect trailing comma or end-of-input line
  if (masked.trim().length > 0) {
    const lines = original.split('\n');
    return { line: lines.length, column: Math.max(1, lines[lines.length - 1].length) };
  }
  return {};
}

export function validateJsonTemplate(text: string): JsonTemplateValidation {
  if (!text.trim()) {
    return { valid: true, message: 'Valid JSON' };
  }

  const { masked, tokens } = maskUnquotedTemplates(text);
  try {
    JSON.parse(masked);
    return { valid: true, message: 'Valid JSON' };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Invalid JSON';
    const loc = extractErrorLocation(rawMsg, masked, text, tokens);
    return {
      valid: false,
      message: rawMsg,
      line: loc.line,
      column: loc.column,
    };
  }
}

export function beautifyJsonTemplate(text: string): string | null {
  if (!text.trim()) return null;
  const { masked, tokens } = maskUnquotedTemplates(text);
  try {
    const parsed = JSON.parse(masked);
    let formatted = JSON.stringify(parsed, null, 2);
    for (const tok of tokens) {
      formatted = formatted.replace(tok.sentinel, tok.raw);
    }
    return formatted;
  } catch {
    return null;
  }
}
