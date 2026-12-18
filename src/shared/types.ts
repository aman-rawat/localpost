export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS';

export const HTTP_METHODS: readonly HttpMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
] as const;

export interface KeyValueItem {
  id: string;
  key: string;
  value: string;
  description?: string;
  enabled: boolean;
}

export interface FormDataItem extends KeyValueItem {
  fieldType: 'text' | 'file';
  filePath?: string;
  /** Set true on imported file paths until the user explicitly picks/confirms the local file */
  unverifiedFile?: boolean;
}

export type AuthType = 'none' | 'inherit' | 'bearer' | 'basic' | 'apikey';

export interface AuthConfig {
  type: AuthType;
  bearer?: {
    token: string;
  };
  basic?: {
    username: string;
    password: string;
  };
  apikey?: {
    key: string;
    value: string;
    in: 'header' | 'query';
  };
}

export type BodyMode =
  | 'none'
  | 'raw'
  | 'urlencoded'
  | 'formdata'
  | 'binary'
  | 'graphql';

export type RawBodyLanguage = 'json' | 'text' | 'xml' | 'html' | 'javascript';

export interface RequestBody {
  mode: BodyMode;
  raw: string;
  rawLanguage: RawBodyLanguage;
  urlencoded: KeyValueItem[];
  formdata: FormDataItem[];
  binaryFilePath?: string;
  binaryUnverifiedFile?: boolean;
  graphql: {
    query: string;
    variables: string;
  };
}

export interface RequestSettings {
  timeoutMs: number;
  followRedirects: boolean;
  maxRedirects: number;
  verifySsl: boolean;
}

export interface ApiRequest {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  params: KeyValueItem[];
  pathParams: KeyValueItem[];
  headers: KeyValueItem[];
  auth: AuthConfig;
  body: RequestBody;
  preRequestScript: string;
  testScript: string;
  settings: RequestSettings;
}

export interface VariableItem {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  secret?: boolean;
  description?: string;
}

export interface FolderItem {
  type: 'folder';
  id: string;
  name: string;
  auth: AuthConfig;
  items: CollectionItem[];
}

export interface RequestItem {
  type: 'request';
  id: string;
  request: ApiRequest;
}

export type CollectionItem = FolderItem | RequestItem;

export interface Collection {
  id: string;
  name: string;
  description?: string;
  auth: AuthConfig;
  variables: VariableItem[];
  items: CollectionItem[];
  createdAt: string;
  updatedAt: string;
}

export interface Environment {
  id: string;
  name: string;
  variables: VariableItem[];
  createdAt: string;
  updatedAt: string;
}

export interface CookieRecord {
  id: string;
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  hostOnly?: boolean;
}

export interface HistoryEntry {
  id: string;
  timestamp: string;
  method: HttpMethod;
  url: string;
  resolvedUrl: string;
  statusCode?: number;
  statusText?: string;
  durationMs: number;
  responseSizeBytes: number;
  error?: string;
  request: ApiRequest;
  collectionId?: string;
  requestId?: string;
}

export interface StorageMeta {
  schemaVersion: number;
  activeEnvironmentId: string | null;
}

export interface HttpTiming {
  dnsMs: number;
  tcpMs: number;
  tlsMs: number;
  firstByteMs: number;
  downloadMs: number;
  totalMs: number;
}

export interface ResponseHeader {
  key: string;
  value: string;
}

export interface ParsedResponseCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export interface ScriptTestResult {
  name: string;
  passed: boolean;
  error?: string;
}

export interface ScriptConsoleEntry {
  level: 'log' | 'warn' | 'error';
  message: string;
}

export interface HttpResponseData {
  statusCode: number;
  statusText: string;
  headers: ResponseHeader[];
  cookies: ParsedResponseCookie[];
  bodyText: string;
  bodyBase64?: string;
  contentType: string;
  isBinary: boolean;
  isLargeBody: boolean;
  sizeBytes: number;
  headerSizeBytes: number;
  timing: HttpTiming;
  finalUrl: string;
  redirectCount: number;
  unresolvedVariables: string[];
  testResults: ScriptTestResult[];
  consoleLogs: ScriptConsoleEntry[];
  scriptError?: string;
  sentHeaders: ResponseHeader[];
}

