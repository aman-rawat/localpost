# LocalPost UX Enhancements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver all UX improvements from the approved design across the Request Workbench, Response Viewer, Collection Runner, Collection/Folder Settings, Environment Editor, and VS Code Sidebar on `feat/enhancements`.

**Architecture:** Keep the extension host at zero runtime dependencies and the webview on React 18 only (Approach A). Put pure parsing/validation/storage logic in `src/core/` with Vitest unit tests, wire VS Code native APIs (`globalState`, `createTreeView` drag-and-drop, `viewsWelcome`, `StatusBarItem`, `showQuickPick`, untitled `TextDocument`) in `src/vscode/`, and upgrade the React webview views via typed `HostToWebviewMessage` / `WebviewToHostMessage` RPC.

**Tech Stack:** TypeScript 5.7, VS Code Extension API (`^1.85.0`), React 18, Vite 6, esbuild, Vitest, `@vscode/test-electron` (Mocha).

**Spec:** `docs/superpowers/specs/2026-12-18-ux-enhancements-design.md`

## Global Constraints

- Zero runtime dependencies in `src/` (only `devDependencies` bundled by esbuild; webview uses React 18 only).
- Zero background network calls, zero telemetry, no external CDNs or web fonts in webviews.
- Strict webview CSP (`default-src 'none'`, nonce-scoped scripts, sandboxed `<iframe sandbox="">`).
- Atomic disk persistence via `WriteQueue` + `writeJsonAtomic` in `LocalRepository`.
- Secret isolation: any `VariableItem` with `secret: true` (Globals, Environments, or Collections) stores `""` on disk and its real value in `SecretStore` (`VS Code SecretStorage`).
- UI preferences (`splitMode`, `splitRatio`, `responseWordWrap`) live in VS Code `globalState`, never in `.localpost/` JSON files.
- Keep all existing `.localpost/` files, Postman v2.1 import/export, and existing unit/e2e tests working without regressions.

## Review Focus

1. **Unquoted `{{var}}` tokens mixed with quoted `{{var}}` strings in JSON bodies** (e.g., `{"url": "https://{{host}}/{{id}}", "count": {{count}}, "tags": [{{firstTag}}, "b"]}`) must validate as valid JSON and beautify without adding quotes around unquoted tokens or altering quoted strings. (Pinned in Task 1.)
2. **Bulk Edit lines containing multiple colons or no colon** (`Authorization: Bearer a:b:c`, `//X-Time: 12:30:00`, `debugFlag`) must split on the first colon only, preserve `//` disabled rows, and retain existing row `id`/`description` on round-trip. (Pinned in Task 1.)
3. **Dragging a folder into itself or a nested child folder, or moving items across two different collections** must reject cycles without mutating disk and execute cross-collection moves atomically without leaving duplicates. (Pinned in Task 2.)
4. **Deleting a collection with `secret: true` collection variables or unchecking `secret`** must keep `""` on disk and purge orphaned keys from `SecretStore`. (Pinned in Task 2.)
5. **Folder with `auth.type === 'none'` inside a Collection with Bearer Auth** must clear `inheritedAuth` to `{ type: 'none' }` in both `findRequest` and `collectRequestsForRun`, while a sibling folder with `auth.type === 'inherit'` still inherits the Collection's Bearer token. (Pinned in Task 2.)

---

## File Structure

**New files:**
- `src/core/http/bulkKeyValue.ts`: serialize/parse `KeyValueItem[]` <-> bulk text (`key: value`, `//` disabled).
- `src/core/http/jsonTemplate.ts`: `{{var}}`-aware JSON validation (with line/column errors) and Beautify.
- `src/vscode/statusBar.ts`: VS Code `StatusBarItem` displaying and switching the active environment.
- `webview/src/components/AuthEditor.tsx`: shared auth configuration form with Show/Hide secret toggles.
- `webview/src/components/JsonTreeView.tsx`: collapsible JSON tree with expand/collapse all, Find match highlighting, copy value/path, and Save as var.
- `webview/src/views/CollectionSettingsView.tsx`: webview panel for editing collection auth/variables and folder auth.
- `tests/unit/bulkKeyValue.test.ts`: unit tests for bulk key-value codec.
- `tests/unit/jsonTemplate.test.ts`: unit tests for template-aware JSON validation & beautify.

