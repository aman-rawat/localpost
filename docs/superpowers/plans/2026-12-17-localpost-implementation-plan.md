# LocalPost VS Code Extension Implementation Plan

**Goal:** Build and verify LocalPost, a 100% local-only Postman-like API client VS Code extension with native sidebar TreeViews, multi-tab React webview workbench, environment variables, paste-cURL-in-URL auto-populate, copy-cURL from any request, Postman v2.1 import/export, cookies, scripting, and collection runner.

**Architecture:** Native VS Code Activity Bar TreeViews (Collections, Environments, History) backed by an atomic, serialized local JSON repository (`.localpost/` + `SecretStorage` for secret env vars) paired with Vite-bundled React editor-area Webview panels communicating over a typed `postMessage` protocol. Node's native `http`/`https`/`zlib` drives request execution and Node's `vm` runs user scripts with a timeout guard.

**Tech Stack:** TypeScript, Node 22 built-ins (`http`, `https`, `zlib`, `vm`, `crypto`, `fs/promises`), `esbuild` (extension host bundle), React 18 + Vite (webview bundle), Vitest (unit/integration tests), `@vscode/test-electron` (real VS Code E2E tests), `@vscode/vsce` (VSIX packaging).

**Spec:** `docs/superpowers/specs/2026-12-17-localpost-vscode-extension-design.md`

## Global Constraints

- Zero server sync, zero telemetry, zero remote network calls except user-triggered HTTP requests.
- Webviews use strict CSP (`default-src 'none'`, nonce script, no remote fonts/CDNs) and sandboxed `<iframe sandbox="">` for HTML preview.
- Secret environment variables (`secret: true`) are stored via `SecretStore` (VS Code `context.secrets`) and never written in plaintext to `.localpost/` JSON files.
- `.localpost/.gitignore` automatically ignores `history.json`, `cookies.json`, `*.tmp.*`, `*.corrupt.*`.
- HTTP client allows only `http:` and `https:` schemes, strips `#fragment`, and strips `Authorization`/`Proxy-Authorization`/manual `Cookie` headers on cross-origin redirects (`URL.origin` mismatch).
- Imported file upload paths (from cURL or Postman) are flagged `unverifiedFile: true` and blocked until re-selected by the user.
- Every core module is developed with TDD (failing test first, minimal implementation, full suite pass).

## Review Focus

1. **Concurrent writes to `.localpost/` JSON files:** Parallel saves from multiple panels or scripts must serialize via per-file async queue without losing updates or leaving corrupt temp files. (Pinned in Task 2)
2. **Paste Chrome DevTools multiline cURL into URL input:** Multiline `curl 'https://...' -H '...' --data-raw $'...' -b 'sid=1' --compressed` must parse cleanly into method, URL, query params, headers, cookies, auth, body, and settings without mangling escaped quotes or URL query strings. (Pinned in Task 6 & Task 9)
3. **Cross-origin redirect credential stripping & cookie hop handling:** Redirecting `http://127.0.0.1:A` to `http://127.0.0.1:B` (different port = different origin) must strip `Authorization` and manual `Cookie` headers while attaching only cookies matching the new target. (Pinned in Task 4)
4. **Secret variable isolation at rest and on export:** Saving an environment with `secret: true` must write `""` to disk, persist the real value in `SecretStore`, resolve `{{secret}}` at send time, and omit secret values on export by default. (Pinned in Task 2, Task 3, Task 6)
5. **Unverified imported file paths:** Importing `curl -F "file=@/etc/passwd"` must mark the form field `unverifiedFile: true` and cause `httpClient` to refuse reading `/etc/passwd` until cleared by explicit user selection. (Pinned in Task 4 & Task 6)

---

### Task 1: Project Scaffold, Manifest, Types, and Build Pipeline

**Files:**
- Create: `package.json`, `tsconfig.json`, `esbuild.mjs`, `vitest.config.ts`, `.gitignore`, `.vscodeignore`
- Create: `webview/package.json` (or unified root `package.json`), `webview/tsconfig.json`, `webview/vite.config.ts`, `webview/index.html`
- Create: `media/localpost-icon.svg`
- Create: `src/shared/types.ts` (all domain interfaces, default factories, and typed `HostToWebviewMessage` / `WebviewToHostMessage` unions)