export interface ResolvedVariableInfo {
  key: string;
  value: string;
  source: 'environment' | 'collection' | 'global' | 'dynamic';
  secret?: boolean;
}

export interface CollectionTargetOption {
  collectionId: string;
  collectionName: string;
  folderPath: string[];
  folderId?: string;
  label: string;
}

export interface CollectionRunItemResult {
  requestId: string;
  requestName: string;
  folderId?: string;
  folderPath: string[];
  method: HttpMethod;
  url: string;
  statusCode?: number;
  statusText?: string;
  durationMs: number;
  sizeBytes: number;
  passedTests: number;
  failedTests: number;
  testResults: ScriptTestResult[];
  error?: string;
  responseBodyPreview?: string;
  responseContentType?: string;
  responseHeaders?: ResponseHeader[];
  sentHeaders?: ResponseHeader[];
  consoleLogs?: ScriptConsoleEntry[];
}

export interface CollectionRunSummary {
  runId: string;
  collectionId: string;
  collectionName: string;
  folderName?: string;
  startedAt: string;
  finishedAt?: string;
  totalRequests: number;
  completedRequests: number;
  failedRequests: number;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  aborted: boolean;
  results: CollectionRunItemResult[];
}

export type CodeSnippetLanguage = 'curl' | 'fetch' | 'axios' | 'python';

export type WebviewMode =
  | 'request'
  | 'environment'
  | 'cookies'
  | 'runner'
  | 'collectionSettings';

export interface UiPreferences {
  splitMode: 'vertical' | 'horizontal';
  splitRatio: number;
  responseWordWrap: boolean;
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  splitMode: 'vertical',
  splitRatio: 48,
  responseWordWrap: true,
};

export interface RequestPanelContext {
  collectionId?: string;
  folderId?: string;
  requestItemId?: string;
  collectionName?: string;
  inheritedAuth?: AuthConfig;
}

export type HostToWebviewMessage =
  | {
      type: 'initRequest';
      request: ApiRequest;
      context: RequestPanelContext;
      environments: Environment[];
      activeEnvironmentId: string | null;
      globals: VariableItem[];
      collectionVariables: VariableItem[];
      collectionTargets: CollectionTargetOption[];
      isDirty: boolean;
      uiPreferences?: UiPreferences;
    }
  | {
      type: 'requestSending';
    }
  | {
      type: 'requestResponse';
      response: HttpResponseData;
    }
  | {
      type: 'requestError';
      error: string;
      code?: string;
      canDisableSslVerify?: boolean;
      unresolvedVariables?: string[];
      consoleLogs?: ScriptConsoleEntry[];
    }
  | {
      type: 'requestCancelled';
    }
  | {
      type: 'requestSaved';
      request: ApiRequest;
      context: RequestPanelContext;
    }
  | {
      type: 'curlParsed';
      request: ApiRequest;
      notice: string;
    }
  | {
      type: 'curlParseError';
      error: string;
    }
  | {
      type: 'codeSnippetGenerated';
      language: CodeSnippetLanguage;
      code: string;
    }
  | {
      type: 'filePicked';
      target: 'binary' | 'formdata';
      rowId?: string;
      filePath: string;
    }
  | {
      type: 'syncState';
      environments: Environment[];
      activeEnvironmentId: string | null;
      globals: VariableItem[];
      collectionVariables: VariableItem[];
      collectionTargets: CollectionTargetOption[];
      inheritedAuth?: AuthConfig;
      context?: RequestPanelContext;
    }
  | {
      type: 'toast';
      level: 'info' | 'error';
      message: string;
    }
  | {
      type: 'initEnvironments';
      environments: Environment[];
      globals: VariableItem[];
      activeEnvironmentId: string | null;
      selectedId: string | 'globals';
      forceSelect?: boolean;
    }
  | {
      type: 'initCookies';
      cookies: CookieRecord[];
    }
  | {
      type: 'initRunner';
      collectionId: string;
      collectionName: string;
      folderId?: string;
      folderName?: string;
      requestCount: number;
      environments: Environment[];
      activeEnvironmentId: string | null;
    }
  | {
      type: 'runnerProgress';
      summary: CollectionRunSummary;
    }
  | {
      type: 'runnerComplete';
      summary: CollectionRunSummary;
    }
  | {
      type: 'runnerError';
      error: string;
    }
  | {
      type: 'initCollectionSettings';
      target: 'collection';
      collection: Collection;
    }
  | {
      type: 'initCollectionSettings';
      target: 'folder';
      collectionId: string;
      collectionName: string;
      folderId: string;
      folderName: string;
      auth: AuthConfig;
      parentAuth: AuthConfig;
    };