**Modified files:**
- `src/shared/types.ts`: `UiPreferences`, `WebviewMode`, new RPC messages, `CollectionRunItemResult` preview fields.
- `src/core/storage/localRepository.ts`: collection secret variables, `updateCollectionSettings`, `updateFolderAuth`, `upsertVariable`, `moveCollectionItem`, folder `none` auth override fix.
- `src/core/runner/collectionRunner.ts`: folder `none` auth override fix, `filterRequestIds`, in-memory response preview fields.
- `src/vscode/webviewHost.ts`: `UiPreferencesStore`, `openCollectionSettingsPanel`, `reconcileMovedRequests`, new message handlers.
- `src/vscode/collectionsTree.ts`: `TreeDragAndDropController<CollectionTreeNode>`.
- `src/vscode/commands.ts`: `editCollectionSettings`, `searchRequests`, `switchEnvironment`.
- `src/extension.ts`: `createTreeView` with drag-and-drop, `EnvironmentStatusBar`, `UiPreferencesStore`.
- `package.json`: `activationEvents`, `viewsWelcome`, new commands and menus.
- `webview/src/main.tsx`: route `'collectionSettings'`.
- `webview/src/components/KeyValueTable.tsx`: trailing blank row + Bulk Edit mode.
- `webview/src/components/CodeEditor.tsx`: Tab/Shift+Tab, Enter auto-indent, bracket/quote pairing, inline template-aware JSON validation/beautify.
- `webview/src/components/VariableUrlInput.tsx`: clickable `{{var}}` quick-edit popover + resolved URL preview with secret-aware copy.
- `webview/src/components/CodeSnippetModal.tsx` & `webview/src/components/SaveRequestModal.tsx`: Escape dismissal.
- `webview/src/components/ResponseViewer.tsx`: Find vs Filter bar, `JsonTreeView`, line numbers, word wrap, Open in Editor, timing popover, live elapsed timer, header/cookie copy.
- `webview/src/views/RequestWorkbench.tsx`: persisted split/wrap prefs, responsive topbar, `AuthEditor`, popover dismissal & search, wiring new props.
- `webview/src/views/CollectionRunnerView.tsx`: progress bar, status/text filters, expandable response drawer, Open Request, Re-run Failed.
- `webview/src/views/EnvironmentEditor.tsx`: `Cmd/Ctrl+S` save + unsaved-change switch guard.
- `webview/src/styles/theme.css`: styles for all new controls and responsive topbar.
- `tests/unit/storage.test.ts`, `tests/unit/collectionRunner.test.ts`, `tests/e2e/suite/extension.test.ts`.

---

### Task 1: Shared types and pure helpers (`bulkKeyValue`, `jsonTemplate`)

**Files:**
- Modify: `src/shared/types.ts`
- Create: `src/core/http/bulkKeyValue.ts`
- Create: `src/core/http/jsonTemplate.ts`
- Create: `tests/unit/bulkKeyValue.test.ts`
- Create: `tests/unit/jsonTemplate.test.ts`

**Interfaces:**
- Produces in `src/shared/types.ts`:
  - `export interface UiPreferences { splitMode: 'vertical' | 'horizontal'; splitRatio: number; responseWordWrap: boolean; }`
  - `export const DEFAULT_UI_PREFERENCES: UiPreferences` (`{ splitMode: 'vertical', splitRatio: 48, responseWordWrap: true }`)
  - `WebviewMode = 'request' | 'environment' | 'cookies' | 'runner' | 'collectionSettings'`
  - Extend `CollectionRunItemResult` with optional `folderId?: string`, `responseBodyPreview?: string`, `responseContentType?: string`, `responseHeaders?: ResponseHeader[]`, `sentHeaders?: ResponseHeader[]`, `consoleLogs?: ScriptConsoleEntry[]`.
  - Extend `HostToWebviewMessage`:
    - `initRequest` adds `uiPreferences: UiPreferences`
    - `syncState` adds `inheritedAuth?: AuthConfig` and optional `context?: RequestPanelContext`
    - `{ type: 'initCollectionSettings'; target: 'collection'; collection: Collection }`
    - `{ type: 'initCollectionSettings'; target: 'folder'; collectionId: string; collectionName: string; folderId: string; folderName: string; auth: AuthConfig; parentAuth: AuthConfig }`
  - Extend `WebviewToHostMessage`:
    - `{ type: 'saveUiPreferences'; preferences: Partial<UiPreferences> }`
    - `{ type: 'upsertVariable'; scope: 'environment' | 'globals' | 'collection'; collectionId?: string; key: string; value: string; secret?: boolean }`
    - `{ type: 'openCollectionSettings'; collectionId: string; folderId?: string }`
    - `{ type: 'saveCollectionSettings'; collectionId: string; name?: string; description: string; auth: AuthConfig; variables: VariableItem[] }`
    - `{ type: 'saveFolderAuth'; collectionId: string; folderId: string; auth: AuthConfig }`
    - `{ type: 'openResponseInEditor'; content: string; language: string }`
    - `{ type: 'openCollectionRequest'; collectionId: string; requestId: string }`
    - Update `startRunner` to `{ type: 'startRunner'; delayMs: number; filterRequestIds?: string[] }`