**Verification:** `npm install` succeeds, `npm run build` compiles extension and webview cleanly, `npm test` runs Vitest.

### Task 2: Atomic JSON Store, WriteQueue, SecretStore, and LocalRepository (TDD)

**Files:**
- Create: `src/core/storage/jsonStore.ts`, `src/core/storage/localRepository.ts`
- Test: `tests/unit/storage.test.ts`

**Interfaces:**
- `SecretStore`: `{ get(key: string): Promise<string | undefined>; set(key: string, value: string): Promise<void>; delete(key: string): Promise<void> }` + `MemorySecretStore`
- `LocalRepository`: CRUD for collections, nested folders, requests, environments, globals, active environment, history (capped FIFO), cookies, change event emitters, schema migration hook, automatic `.gitignore` creation, atomic writes with `WriteQueue`, corrupt-file backup recovery.

### Task 3: Variable Resolver & URL/Query/Path Param Sync (TDD)

**Files:**
- Create: `src/core/variables/resolver.ts`, `src/core/http/urlParams.ts`
- Test: `tests/unit/variables.test.ts`, `tests/unit/urlParams.test.ts`

**Interfaces:**
- `resolveVariables(template: string, scopes: VariableScopes): { value: string; unresolved: string[] }`
- `resolveRequestVariables(request: ApiRequest, scopes: VariableScopes): { request: ApiRequest; unresolved: string[] }`
- `syncUrlToParams(url: string, existingParams: KeyValueItem[]): { params: KeyValueItem[]; pathParams: KeyValueItem[] }`
- `syncParamsToUrl(url: string, params: KeyValueItem[]): string`

### Task 4: Cookie Jar & HTTP Client Engine (TDD)

**Files:**
- Create: `src/core/http/cookieJar.ts`, `src/core/http/httpClient.ts`
- Test: `tests/unit/cookieJar.test.ts`, `tests/unit/httpClient.test.ts`

**Interfaces:**
- `CookieJar`: `parseSetCookie(header, requestUrl)`, `getCookieHeader(requestUrl)`, `mergeSetCookies(headers, requestUrl)`
- `executeHttpRequest(options: ExecuteRequestOptions): Promise<HttpResponseData>` tested against real local `http.Server` and self-signed `https.Server` covering all methods, auth modes, body types, multipart file upload, `unverifiedFile` rejection, scheme validation, redirects (301/302/303/307/308, cross-origin credential strip, loop detection), cookies, gzip/deflate/br decompression, timeout, abort, SSL verify toggle, timings, and size caps.

### Task 5: Pre-Request & Test Script Runner (TDD)

**Files:**
- Create: `src/core/scripts/scriptRunner.ts`
- Test: `tests/unit/scriptRunner.test.ts`

**Interfaces:**
- `runScript(options: ScriptRunOptions): ScriptRunResult` with null-prototype `vm` context, `pm.environment`, `pm.globals`, `pm.variables`, `pm.request`, `pm.response`, `pm.test`, `pm.expect` (with `.not`), `console` capture, mutation caps, transactional commit, and timeout enforcement.

### Task 6: cURL Parser, Code Snippet Generator, Postman v2.1 Codec, and Collection Runner (TDD)

**Files:**
- Create: `src/core/importExport/curlParser.ts`, `src/core/importExport/codeGenerator.ts`, `src/core/importExport/postmanCodec.ts`, `src/core/runner/collectionRunner.ts`
- Test: `tests/unit/curlParser.test.ts`, `tests/unit/codeGenerator.test.ts`, `tests/unit/postmanCodec.test.ts`, `tests/unit/collectionRunner.test.ts`

