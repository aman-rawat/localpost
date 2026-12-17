import * as crypto from 'crypto';
import {
  ApiRequest,
  AuthConfig,
  Collection,
  CollectionItem,
  Environment,
  HTTP_METHODS,
  HttpMethod,
  RawBodyLanguage,
  VariableItem,
  createDefaultRequest,
} from '../../shared/types';
import { extractPathParams, syncUrlToParams } from '../http/urlParams';

const POSTMAN_SCHEMA_V21 =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

type AnyRecord = Record<string, unknown>;

export function exportPostmanCollection(collection: Collection): AnyRecord {
  const result: AnyRecord = {
    info: {
      _postman_id: collection.id,
      name: collection.name,
      description: collection.description || '',
      schema: POSTMAN_SCHEMA_V21,
    },
    item: collection.items.map(exportItem),
  };

  const auth = exportAuth(collection.auth);
  if (auth) result.auth = auth;

  if (collection.variables.length > 0) {
    result.variable = collection.variables.map((v) => ({
      key: v.key,
      value: v.secret ? '' : v.value,
      disabled: !v.enabled,
      type: v.secret ? 'secret' : 'default',
    }));
  }

  return result;
}

export function importPostmanCollection(raw: unknown): Collection {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid Postman collection JSON');
  }
  const obj = raw as AnyRecord;
  const info = (obj.info as AnyRecord | undefined) ?? {};
  const name = typeof info.name === 'string' && info.name.trim()
    ? info.name.trim()
    : 'Imported Collection';

  const now = new Date().toISOString();
  const rawItems = Array.isArray(obj.item) ? obj.item : [];
  const rawVars = Array.isArray(obj.variable) ? obj.variable : [];

  return {
    id: crypto.randomUUID(),
    name,
    description: typeof info.description === 'string' ? info.description : '',
    auth: importAuth(obj.auth) ?? { type: 'none' },
    variables: rawVars
      .filter((v): v is AnyRecord => Boolean(v && typeof v === 'object'))
      .map((v) => ({
        id: crypto.randomUUID(),
        key: String(v.key ?? ''),
        value: String(v.value ?? ''),
        enabled: v.disabled !== true,
        secret: v.type === 'secret',
      }))
      .filter((v) => v.key.length > 0),
    items: rawItems
      .map(importItem)
      .filter((item): item is CollectionItem => item !== undefined),
    createdAt: now,
    updatedAt: now,
  };
}

export function exportPostmanEnvironment(
  env: Environment,
  includeSecrets = false,
): AnyRecord {
  return {
    id: env.id,
    name: env.name,
    values: env.variables.map((v) => ({
      key: v.key,
      value: v.secret && !includeSecrets ? '' : v.value,
      enabled: v.enabled,
      type: v.secret ? 'secret' : 'default',
    })),
    _postman_variable_scope: 'environment',
    _postman_exported_at: new Date().toISOString(),
    _postman_exported_using: 'LocalPost',
  };
}

export function importPostmanEnvironment(raw: unknown): Environment {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid Postman environment JSON');
  }
  const obj = raw as AnyRecord;
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : 'Imported Environment';
  const values = Array.isArray(obj.values) ? obj.values : [];
  const now = new Date().toISOString();

  const variables: VariableItem[] = values
    .filter((v): v is AnyRecord => Boolean(v && typeof v === 'object'))
    .map((v) => ({
      id: crypto.randomUUID(),
      key: String(v.key ?? ''),
      value: String(v.value ?? ''),
      enabled: v.enabled !== false,
      secret: v.type === 'secret',
    }))
    .filter((v) => v.key.length > 0);

  return {
    id: crypto.randomUUID(),
    name,
    variables,
    createdAt: now,
    updatedAt: now,
  };
}

function exportItem(item: CollectionItem): AnyRecord {
  if (item.type === 'folder') {
    const folder: AnyRecord = {
      name: item.name,
      item: item.items.map(exportItem),
    };
    const auth = exportAuth(item.auth);
    if (auth) folder.auth = auth;
    return folder;
  }

  const req = item.request;
  const events: AnyRecord[] = [];
  if (req.preRequestScript.trim()) {
    events.push({
      listen: 'prerequest',
      script: { type: 'text/javascript', exec: req.preRequestScript.split('\n') },
    });
  }
  if (req.testScript.trim()) {
    events.push({
      listen: 'test',
      script: { type: 'text/javascript', exec: req.testScript.split('\n') },
    });
  }

  const requestObj: AnyRecord = {
    method: req.method,
    header: req.headers.map((h) => ({
      key: h.key,
      value: h.value,
      description: h.description || '',
      disabled: !h.enabled,
    })),
    url: {
      raw: req.url,
      query: req.params.map((p) => ({
        key: p.key,
        value: p.value,
        description: p.description || '',
        disabled: !p.enabled,
      })),
      variable: req.pathParams.map((p) => ({
        key: p.key,
        value: p.value,
        description: p.description || '',
      })),
    },
  };

  const auth = exportAuth(req.auth);
  if (auth) requestObj.auth = auth;

  const body = exportBody(req);
  if (body) requestObj.body = body;

  const out: AnyRecord = {
    name: req.name,
    request: requestObj,
  };
  if (events.length > 0) out.event = events;
  return out;
}