- Produces in `src/core/http/bulkKeyValue.ts`:
  - `export function serializeKeyValuesToBulk(rows: KeyValueItem[]): string`
  - `export function parseBulkToKeyValues(text: string, existingRows: KeyValueItem[], makeId?: () => string): KeyValueItem[]`
- Produces in `src/core/http/jsonTemplate.ts`:
  - `export interface JsonTemplateValidation { valid: boolean; message: string; line?: number; column?: number; }`
  - `export function validateJsonTemplate(text: string): JsonTemplateValidation`
  - `export function beautifyJsonTemplate(text: string): string | null`

- [ ] **Step 1: Write failing unit tests in `tests/unit/bulkKeyValue.test.ts` and `tests/unit/jsonTemplate.test.ts`**

`tests/unit/bulkKeyValue.test.ts` tests:
- `serializes enabled and disabled rows with // prefix`
- `parses lines with multiple colons, disabled // lines, blank lines, and key-only lines`
- `preserves existing row id and description when round-tripping matching keys`

`tests/unit/jsonTemplate.test.ts` tests:
- `accepts valid JSON with unquoted {{var}} tokens in values and arrays alongside quoted {{var}} strings` (`{"url": "https://{{host}}/{{id}}", "count": {{count}}, "tags": [{{firstTag}}, "b"]}`)
- `reports invalid JSON with line and column for trailing commas and broken syntax`
- `beautifyJsonTemplate formats with 2-space indent while keeping unquoted {{var}} tokens unquoted`
- `beautifyJsonTemplate returns null on invalid JSON`

- [ ] **Step 2: Run unit tests to verify they fail**

Run: `npx vitest run tests/unit/bulkKeyValue.test.ts tests/unit/jsonTemplate.test.ts`
Expected: FAIL because modules do not exist yet.

- [ ] **Step 3: Update `src/shared/types.ts` and implement `bulkKeyValue.ts` and `jsonTemplate.ts`**

