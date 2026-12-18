import { KeyValueItem } from '../../shared/types';

function defaultMakeId(): string {
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function serializeKeyValuesToBulk(rows: KeyValueItem[]): string {
  const lines: string[] = [];
  for (const row of rows) {
    if (!row.key.trim() && !row.value) continue;
    const prefix = row.enabled ? '' : '//';
    const valPart = row.value.length > 0 ? ` ${row.value}` : '';
    lines.push(`${prefix}${row.key}:${valPart}`);
  }
  return lines.join('\n');
}

export function parseBulkToKeyValues(
  text: string,
  existingRows: KeyValueItem[],
  makeId: () => string = defaultMakeId,
): KeyValueItem[] {
  const buckets = new Map<string, KeyValueItem[]>();
  for (const row of existingRows) {
    const list = buckets.get(row.key) ?? [];
    list.push(row);
    buckets.set(row.key, list);
  }

  const result: KeyValueItem[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let enabled = true;
    let body = trimmed;
    if (body.startsWith('//')) {
      enabled = false;
      body = body.slice(2).trim();
    }
    if (!body) continue;

    const colonIdx = body.indexOf(':');
    const key = (colonIdx === -1 ? body : body.slice(0, colonIdx)).trim();
    const value = colonIdx === -1 ? '' : body.slice(colonIdx + 1).trim();
    if (!key && !value) continue;

    const existingList = buckets.get(key);
    const matched = existingList && existingList.length > 0 ? existingList.shift() : undefined;

    result.push({
      id: matched?.id ?? makeId(),
      key,
      value,
      description: matched?.description ?? '',
      enabled,
    });
  }

  return result;
}
