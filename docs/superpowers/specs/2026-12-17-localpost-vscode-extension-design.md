# LocalPost VS Code Extension Design

## Goal and constraints

LocalPost is a Postman-style HTTP API client built as a native VS Code extension. It stores all state locally on disk and makes zero network requests outside the HTTP requests a user explicitly sends.

Non-negotiable rules:
- **Local only.** No cloud accounts, no sync servers, no telemetry, no update pings, no external CDNs or web fonts in webviews.
- **Native VS Code integration.** Collections, environments, and history live in VS Code's sidebar as native TreeViews. Open requests, environment editors, the cookie manager, and the collection runner open as editor-area Webview panels themed with VS Code CSS variables.
- **Readable local files.** Data lives in deterministic JSON files written atomically (temp file + rename). When a workspace is open, workspace storage defaults to `<workspace>/.localpost/` (configurable to VS Code `globalStorageUri`). When no workspace is open, it uses `globalStorageUri`.
- **Must-have everyday workflows:**
  1. **Environment variables:** Named local environments + Globals, active environment selector in both the sidebar and Request Workbench header, quick-inspect variables popover, `{{var}}` substitution across URL, params, headers, auth, and body, secret masking, and `pm.environment.get/set/unset` script support.
  2. **Paste cURL directly into the URL bar to auto-populate fields:** Pasting any `curl ...` command (including multiline Chrome DevTools "Copy as cURL" with `\` continuations, `$'...'` quoting, `-H`, `-b`/`--cookie`, `-d`/`--data-raw`/`--data-urlencode`, `-F`, `-u`, `-X`, `-G`, `-k`, `-L`, `--compressed`) directly into the Request Workbench URL input automatically parses it and populates method, URL, query params, headers, auth, body, and settings in one step.
  3. **Copy cURL from any request:** One-click "Copy cURL" button directly in the Request Workbench toolbar, plus "Copy as cURL" context-menu action on every request in Collections and History TreeViews (and full code snippet drawer for cURL, fetch, axios, Python requests, with toggle between resolved values and raw `{{variables}}`).
- **Tested in real VS Code.** Unit and integration tests run with Vitest against a real local HTTP server. Extension host integration tests run against the machine's installed VS Code via `@vscode/test-electron`.

## Architecture approaches considered

1. **Full single-webview app in sidebar + editor (Thunder Client / Postman clone inside one iframe).**
   Rejected: putting the sidebar inside a webview loses native VS Code keyboard navigation, context menus, drag/filter, and theme fidelity, and wastes memory.
2. **Native VS Code TreeViews in the Activity Bar + React Webview panels in the Editor Area (Selected).**
   Collections, Environments, and History use native `vscode.TreeDataProvider` views in a dedicated Activity Bar container. Each open request opens in its own editor tab (`vscode.WebviewPanel`), matching how VS Code handles files and how Postman handles request tabs. A single Vite-built React bundle renders four focused views (`request`, `environment`, `cookies`, `runner`) driven by typed `postMessage` RPC with the extension host.
3. **Custom Editor over `.http` / `.json` files.**
   Rejected: ties every request to an individual file on disk and makes collection/folder organization and Postman v2.1 compatibility awkward.

## Project layout

```text
api-client/
  package.json                 # Extension manifest, commands, views, settings, scripts
  tsconfig.json                # Extension host TS config
  esbuild.mjs                  # Bundles src/extension.ts -> dist/extension.js
  vitest.config.ts             # Unit & integration test config
  media/
    localpost-icon.svg         # Activity bar monochrome SVG icon
  src/
    extension.ts               # Activation, wiring views, commands, panels
    shared/
      types.ts                 # All domain models and webview message protocol
    core/
      storage/
        jsonStore.ts           # Atomic file read/write utilities
        localRepository.ts     # Collections, folders, requests, environments, history, cookies
      variables/
        resolver.ts            # {{var}} interpolation, scope precedence, built-in dynamic vars
      http/
        urlParams.ts           # URL <-> query params & :path params synchronization
        cookieJar.ts           # RFC-style local cookie matching, storage, Set-Cookie parsing
        httpClient.ts          # Node http/https executor with timing, redirects, SSL, abort, decompression
      scripts/
        scriptRunner.ts        # Node vm sandbox with pm.* API and timeout guard
      importExport/
        curlParser.ts          # Parse cURL commands into ApiRequest
        postmanCodec.ts        # Import/export Postman Collection v2.1 and Environment JSON
        codeGenerator.ts       # Generate cURL, fetch, axios, Python requests snippets
      runner/
        collectionRunner.ts    # Sequential collection/folder runner with abort and progress callbacks
    vscode/
      storagePath.ts           # Workspace vs globalStorage resolution
      collectionsTree.ts       # Collections TreeDataProvider + inline/context commands
      environmentsTree.ts      # Environments TreeDataProvider + active switch
      historyTree.ts           # History TreeDataProvider
      webviewHost.ts           # Strict-CSP HTML generator + typed panel manager (request/env/cookies/runner)
      commands.ts              # Command Palette & TreeView command handlers
  webview/
    index.html
    vite.config.ts             # Builds to dist/webview/
    tsconfig.json
    src/
      main.tsx
      vscodeApi.ts             # Safe acquireVsCodeApi wrapper + typed messaging
      styles/
        theme.css              # VS Code CSS variables styling, method badges, layout
      components/
        KeyValueTable.tsx      # Reusable key/value/description grid with checkboxes & file pickers
        VariableInput.tsx      # Input showing {{var}} pills / resolved preview tooltip
        CodeEditor.tsx         # Clean monospace editor with line numbers, format button, tab support
        ResponseViewer.tsx     # Pretty JSON/XML/HTML, Raw, Preview, Headers, Cookies, Tests, Console
        CodeSnippetModal.tsx   # Code generation drawer (cURL, fetch, axios, Python)
        SaveRequestModal.tsx   # Save/Save As into collection & folder picker
      views/
        RequestWorkbench.tsx   # Main Postman-style request/response split workbench
        EnvironmentEditor.tsx  # Edit globals & named environments (with secret masking)
        CookieManager.tsx      # Inspect, add, edit, delete local cookies by domain
        CollectionRunnerView.tsx # Run collection/folder and inspect per-request results
  tests/
    unit/                      # Vitest tests for every core module
    e2e/                       # @vscode/test-electron tests running inside real VS Code
```

## Storage layout on disk

Root directory (`<workspace>/.localpost` by default when `localpost.storageMode` is `"workspace"` and a workspace folder is open, or `globalStorageUri` when `"global"` or no workspace is open):

```text
.localpost/
  .gitignore                   # Auto-created: ignores history.json, cookies.json, *.tmp.*, *.corrupt.*
  meta.json                    # { schemaVersion: 1, activeEnvironmentId: string | null }
  globals.json                 # Global variables list (secret values stored in SecretStore, empty on disk)
  collections/
    <collection-id>.json       # One JSON file per collection (git-friendly)
  environments/
    <environment-id>.json      # One JSON file per environment (secret values stored in SecretStore)
  history.json                 # Capped array (default 200) of HistoryEntry
  cookies.json                 # Local cookie jar array
```

Notes on persistence and concurrency:
- Every write goes through an in-process per-file async mutex queue (`WriteQueue`) and writes to `<file>.tmp.<pid>.<rand>` before atomic `rename`, preventing both torn writes and read-modify-write races across open panels, scripts, and the collection runner.
- `meta.json` carries `schemaVersion: 1` with a migration hook on load for future upgrades.
- Corrupted JSON files are backed up as `<file>.corrupt.<timestamp>` rather than crashing activation, and an error notification surfaces to the user.
- IDs are UUID v4 (`crypto.randomUUID()`).
- Secret variable values (`secret: true`) are persisted via a `SecretStore` interface backed by VS Code's `context.secrets` (OS keychain) and written as empty strings `""` in `.localpost/` JSON files so committing `.localpost/environments/` never leaks credentials. Exports omit secret values by default unless the user explicitly opts in.
- A single shared `LocalRepository` emits typed change events so all TreeViews and open Webview panels stay synchronized without stale reads.

## Core domain model

### `ApiRequest`
- `id: string`
- `name: string`
- `method: HttpMethod` (`GET | POST | PUT | PATCH | DELETE | HEAD | OPTIONS`)
- `url: string`
- `params: KeyValueItem[]` (query parameters)
- `pathParams: KeyValueItem[]` (`:param` segments detected from URL)
- `headers: KeyValueItem[]`
- `auth: AuthConfig` (`none | inherit | bearer | basic | apikey`)
- `body: RequestBody`
  - `mode`: `none | raw | urlencoded | formdata | binary | graphql`
  - `raw`: string, `rawLanguage`: `json | text | xml | html | javascript`
  - `urlencoded`: `KeyValueItem[]`
  - `formdata`: `FormDataItem[]` (`fieldType: 'text' | 'file'`, `filePath?: string`)
  - `binaryFilePath?: string`
  - `graphql`: `{ query: string; variables: string }`
- `preRequestScript: string`
- `testScript: string`
- `settings: RequestSettings` (`timeoutMs: number`, `followRedirects: boolean`, `maxRedirects: number`, `verifySsl: boolean`)

### `Collection` and `CollectionNode`
- `Collection`: `id`, `name`, `description`, `auth: AuthConfig`, `variables: VariableItem[]`, `items: CollectionItem[]`, `createdAt`, `updatedAt`.
- `CollectionItem`: discriminated union of:
  - `FolderItem`: `{ type: 'folder', id, name, auth: AuthConfig, items: CollectionItem[] }`
  - `RequestItem`: `{ type: 'request', id, request: ApiRequest }`

### `Environment` and variable resolution
- Variable scopes in precedence order (highest to lowest):
  1. Script local variables (`pm.variables.set`)
  2. Active environment variables
  3. Collection variables (when request belongs to a collection)
  4. Global variables
- Built-in dynamic tokens evaluated on each send: `{{$guid}}`, `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`, `{{$randomName}}`.
- Unresolved `{{tokens}}` are left intact in the sent string and reported in a `unresolvedVariables` list so the UI can warn the user.

## HTTP engine design (`src/core/http/httpClient.ts`)

Built directly on Node's `http`, `https`, and `zlib` modules:
- **Scheme validation:** Allows `http:` and `https:` only; rejects `file:`, `ftp:`, `data:`, etc. before creating any request. Strips `#fragment` before transmitting the request target.
- **Auth injection:** Resolves `inherit` by walking parent folder(s) up to collection auth. Applies Bearer (`Authorization: Bearer <token>`), Basic (`Authorization: Basic <base64>`), or API Key (header or query param) without mutating the saved request.
- **Body encoding:**
  - `raw`: sets default `Content-Type` based on `rawLanguage` (`application/json`, `text/plain`, `application/xml`, `text/html`, `application/javascript`) unless user already provided an enabled `Content-Type` header (case-insensitive check).
  - `urlencoded`: encodes enabled pairs with `URLSearchParams`, sets `application/x-www-form-urlencoded`.
  - `formdata`: builds multipart payload with random boundary; reads local files referenced by `filePath` via `fs.promises.readFile`. Imported file paths from cURL or Postman are flagged `unverifiedFile: true` and blocked from being read until the user re-selects or confirms them via the file picker.
  - `binary`: reads `binaryFilePath` (with the same `unverifiedFile` guard) with `application/octet-stream` default.
  - `graphql`: sends JSON `{ query, variables }` with `application/json`.
- **Cookies:** If the user explicitly provides an enabled `Cookie` header, that header is sent verbatim; otherwise matching non-expired cookies from `CookieJar` (RFC 6265 domain, path, and `Secure` rules) are attached. All `Set-Cookie` headers are parsed and saved locally at every hop.
- **Redirects:** Handled manually up to `maxRedirects` (default 10) when `followRedirects: true`. Same-origin is defined strictly by WHATWG `URL.origin` (`protocol + host + port`). On cross-origin redirects, `Authorization`, `Proxy-Authorization`, and manual `Cookie` headers are stripped, and jar cookies are recomputed for the new target origin. Converts `301/302` `POST` and `303` non-`GET`/`HEAD` to `GET` (dropping body, `Content-Length`, and `Content-Type`), preserves method/body on `307/308`, and detects redirect loops or exceeded limits.
- **Compression:** Sends `Accept-Encoding: gzip, deflate, br` by default and transparently decompresses response bodies.
- **SSL & Timeouts & Cancellation:** Passes `rejectUnauthorized: settings.verifySsl` to `https.request`. Enforces `settings.timeoutMs` and accepts an `AbortSignal` so clicking Cancel immediately aborts the socket.
- **Timings:** Captures `dnsMs`, `tcpMs`, `tlsMs`, `firstByteMs`, `downloadMs`, and `totalMs` from socket lifecycle events.
- **Size safety:** Caps total buffered response download at 50 MB (configurable) and marks bodies > 5 MB as large/raw-only so React pretty-printing never freezes the webview, while still allowing "Save Response to File".

## Pre-request and test script runner (`src/core/scripts/scriptRunner.ts`)

Runs inside Node's `vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })` with `timeout: 5000` (configurable) and can be toggled off via `localpost.enableScripts`:
- Exposes only `pm`, `console`, `JSON`, `Math`, `Date`, `URL`, `URLSearchParams`, `encodeURIComponent`, `decodeURIComponent`, `atob`, `btoa` (no `require`, `process`, `fs`, `Buffer`, or Node globals).
- Exposes `pm`:
  - `pm.environment.get/set/unset/has`
  - `pm.globals.get/set/unset/has`
  - `pm.variables.get/set/has`
  - `pm.request` (method, url, headers)
  - `pm.response` (available in test script: `code`, `status`, `headers`, `responseTime`, `responseSize`, `text()`, `json()`)
  - `pm.test(name, fn)` recording `{ name, passed, error? }`
  - `pm.expect(actual)` chainable assertions: `.to.equal`, `.to.eql`, `.to.include`, `.to.have.property`, `.to.have.lengthOf`, `.to.be.above`, `.to.be.below`, `.to.be.true`, `.to.be.false`, `.to.be.null`, `.to.be.undefined`, `.to.be.ok`, `.to.be.an`, `.to.match`, plus `.not` negation.
- Exposes `console.log/warn/error` capturing structured log lines returned to the webview Test Console.
- Mutations (`pm.environment.set/unset`, `pm.globals.set/unset`) are staged in memory (capped at 100 mutations and 64 KB per value) and committed transactionally via `LocalRepository` only after the script finishes without timing out.
- Threat model note: scripts are user-authored local scripts (same trust model as VS Code tasks/tests); `localpost.enableScripts: false` disables execution when opening untrusted third-party collections.

## Webview security and UX

- Strict CSP on every webview:
  `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data: blob:; font-src ${webview.cspSource};`
- Preview tab for HTML responses renders inside a sandboxed `<iframe sandbox="" srcDoc={html} />` (zero scripts, zero same-origin access) so untrusted HTML responses cannot execute inside the webview.
- Typed bidirectional message protocol between Extension Host and Webview (`HostToWebviewMessage` and `WebviewToHostMessage` in `src/shared/types.ts`).
- Keyboard shortcuts in Request Workbench:
  - `Cmd/Ctrl + Enter`: Send request
  - `Cmd/Ctrl + S`: Save request (or open Save As modal if unsaved scratch request)
- Panel state persistence: `retainContextWhenHidden: true` so switching editor tabs preserves unsaved edits and response state.

## Testing and verification plan

1. **Unit & integration tests (Vitest)**:
   - `jsonStore` atomic write + corrupt file recovery
   - `localRepository` full CRUD for collections, nested folders, requests, environments, globals, history cap, cookies
   - `resolver` scope precedence, dynamic variables, unresolved tracking, nested object resolution
   - `urlParams` bidirectional URL <-> query param sync and `:path` extraction
   - `cookieJar` domain/path/secure/expiry matching and `Set-Cookie` parsing
   - `httpClient` against a real local `http.Server` and self-signed `https.Server` (all methods, auth modes, raw/urlencoded/multipart-file/binary/graphql bodies, redirects + cross-origin auth strip + cookies, gzip/br decompression, timeout, abort, SSL verify toggle)
   - `scriptRunner` `pm.test`, `pm.expect` (positive + `.not`), `pm.environment.set`, `pm.response.json()`, console capture, timeout guard
   - `curlParser` and `codeGenerator` across flags, quoting, headers, auth, bodies
   - `postmanCodec` import/export round-trip for v2.1 collections and environments
   - `collectionRunner` sequential execution, variable propagation across requests, abort handling
2. **Real VS Code E2E tests (`@vscode/test-electron`)**:
   - Launch installed VS Code (`/Applications/Visual Studio Code.app/Contents/MacOS/Electron`) with `--extensionDevelopmentPath` pointing at this workspace and a temp test workspace folder.
   - Verify extension activates, registers all commands, creates collections/environments/requests in `.localpost/`, opens Request Workbench / Environment Editor / Cookie Manager / Collection Runner panels, imports cURL, runs a real HTTP request through the extension against a local test server, and records history.
3. **VSIX packaging check**:
   - Run `vsce package` and verify `.vsix` builds cleanly and contains `dist/extension.js`, `dist/webview/`, and `media/localpost-icon.svg`.
4. **Cursor CLI independent reviews**:
   - Review 1: Design review on this spec before writing code.
   - Review 2: Full code & architecture review after implementation and tests pass, addressing every valid finding and re-running all tests.