In `src/core/http/jsonTemplate.ts`: scan character-by-character tracking string state (`inString`, `escaped`). Outside strings, replace each `\{\{\s*[^{}\s]+\s*\}\}` with a unique same-length-or-tracked sentinel JSON string literal `"__LP_TPL_0__"` (recording original raw token) before `JSON.parse` / `JSON.stringify(..., null, 2)`, then swap each `"__LP_TPL_i__"` back to the exact unquoted `{{...}}` token after formatting. Extract `line` and `column` from V8's `position N` / `line L column C` error message (or compute line/column from offset).

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `npx vitest run tests/unit/bulkKeyValue.test.ts tests/unit/jsonTemplate.test.ts && npm run typecheck`
Expected: All tests PASS and typecheck exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/core/http/bulkKeyValue.ts src/core/http/jsonTemplate.ts tests/unit/bulkKeyValue.test.ts tests/unit/jsonTemplate.test.ts
git commit -m "feat: add shared UX types, bulk key-value codec, and template-aware JSON helper"
```

---

### Task 2: Repository extensions & Collection Runner updates

**Files:**
- Modify: `src/core/storage/localRepository.ts`
- Modify: `src/core/runner/collectionRunner.ts`
- Modify: `tests/unit/storage.test.ts`
- Modify: `tests/unit/collectionRunner.test.ts`

**Interfaces:**
- Consumes: `AuthConfig`, `Collection`, `CollectionRunItemResult`, `VariableItem` from `src/shared/types.ts`.
- Produces on `LocalRepository`:
  - Collection secret variable support in `listCollections()`, `getCollection()`, `saveCollection()`, `deleteCollection()` using `SecretStore` scope `col:${collection.id}` (blanking `secret: true` values to `""` on disk and purging removed/deleted secrets).
  - `updateCollectionSettings(collectionId: string, patch: { name?: string; description?: string; auth: AuthConfig; variables: VariableItem[] }): Promise<Collection | undefined>`
  - `updateFolderAuth(collectionId: string, folderId: string, auth: AuthConfig): Promise<boolean>`
  - `getFolderWithParentAuth(collection: Collection, folderId: string): { folder: FolderItem; parentAuth: AuthConfig } | undefined`
  - `upsertVariable(params: { scope: 'environment' | 'globals' | 'collection'; collectionId?: string; key: string; value: string; secret?: boolean }): Promise<boolean>` (writes to active environment for `'environment'`, falling back to `false` if no active environment; respects `SecretStore`).
  - `moveCollectionItem(source: { collectionId: string; itemId: string }, target: { collectionId: string; targetFolderId?: string; beforeItemId?: string }): Promise<boolean>` (enqueues queues in deterministic sorted collection-ID order when moving across two collections; rejects dropping a folder into itself or a descendant).
  - Fix `findRequest(collection, requestId)` so folder `item.auth.type !== 'inherit'` (including `'none'`) overrides `inheritedAuth`.
- Produces on `src/core/runner/collectionRunner.ts`:
  - Fix `collectRequestsForRun` so folder `node.auth.type !== 'inherit'` (including `'none'`) overrides `inheritedAuth`.
  - Add `filterRequestIds?: string[]` to `CollectionRunOptions` (filters flattened items while preserving order).
  - Populate `folderId`, `responseBodyPreview` (truncated to `200_000` chars), `responseContentType`, `responseHeaders`, `sentHeaders`, `consoleLogs` on each `CollectionRunItemResult`.

- [ ] **Step 1: Add failing unit tests in `tests/unit/storage.test.ts` and `tests/unit/collectionRunner.test.ts`**

In `tests/unit/storage.test.ts`:
- `stores secret collection variables in SecretStore, blanks them on disk, and deletes secrets on removal/collection delete`
- `updates collection settings and folder auth, and folder auth=none overrides parent collection bearer auth`
- `upsertVariable updates or creates variables across active environment, globals, and collection scopes`
- `moveCollectionItem reorders within folder, moves into folder, moves across collections, and rejects folder cycles`

In `tests/unit/collectionRunner.test.ts`:
- `respects folder auth=none override while sibling inherit folder still receives collection auth`
- `captures responseBodyPreview/headers and supports filterRequestIds to re-run failed requests only`

- [ ] **Step 2: Run unit tests to verify they fail**

Run: `npx vitest run tests/unit/storage.test.ts tests/unit/collectionRunner.test.ts`
Expected: FAIL on missing methods and folder `none` override behavior.

- [ ] **Step 3: Implement changes in `src/core/storage/localRepository.ts` and `src/core/runner/collectionRunner.ts`**

Ensure `saveCollection` tracks `prevSecretIds` vs `nextSecretIds` under scope `col:${collection.id}` (same pattern as `saveEnvironment`), `duplicateCollection` re-IDs variables and copies secrets cleanly, and `deleteCollection` cleans up `col:${collection.id}` secrets before unlinking. Ensure `moveCollectionItem` handles moving within the same list where removing the source shifts `beforeItemId` index.

- [ ] **Step 4: Run all unit tests to verify pass**

Run: `npm test`
Expected: All unit tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/storage/localRepository.ts src/core/runner/collectionRunner.ts tests/unit/storage.test.ts tests/unit/collectionRunner.test.ts
git commit -m "feat: add collection settings, secret vars, drag-drop move, folder no-auth fix, and runner previews"
```

---

### Task 3: Extension host panel manager & UI preferences store

**Files:**
- Modify: `src/vscode/webviewHost.ts`
- Modify: `src/extension.ts`

**Interfaces:**
- Consumes: `UiPreferences`, `DEFAULT_UI_PREFERENCES`, new message types from `src/shared/types.ts`; new methods on `LocalRepository` from Task 2.
- Produces on `WebviewPanelManager`:
  - Constructor accepts optional `uiPrefsStore?: UiPreferencesStore` (`{ get(): UiPreferences; update(patch: Partial<UiPreferences>): Promise<UiPreferences> }`), defaulting to an in-memory store when omitted.
  - `openCollectionSettingsPanel(collectionId: string, folderId?: string): Promise<vscode.WebviewPanel>`
  - `reconcileMovedRequests(): Promise<void>` (re-finds every saved open request across all collections, updates map key `collectionId:requestItemId`, updates `entry.context` including `collectionName`, `folderId`, `inheritedAuth`, and pushes updated `syncState`).
  - `getOpenPanelCount()` includes `collectionSettingsPanels.size`.
  - Handles webview messages:
    - `saveUiPreferences` -> merges and persists via `uiPrefsStore.update(...)`.
    - `upsertVariable` -> calls `repository.upsertVariable(...)`, posts info/error toast.
    - `openCollectionSettings` -> calls `openCollectionSettingsPanel(...)`.
    - `openResponseInEditor` -> opens untitled `vscode.workspace.openTextDocument({ content, language })` and `showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside })`.
    - `openCollectionRequest` (from runner) -> looks up collection/request via `repository.findRequest` and calls `openRequestPanel`.
    - `startRunner` passes `filterRequestIds: msg.filterRequestIds` to `runCollection`.
  - `broadcastSyncState()` refreshes `inheritedAuth` and `collectionVariables` on open request panels and refreshes open `collectionSettingsPanels`.