function importItem(raw: unknown): CollectionItem | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as AnyRecord;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Untitled';

  // Folder if `item` array is present and no `request`
  if (Array.isArray(obj.item) && !obj.request) {
    return {
      type: 'folder',
      id: crypto.randomUUID(),
      name,
      auth: importAuth(obj.auth) ?? { type: 'inherit' },
      items: obj.item
        .map(importItem)
        .filter((x): x is CollectionItem => x !== undefined),
    };
  }

  if (!obj.request || typeof obj.request !== 'object') {
    return undefined;
  }

  const r = obj.request as AnyRecord;
  const id = crypto.randomUUID();
  const req = createDefaultRequest(id, name);

  const methodRaw = String(r.method ?? 'GET').toUpperCase() as HttpMethod;
  req.method = HTTP_METHODS.includes(methodRaw) ? methodRaw : 'GET';

  // Parse URL
  if (typeof r.url === 'string') {
    req.url = r.url;
    req.params = syncUrlToParams(req.url, []);
    req.pathParams = extractPathParams(req.url, []);
  } else if (r.url && typeof r.url === 'object') {
    const u = r.url as AnyRecord;
    req.url = typeof u.raw === 'string' ? u.raw : buildUrlFromPostmanObj(u);
    if (Array.isArray(u.query)) {
      req.params = u.query
        .filter((q): q is AnyRecord => Boolean(q && typeof q === 'object'))
        .map((q) => ({
          id: crypto.randomUUID(),
          key: String(q.key ?? ''),
          value: String(q.value ?? ''),
          description: typeof q.description === 'string' ? q.description : '',
          enabled: q.disabled !== true,
        }));
    } else {
      req.params = syncUrlToParams(req.url, []);
    }

    const existingPathVars = Array.isArray(u.variable)
      ? u.variable
          .filter((v): v is AnyRecord => Boolean(v && typeof v === 'object'))
          .map((v) => ({
            id: crypto.randomUUID(),
            key: String(v.key ?? ''),
            value: String(v.value ?? ''),
            description: typeof v.description === 'string' ? v.description : '',
            enabled: true,
          }))
      : [];
    req.pathParams = extractPathParams(req.url, existingPathVars);
  }

  // Headers
  if (Array.isArray(r.header)) {
    req.headers = r.header
      .filter((h): h is AnyRecord => Boolean(h && typeof h === 'object'))
      .map((h) => ({
        id: crypto.randomUUID(),
        key: String(h.key ?? ''),
        value: String(h.value ?? ''),
        description: typeof h.description === 'string' ? h.description : '',
        enabled: h.disabled !== true,
      }));
  }

  // Auth
  req.auth = importAuth(r.auth) ?? { type: 'inherit' };

  // Body
  if (r.body && typeof r.body === 'object') {
    importBody(r.body as AnyRecord, req);
  }

  // Events (pre-request & test scripts)
  if (Array.isArray(obj.event)) {
    for (const ev of obj.event) {
      if (!ev || typeof ev !== 'object') continue;
      const e = ev as AnyRecord;
      const script = e.script as AnyRecord | undefined;
      const exec = Array.isArray(script?.exec) ? script.exec.map(String).join('\n') : '';
      if (e.listen === 'prerequest') {
        req.preRequestScript = exec;
      } else if (e.listen === 'test') {
        req.testScript = exec;
      }
    }
  }

  return { type: 'request', id, request: req };
}

function buildUrlFromPostmanObj(u: AnyRecord): string {
  const protocol = typeof u.protocol === 'string' ? `${u.protocol}://` : 'https://';
  const host = Array.isArray(u.host)
    ? u.host.map(String).join('.')
    : typeof u.host === 'string'
      ? u.host
      : '';
  const port = typeof u.port === 'string' && u.port ? `:${u.port}` : '';
  const pathStr = Array.isArray(u.path)
    ? '/' + u.path.map(String).join('/')
    : typeof u.path === 'string'
      ? `/${u.path.replace(/^\//, '')}`
      : '';
  return `${protocol}${host}${port}${pathStr}`;
}

function exportAuth(auth: AuthConfig | undefined): AnyRecord | undefined {
  if (!auth || auth.type === 'inherit') return undefined;
  if (auth.type === 'none') return { type: 'noauth' };
  if (auth.type === 'bearer') {
    return {
      type: 'bearer',
      bearer: [{ key: 'token', value: auth.bearer?.token ?? '', type: 'string' }],
    };
  }
  if (auth.type === 'basic') {
    return {
      type: 'basic',
      basic: [
        { key: 'username', value: auth.basic?.username ?? '', type: 'string' },
        { key: 'password', value: auth.basic?.password ?? '', type: 'string' },
      ],
    };
  }
  if (auth.type === 'apikey') {
    return {
      type: 'apikey',
      apikey: [
        { key: 'key', value: auth.apikey?.key ?? '', type: 'string' },
        { key: 'value', value: auth.apikey?.value ?? '', type: 'string' },
        { key: 'in', value: auth.apikey?.in ?? 'header', type: 'string' },
      ],
    };
  }
  return undefined;
}

