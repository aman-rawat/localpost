export interface HighlightSegment {
  text: string;
  cls?: string;
  matchIndex?: number;
  isActiveMatch?: boolean;
}

const JSON_TOKEN_RX =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;

interface Range {
  start: number;
  end: number;
  cls?: string;
  matchIndex?: number;
}

function findMatchRanges(
  lineText: string,
  query: string,
  matchCounter: { current: number },
): Range[] {
  if (!query) return [];
  const lower = lineText.toLowerCase();
  const qLower = query.toLowerCase();
  const ranges: Range[] = [];
  let pos = 0;
  let idx = lower.indexOf(qLower, pos);
  while (idx !== -1) {
    ranges.push({
      start: idx,
      end: idx + query.length,
      matchIndex: matchCounter.current++,
    });
    pos = idx + query.length;
    idx = lower.indexOf(qLower, pos);
  }
  return ranges;
}

function tokenizeJsonLine(lineText: string): Range[] {
  const ranges: Range[] = [];
  const rx = new RegExp(JSON_TOKEN_RX.source, 'g');
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = rx.exec(lineText)) !== null) {
    if (m.index > lastIdx) {
      ranges.push({ start: lastIdx, end: m.index });
    }
    const token = m[0];
    let cls = 'json-number';
    if (token.startsWith('"')) {
      cls = m[2] ? 'json-key' : 'json-string';
    } else if (token === 'true' || token === 'false') {
      cls = 'json-boolean';
    } else if (token === 'null') {
      cls = 'json-null';
    }
    ranges.push({ start: m.index, end: m.index + token.length, cls });
    lastIdx = m.index + token.length;
  }

  if (lastIdx < lineText.length) {
    ranges.push({ start: lastIdx, end: lineText.length });
  }
  return ranges;
}

export function buildJsonFindSegments(
  lineText: string,
  query: string,
  matchCounter: { current: number },
  activeMatchIdx: number,
): HighlightSegment[] {
  const tokenRanges = tokenizeJsonLine(lineText);
  const matchRanges = findMatchRanges(lineText, query, matchCounter);

  if (matchRanges.length === 0) {
    return tokenRanges.map((t) => ({
      text: lineText.slice(t.start, t.end),
      cls: t.cls,
    }));
  }

  const boundaries = new Set<number>([0, lineText.length]);
  for (const t of tokenRanges) {
    boundaries.add(t.start);
    boundaries.add(t.end);
  }
  for (const m of matchRanges) {
    boundaries.add(m.start);
    boundaries.add(m.end);
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);

  const segments: HighlightSegment[] = [];
  let tIdx = 0;
  let mIdx = 0;

  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (end <= start) continue;

    while (tIdx < tokenRanges.length && tokenRanges[tIdx].end <= start) tIdx++;
    while (mIdx < matchRanges.length && matchRanges[mIdx].end <= start) mIdx++;

    const tok =
      tIdx < tokenRanges.length && tokenRanges[tIdx].start <= start && tokenRanges[tIdx].end >= end
        ? tokenRanges[tIdx]
        : undefined;
    const match =
      mIdx < matchRanges.length && matchRanges[mIdx].start <= start && matchRanges[mIdx].end >= end
        ? matchRanges[mIdx]
        : undefined;

    segments.push({
      text: lineText.slice(start, end),
      cls: tok?.cls,
      matchIndex: match?.matchIndex,
      isActiveMatch: match !== undefined && match.matchIndex === activeMatchIdx,
    });
  }

  return segments;
}