- [ ] **Step 1: Update `src/vscode/webviewHost.ts` and wire `context.globalState` in `src/extension.ts`**

Use `UI_PREFS_KEY = 'localpost.uiPreferences'` in `src/extension.ts` wrapping `context.globalState`. Keep `buildWebviewHtml` CSP unchanged.

- [ ] **Step 2: Run typecheck and build**

Run: `npm run typecheck && npm run build:ext && npm test`
Expected: Clean compile, bundle, and all unit tests PASS.

- [ ] **Step 3: Commit**

```bash
git add src/vscode/webviewHost.ts src/extension.ts
git commit -m "feat: wire host UI preferences, collection settings panel, variable upsert, and open-in-editor"
```

---

### Task 4: `KeyValueTable` auto-append + Bulk Edit, `CodeEditor` ergonomics, and shared `AuthEditor`

**Files:**
- Modify: `webview/src/components/KeyValueTable.tsx`
- Modify: `webview/src/components/CodeEditor.tsx`
- Create: `webview/src/components/AuthEditor.tsx`
- Modify: `webview/src/styles/theme.css`

**Interfaces:**
- Consumes: `serializeKeyValuesToBulk`, `parseBulkToKeyValues` from `src/core/http/bulkKeyValue.ts`; `validateJsonTemplate`, `beautifyJsonTemplate` from `src/core/http/jsonTemplate.ts`; `AuthConfig`, `AuthType` from `src/shared/types.ts`.
- Produces:
  - `KeyValueTable` gains `allowBulkEdit?: boolean` prop; renders virtual trailing blank row when `!readOnlyKeys` (typing into it commits a new enabled row automatically) and a `Bulk Edit` / `Key-Value Edit` toggle when `allowBulkEdit` is true.
  - `FormDataTable` renders a virtual trailing blank row (typing or selecting a file commits a new row).
  - `CodeEditor` handles `Tab` / `Shift+Tab` (single and multi-line), `Enter` auto-indent (plus 3-line split inside `{}` / `[]`), auto-closing pairs (`"`, `{`, `[`, `(`) with skip-over and empty-pair backspace, template-aware JSON validation via `validateJsonTemplate` + `beautifyJsonTemplate`, and an inline error bar displaying `message` + `Ln X, Col Y` when invalid.
  - `AuthEditor` props: `{ auth: AuthConfig; onChange: (auth: AuthConfig) => void; allowInherit?: boolean; inheritedAuth?: AuthConfig; inheritLabel?: string }` with Show/Hide toggles for Basic password (hidden by default), Bearer token, and API Key value.

- [ ] **Step 1: Implement `KeyValueTable.tsx`, `CodeEditor.tsx`, `AuthEditor.tsx`, and supporting CSS in `theme.css`**

Keep `CodeEditor` selection restoration synchronous via `requestAnimationFrame` on controlled `<textarea>` updates. In `KeyValueTable`, sync `bulkText` from `rows` whenever switching into bulk mode, and parse + emit `onChange` on bulk textarea change so URL query params stay live-synced.

- [ ] **Step 2: Run typecheck and webview build**

Run: `npm run typecheck && npm run build:webview`
Expected: Zero TypeScript or Vite errors.

- [ ] **Step 3: Commit**

```bash
git add webview/src/components/KeyValueTable.tsx webview/src/components/CodeEditor.tsx webview/src/components/AuthEditor.tsx webview/src/styles/theme.css
git commit -m "feat: add auto-appending Bulk Edit tables, smarter CodeEditor, and shared AuthEditor"
```

---

### Task 5: `VariableUrlInput` quick-edit & URL preview, `RequestWorkbench` layout/popovers, modals Escape, and `CollectionSettingsView`

**Files:**
- Modify: `webview/src/components/VariableUrlInput.tsx`
- Modify: `webview/src/components/CodeSnippetModal.tsx`
- Modify: `webview/src/components/SaveRequestModal.tsx`
- Modify: `webview/src/views/RequestWorkbench.tsx`
- Create: `webview/src/views/CollectionSettingsView.tsx`
- Modify: `webview/src/main.tsx`
- Modify: `webview/src/styles/theme.css`

