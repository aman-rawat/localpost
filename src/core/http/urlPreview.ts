import { KeyValueItem, ResolvedVariableInfo } from '../../shared/types';
import { applyPathParamsToUrl } from './urlParams';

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
const SECRET_SENTINEL = '__LP_SECRET_MASK__';

export interface UrlPreviewResult {
  displayUrl: string;
  actualUrl: string;
  hasSecret: boolean;
}

export function computeUrlPreview(
  value: string,
  pathParams: KeyValueItem[],
  variableLookup: Record<string, ResolvedVariableInfo>,
): UrlPreviewResult | null {
  if (!value.trim()) return null;
  const enabledPathParams = pathParams.filter((p) => p.enabled && p.value.length > 0);
  const hasPathParams = enabledPathParams.length > 0;
  const hasVars =
    TOKEN_REGEX.test(value) || enabledPathParams.some((p) => new RegExp(TOKEN_REGEX.source).test(p.value));
  TOKEN_REGEX.lastIndex = 0;
  const hasQuery = value.includes('?');
  if (!hasVars && !hasPathParams && !hasQuery) return null;

  let hasSecret = false;
  const resolveStr = (input: string, maskSecrets: boolean): string =>
    input.replace(new RegExp(TOKEN_REGEX.source, 'g'), (full, rawName: string) => {
      const name = rawName.trim();
      if (DYNAMIC_NAMES.has(name)) return `<${name}>`;
      const info = variableLookup[name];
      if (!info) return full;
      if (info.secret) {
        hasSecret = true;
        return maskSecrets ? SECRET_SENTINEL : info.value;
      }
      return info.value;
    });

  const resolvedPathParamsDisplay = pathParams.map((p) =>
    p.enabled ? { ...p, value: resolveStr(p.value, true) } : p,
  );
  const resolvedPathParamsActual = pathParams.map((p) =>
    p.enabled ? { ...p, value: resolveStr(p.value, false) } : p,
  );

  const rawDisplayUrl = applyPathParamsToUrl(
    resolveStr(value, true),
    resolvedPathParamsDisplay,
  );
  const displayUrl = rawDisplayUrl.split(SECRET_SENTINEL).join('••••••');
  const actualUrl = applyPathParamsToUrl(resolveStr(value, false), resolvedPathParamsActual);

  if (displayUrl === value && !hasVars && !hasPathParams) {
    return null;
  }

  return { displayUrl, actualUrl, hasSecret };
}