**Interfaces:**
- `isCurlCommand(text: string): boolean`
- `parseCurlCommand(input: string): ApiRequest` (handles Chrome DevTools bash/POSIX cURL, `$'...'`, multiline `\`, `-H`, `-b`/`--cookie`, `-d`/`--data-raw`/`--data-binary`/`--data-urlencode`, `-F`, `-u`, `-X`, `-G`, `-k`, `-L`, `--compressed`, marks imported file paths `unverifiedFile: true`)
- `generateCodeSnippet(request: ApiRequest, lang: 'curl' | 'fetch' | 'axios' | 'python', options?: CodeGenOptions): string`
- `importPostmanCollection(json: unknown): Collection`, `exportPostmanCollection(collection: Collection): Record<string, unknown>`
- `importPostmanEnvironment(json: unknown): Environment`, `exportPostmanEnvironment(env: Environment, includeSecrets?: boolean): Record<string, unknown>`
- `runCollection(options: CollectionRunOptions): Promise<CollectionRunSummary>`

### Task 7: VS Code Extension Host Layer (TreeViews, Commands, Webview Host, Activation)

**Files:**
- Create: `src/vscode/storagePath.ts`, `src/vscode/collectionsTree.ts`, `src/vscode/environmentsTree.ts`, `src/vscode/historyTree.ts`, `src/vscode/webviewHost.ts`, `src/vscode/commands.ts`, `src/extension.ts`

**Responsibilities:**
- Native Activity Bar TreeViews for Collections (with nested folders, method icons, Copy as cURL, Run Collection, Export, Rename, Duplicate, Delete), Environments (active toggle, Edit, Duplicate, Delete, Export), and History (Open, Save to Collection, Copy as cURL, Clear).
- Strict-CSP Webview panel manager supporting multiple concurrent Request Workbench tabs, Environment Editor, Cookie Manager, and Collection Runner.
- Full typed RPC handlers including Send/Cancel, Save/Save As, Paste cURL parse, Copy cURL to clipboard, File Picker for form-data/binary, Save Response to File, and live sync across panels on repository changes.

### Task 8: React Webview UI (Workbench, Environment Editor, Cookie Manager, Collection Runner)

**Files:**
- Create: `webview/src/main.tsx`, `webview/src/vscodeApi.ts`, `webview/src/styles/theme.css`
- Create: `webview/src/components/KeyValueTable.tsx`, `webview/src/components/VariableUrlInput.tsx`, `webview/src/components/CodeEditor.tsx`, `webview/src/components/ResponseViewer.tsx`, `webview/src/components/CodeSnippetModal.tsx`, `webview/src/components/SaveRequestModal.tsx`
- Create: `webview/src/views/RequestWorkbench.tsx`, `webview/src/views/EnvironmentEditor.tsx`, `webview/src/views/CookieManager.tsx`, `webview/src/views/CollectionRunnerView.tsx`

**Key UX details:**
- Pasting a `curl ...` string directly into the URL input intercepts `onPaste`, asks the extension host to parse (or parses cleanly via shared `curlParser`), auto-populates method, URL, params, headers, auth, body, and settings, and displays an inline confirmation banner with Undo.
- One-click "Copy cURL" button directly in the Request Workbench bar + full Code Snippet modal (`cURL`, `fetch`, `axios`, `Python requests`) with toggle between Resolved values and `{{Variables}}`.
- Active Environment dropdown + Quick Variables Inspector popover right in the Request Workbench header, plus one-click "Edit Environments".
- Resizable request/response split pane with vertical/horizontal toggle, JSON Beautify, inline response search, sandboxed HTML preview, image preview, and Test Results + Console tabs.

### Task 9: Real VS Code E2E Tests, VSIX Packaging, and Cursor CLI Final Review

**Files:**
- Create: `tests/e2e/runTests.ts`, `tests/e2e/suite/index.ts`, `tests/e2e/suite/extension.test.ts`
- Run full unit suite (`npm test`), full build (`npm run build`), real VS Code E2E tests (`npm run test:e2e`), and VSIX packaging (`npm run package`).
- Invoke Cursor CLI (`agent -p --mode ask`) to perform a thorough code review of the entire repository, address all valid issues with TDD, and re-run all verification commands before finishing.