**Interfaces:**
- Consumes: `AuthEditor` (Task 4), `KeyValueTable` with `allowBulkEdit` (Task 4), `UiPreferences` / new messages (Task 1 & 3), `resolveTemplate` from `src/core/variables/resolver.ts` and `applyPathParams` from `src/core/http/urlParams.ts`.
- Produces:
  - `VariableUrlInput` props extended with `pathParams: KeyValueItem[]`, `hasActiveEnvironment: boolean`, `activeEnvironmentName?: string`, `collectionId?: string`, `collectionName?: string`, `onUpsertVariable`, `onOpenVariableEditor`, `onCopyResolvedUrl`.
    - Clicking any `{{var}}` pill opens an anchored inline quick-define/quick-edit popover (Value, Scope selector across Active Env / Collection / Globals, Secret toggle, Save/Cancel, plus `Open in Editor` on resolved pills). Dismisses on Escape or click outside.
    - Renders resolved URL preview strip below the URL bar when `{{var}}`, `:pathParam`, or `?query` is present, masking secret variable values as `••••••` on screen while passing the real resolved URL + `hasSecret` flag to `onCopyResolvedUrl` (tooltip warns `Copy resolved URL (includes secret)` when `hasSecret`).
  - `RequestWorkbench`:
    - Initializes `splitMode`, `splitRatio`, and `responseWordWrap` from `initRequest.uiPreferences`; persists updates via `saveUiPreferences` on toggle and divider `mouseup`.
    - Responsive wrapping `.lp-topbar`.
    - `Vars` popover adds search filter + Escape & click-outside dismissal.
    - Uses `AuthEditor` in Auth tab and passes `allowBulkEdit` to Params, Headers, and `urlencoded` `KeyValueTable`s.
    - Updates `context` / `inheritedAuth` when `syncState` arrives.
  - `CodeSnippetModal` & `SaveRequestModal`: dismiss on `Escape` keydown.
  - `CollectionSettingsView`: mounted in `webview/src/main.tsx` for `mode === 'collectionSettings'`; supports editing Collection description, Auth (`allowInherit={false}`), and Collection Variables (with Secret checkbox + Show/Hide + auto-appending trailing blank row) OR Folder Auth (`allowInherit={true}`, showing `parentAuth`); supports `Cmd/Ctrl+S` and dirty indicator.

- [ ] **Step 1: Implement `VariableUrlInput.tsx`, modal Escape handlers, `RequestWorkbench.tsx`, `CollectionSettingsView.tsx`, `main.tsx`, and CSS**

- [ ] **Step 2: Run typecheck and full build**

Run: `npm run typecheck && npm run build`
Expected: Clean build of both extension and webview bundles.

- [ ] **Step 3: Commit**

```bash
git add webview/src/components/VariableUrlInput.tsx webview/src/components/CodeSnippetModal.tsx webview/src/components/SaveRequestModal.tsx webview/src/views/RequestWorkbench.tsx webview/src/views/CollectionSettingsView.tsx webview/src/main.tsx webview/src/styles/theme.css
git commit -m "feat: add clickable variable pills, URL preview, persisted layout, and CollectionSettingsView"
```

---

### Task 6: `ResponseViewer` Find/Filter, `JsonTreeView`, line numbers, word wrap, Open in Editor, timing popover, and live timer

**Files:**
- Create: `webview/src/components/JsonTreeView.tsx`
- Modify: `webview/src/components/ResponseViewer.tsx`
- Modify: `webview/src/views/RequestWorkbench.tsx`
- Modify: `webview/src/styles/theme.css`