function importAuth(raw: unknown): AuthConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as AnyRecord;
  const type = String(obj.type ?? '').toLowerCase();

  const readField = (arr: unknown, key: string): string => {
    if (!Array.isArray(arr)) return '';
    const item = arr.find(
      (x): x is AnyRecord => Boolean(x && typeof x === 'object' && (x as AnyRecord).key === key),
    );
    return item ? String(item.value ?? '') : '';
  };

  if (type === 'noauth') return { type: 'none' };
  if (type === 'bearer') {
    return { type: 'bearer', bearer: { token: readField(obj.bearer, 'token') } };
  }
  if (type === 'basic') {
    return {
      type: 'basic',
      basic: {
        username: readField(obj.basic, 'username'),
        password: readField(obj.basic, 'password'),
      },
    };
  }
  if (type === 'apikey') {
    const inVal = readField(obj.apikey, 'in') === 'query' ? 'query' : 'header';
    return {
      type: 'apikey',
      apikey: {
        key: readField(obj.apikey, 'key'),
        value: readField(obj.apikey, 'value'),
        in: inVal,
      },
    };
  }
  return undefined;
}

function exportBody(req: ApiRequest): AnyRecord | undefined {
  const b = req.body;
  if (b.mode === 'none') return undefined;
  if (b.mode === 'raw') {
    return {
      mode: 'raw',
      raw: b.raw,
      options: { raw: { language: b.rawLanguage } },
    };
  }
  if (b.mode === 'urlencoded') {
    return {
      mode: 'urlencoded',
      urlencoded: b.urlencoded.map((i) => ({
        key: i.key,
        value: i.value,
        description: i.description || '',
        disabled: !i.enabled,
      })),
    };
  }
  if (b.mode === 'formdata') {
    return {
      mode: 'formdata',
      formdata: b.formdata.map((i) =>
        i.fieldType === 'file'
          ? { key: i.key, src: i.filePath || '', type: 'file', disabled: !i.enabled }
          : { key: i.key, value: i.value, type: 'text', disabled: !i.enabled },
      ),
    };
  }
  if (b.mode === 'binary') {
    return {
      mode: 'file',
      file: { src: b.binaryFilePath || '' },
    };
  }
  if (b.mode === 'graphql') {
    return {
      mode: 'graphql',
      graphql: { query: b.graphql.query, variables: b.graphql.variables },
    };
  }
  return undefined;
}

function importBody(b: AnyRecord, req: ApiRequest): void {
  const mode = String(b.mode ?? 'none');
  if (mode === 'raw') {
    req.body.mode = 'raw';
    req.body.raw = typeof b.raw === 'string' ? b.raw : '';
    const lang = (b.options as AnyRecord | undefined)?.raw as AnyRecord | undefined;
    const rawLang = String(lang?.language ?? 'json') as RawBodyLanguage;
    req.body.rawLanguage = ['json', 'text', 'xml', 'html', 'javascript'].includes(rawLang)
      ? rawLang
      : 'text';
  } else if (mode === 'urlencoded' && Array.isArray(b.urlencoded)) {
    req.body.mode = 'urlencoded';
    req.body.urlencoded = b.urlencoded
      .filter((x): x is AnyRecord => Boolean(x && typeof x === 'object'))
      .map((x) => ({
        id: crypto.randomUUID(),
        key: String(x.key ?? ''),
        value: String(x.value ?? ''),
        description: typeof x.description === 'string' ? x.description : '',
        enabled: x.disabled !== true,
      }));
  } else if (mode === 'formdata' && Array.isArray(b.formdata)) {
    req.body.mode = 'formdata';
    req.body.formdata = b.formdata
      .filter((x): x is AnyRecord => Boolean(x && typeof x === 'object'))
      .map((x) => {
        const isFile = x.type === 'file';
        return {
          id: crypto.randomUUID(),
          key: String(x.key ?? ''),
          value: isFile ? '' : String(x.value ?? ''),
          fieldType: isFile ? 'file' : 'text',
          filePath: isFile && typeof x.src === 'string' ? x.src : undefined,
          unverifiedFile: isFile && typeof x.src === 'string' && x.src.length > 0 ? true : undefined,
          enabled: x.disabled !== true,
        };
      });
  } else if (mode === 'file') {
    req.body.mode = 'binary';
    const fileObj = b.file as AnyRecord | undefined;
    if (fileObj && typeof fileObj.src === 'string' && fileObj.src) {
      req.body.binaryFilePath = fileObj.src;
      req.body.binaryUnverifiedFile = true;
    }
  } else if (mode === 'graphql') {
    req.body.mode = 'graphql';
    const gql = (b.graphql as AnyRecord | undefined) ?? {};
    req.body.graphql = {
      query: typeof gql.query === 'string' ? gql.query : '',
      variables: typeof gql.variables === 'string' ? gql.variables : '{}',
    };
  }
}