export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'requestChanged'; request: ApiRequest; isDirty: boolean }
  | { type: 'sendRequest'; request: ApiRequest }
  | { type: 'cancelRequest' }
  | {
      type: 'saveRequest';
      request: ApiRequest;
      target?: { collectionId: string; folderId?: string; newCollectionName?: string };
    }
  | { type: 'parseCurl'; curlText: string; currentRequest: ApiRequest }
  | { type: 'copyCurl'; request: ApiRequest; resolveVariables: boolean }
  | {
      type: 'generateCode';
      request: ApiRequest;
      language: CodeSnippetLanguage;
      resolveVariables: boolean;
    }
  | { type: 'setActiveEnvironment'; environmentId: string | null }
  | { type: 'openEnvironmentEditor'; environmentId?: string | 'globals' }
  | { type: 'pickFile'; target: 'binary' | 'formdata'; rowId?: string }
  | { type: 'saveResponseToFile'; content: string; isBase64: boolean; suggestedExt: string }
  | { type: 'copyText'; text: string; label?: string }
  | { type: 'saveEnvironment'; environment: Environment }
  | { type: 'createEnvironment'; name: string }
  | { type: 'deleteEnvironment'; environmentId: string }
  | { type: 'saveGlobals'; variables: VariableItem[] }
  | { type: 'saveCookies'; cookies: CookieRecord[] }
  | { type: 'clearCookies' }
  | { type: 'startRunner'; delayMs: number; filterRequestIds?: string[] }
  | { type: 'stopRunner' }
  | { type: 'saveUiPreferences'; preferences: Partial<UiPreferences> }
  | {
      type: 'upsertVariable';
      scope: 'environment' | 'globals' | 'collection';
      collectionId?: string;
      key: string;
      value: string;
      secret?: boolean;
    }
  | { type: 'openCollectionSettings'; collectionId: string; folderId?: string }
  | {
      type: 'saveCollectionSettings';
      collectionId: string;
      name?: string;
      description: string;
      auth: AuthConfig;
      variables: VariableItem[];
    }
  | { type: 'saveFolderAuth'; collectionId: string; folderId: string; auth: AuthConfig }
  | { type: 'openResponseInEditor'; content: string; language: string }
  | { type: 'openCollectionRequest'; collectionId: string; requestId: string };

export function createEmptyKeyValue(id: string, key = '', value = ''): KeyValueItem {
  return { id, key, value, description: '', enabled: true };
}

export function createDefaultRequest(id: string, name = 'New Request'): ApiRequest {
  return {
    id,
    name,
    method: 'GET',
    url: '',
    params: [],
    pathParams: [],
    headers: [],
    auth: { type: 'none' },
    body: {
      mode: 'none',
      raw: '',
      rawLanguage: 'json',
      urlencoded: [],
      formdata: [],
      graphql: {
        query: '',
        variables: '{}',
      },
    },
    preRequestScript: '',
    testScript: '',
    settings: {
      timeoutMs: 30000,
      followRedirects: true,
      maxRedirects: 10,
      verifySsl: true,
    },
  };
}