**Interfaces:**
- Consumes: `HttpResponseData` from `src/shared/types.ts`, `upsertVariable` & `openResponseInEditor` callbacks from `RequestWorkbench`.
- Produces:
  - `JsonTreeView`: renders parsed JSON with collapsible objects/arrays, key/item count badges, `Expand All` / `Collapse All`, Find match highlighting, and per-node hover actions (`Copy value`, `Copy path`, `Save as var` inline popover using `onUpsertVariable`).
  - `ResponseViewer` props extended with `wordWrap: boolean`, `onToggleWordWrap: () => void`, `onOpenInEditor: (content: string, language: string) => void`, `onCopyText: (text: string, label: string) => void`, `onUpsertVariable`, `hasActiveEnvironment`, `collectionId`.
  - Search bar defaults to `Find` mode (highlights all matches with `<mark class="lp-find-match">` / `.active`, shows `idx / total`, Prev/Next buttons, `Enter` / `Shift+Enter`, auto-scrolls active match into view); toggle button switches to `Filter` mode (grep-style line filtering).
  - `Cmd/Ctrl+F` focuses the response search box when a response is present and no modal is open.
  - `Pretty` and `Raw` modes render line numbers and honor `wordWrap` toggle.
  - `Tree` mode appears for non-large JSON responses.
  - `Open in Editor` button sends mapped language (`json`, `html`, `xml`, `plaintext`) and formatted content.
  - Clicking `Time: X ms` opens an interactive timing breakdown waterfall popover (DNS, TCP, TLS, TTFB, Download, Total) dismissible on Escape or click outside.
  - Loading state renders CSS spinner + live elapsed timer (`0.3s`, `1.2s`, ...) updated every 100ms.
  - Headers (response + sent) and Cookies rows include inline `Copy` buttons.

- [ ] **Step 1: Implement `JsonTreeView.tsx`, upgrade `ResponseViewer.tsx`, wire new props in `RequestWorkbench.tsx`, and add CSS**

- [ ] **Step 2: Run typecheck and build**

Run: `npm run typecheck && npm run build`
Expected: Clean compile and bundle.

- [ ] **Step 3: Commit**

```bash
git add webview/src/components/JsonTreeView.tsx webview/src/components/ResponseViewer.tsx webview/src/views/RequestWorkbench.tsx webview/src/styles/theme.css
git commit -m "feat: add ResponseViewer Find, JSON tree, timing popover, Open in Editor, and live timer"
```

---

### Task 7: `CollectionRunnerView` progress bar, filters, response drawer, Open Request, and Re-run Failed

**Files:**
- Modify: `webview/src/views/CollectionRunnerView.tsx`
- Modify: `webview/src/styles/theme.css`

**Interfaces:**
- Consumes: extended `CollectionRunItemResult` (`responseBodyPreview`, `responseHeaders`, `sentHeaders`, `consoleLogs`), `startRunner` (`filterRequestIds`), and `openCollectionRequest` message (Tasks 1-3).
- Produces:
  - Visual progress bar (`completedRequests / totalRequests`) above KPIs/table.
  - Filter pills (`All`, `Failed`, `Passed`) + text search box filtering by `requestName` or `url`.
  - Clicking a result row expands/collapses an inline detail panel with tabs (`Body`, `Headers`, `Console`, `Tests`) and an `Open Request` button posting `{ type: 'openCollectionRequest', collectionId, requestId }`.
  - `Re-run Failed` button in top bar when `!running && summary && summary.failedRequests > 0`, posting `startRunner` with `filterRequestIds` of the failed items.

- [ ] **Step 1: Upgrade `CollectionRunnerView.tsx` and add runner progress/drawer styles in `theme.css`**

Store `collectionId` from `initRunner` so `openCollectionRequest` always has the collection ID.

- [ ] **Step 2: Run typecheck and build**

Run: `npm run typecheck && npm run build`
Expected: Clean compile and bundle.

- [ ] **Step 3: Commit**

```bash
git add webview/src/views/CollectionRunnerView.tsx webview/src/styles/theme.css
git commit -m "feat: add Collection Runner progress bar, filters, response drawer, and re-run failed"
```

---

### Task 8: `EnvironmentEditor` unsaved-change protection & `Cmd/Ctrl+S`

**Files:**
- Modify: `webview/src/views/EnvironmentEditor.tsx`

**Interfaces:**
- Consumes: existing `saveEnvironment`, `saveGlobals`, `createEnvironment` messages.
- Produces:
  - `Cmd/Ctrl+S` keyboard shortcut triggers `handleSave()`.
  - Selecting a different environment or Globals in the sidebar (or creating a new environment) while `isDirty` is true sets `pendingSwitch` and displays an inline warning banner with `Save & Switch`, `Discard & Switch`, and `Cancel` buttons instead of silently overwriting `draftVars`.
  - Also renders a trailing auto-appending blank variable row for consistency.

- [ ] **Step 1: Update `webview/src/views/EnvironmentEditor.tsx`**

- [ ] **Step 2: Run typecheck and build**

Run: `npm run typecheck && npm run build`
Expected: Clean compile and bundle.

- [ ] **Step 3: Commit**

```bash
git add webview/src/views/EnvironmentEditor.tsx
git commit -m "feat: add unsaved-change guard and Cmd/Ctrl+S to EnvironmentEditor"
```

---

### Task 9: VS Code native UX (`viewsWelcome`, Collections drag-and-drop, Status Bar switcher, Quick Pick search, and settings command)

**Files:**
- Modify: `package.json`
- Modify: `src/vscode/collectionsTree.ts`
- Create: `src/vscode/statusBar.ts`
- Modify: `src/vscode/commands.ts`
- Modify: `src/extension.ts`

**Interfaces:**
- Consumes: `LocalRepository.moveCollectionItem`, `WebviewPanelManager.openCollectionSettingsPanel`, `WebviewPanelManager.reconcileMovedRequests`.
- Produces:
  - `package.json`:
    - `activationEvents`: `["workspaceContains:.localpost/**"]`
    - `contributes.viewsWelcome` for `localpost.collections` and `localpost.history`
    - Commands: `localpost.editCollectionSettings` ("Configure Auth & Variables", `$(settings-gear)`), `localpost.searchRequests` ("Search Requests", `$(search)`), `localpost.switchEnvironment` ("Switch Active Environment", `$(symbol-variable)`)
    - Menus: `localpost.searchRequests` in `localpost.collections` `view/title` (`navigation@0`); `localpost.editCollectionSettings` in `view/item/context` for `collection || folder` (`2_run@3` or `3_edit@0`).
  - `CollectionsTreeProvider` implements `vscode.TreeDragAndDropController<CollectionTreeNode>`:
    - `dragMimeTypes = ['application/vnd.code.tree.localpost.collections']`
    - `dropMimeTypes = ['application/vnd.code.tree.localpost.collections']`
    - `handleDrag`: serializes dragged `request` and `folder` nodes (`{ collectionId, itemId }[]`).
    - `handleDrop`: calls `repository.moveCollectionItem(...)` for each dragged item based on target node kind (`collection` root, `folder` child, or `beforeItemId` when dropped on a `request`), then invokes `onItemsMoved()` callback so `WebviewPanelManager.reconcileMovedRequests()` updates open tabs.
  - `EnvironmentStatusBar` (`src/vscode/statusBar.ts`): `StatusBarItem` (`StatusBarAlignment.Left`, priority `100`), command `'localpost.switchEnvironment'`, `refresh()`, `setRepository()`, `dispose()`.
  - `commands.ts`: registers `localpost.editCollectionSettings`, `localpost.switchEnvironment` (Quick Pick of `No Environment`, all environments with active checkmark, and `Manage Environments...`), and `localpost.searchRequests` (Quick Pick across all saved requests in collections + recent history entries).
  - `extension.ts`: switches `localpost.collections` to `vscode.window.createTreeView('localpost.collections', { treeDataProvider: collectionsTree, dragAndDropController: collectionsTree, showCollapseAll: true })`, wires `EnvironmentStatusBar` and refreshes it on repo `'environments'` / `'all'` changes and `rebindRepository()`.

- [ ] **Step 1: Implement `package.json`, `src/vscode/collectionsTree.ts`, `src/vscode/statusBar.ts`, `src/vscode/commands.ts`, and `src/extension.ts`**

- [ ] **Step 2: Run typecheck, build, and unit tests**

Run: `npm run typecheck && npm run build && npm test`
Expected: Clean compile, bundle, and all unit tests PASS.

- [ ] **Step 3: Commit**

```bash
git add package.json src/vscode/collectionsTree.ts src/vscode/statusBar.ts src/vscode/commands.ts src/extension.ts
git commit -m "feat: add welcome views, Collections drag-and-drop, status bar env switcher, and Quick Pick search"
```

---

### Task 10: E2E tests and full verification

**Files:**
- Modify: `tests/e2e/suite/extension.test.ts`

- [ ] **Step 1: Add E2E assertions in `tests/e2e/suite/extension.test.ts`**

Verify:
- New commands (`localpost.editCollectionSettings`, `localpost.searchRequests`, `localpost.switchEnvironment`) are registered.
- Opening the collection settings panel via `localpost.editCollectionSettings` opens a webview panel cleanly, and saving collection settings with a `secret: true` collection variable blanks it on disk while keeping it readable through `getCollection()`.
- `moveCollectionItem` moves a request into a folder and persists cleanly on disk.

- [ ] **Step 2: Run full verification suite**

Run:
```bash
npm run typecheck && npm run build && npm test && npm run test:e2e
```
Expected: All typechecks, builds, Vitest unit tests, and `@vscode/test-electron` E2E tests PASS with zero errors.

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/suite/extension.test.ts
git commit -m "test: cover new UX commands, collection settings panel, and drag-drop move in E2E suite"
```
