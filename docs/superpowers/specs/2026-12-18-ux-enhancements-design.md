# LocalPost UX Enhancements Design

## Intent and why

LocalPost already covers core Postman workflows (cURL paste/copy, environments with OS Keychain secrets, Postman v2.1 import/export, pre-request and test scripts, cookie jar, and collection runner) while staying 100% local inside VS Code. Day-to-day usage exposes friction across three surfaces:

1. **Request workbench and editing.** Adding query params or headers requires clicking `+ Add Row` for every line. The body/script editor lacks basic coding ergonomics and falsely flags `{{variable}}` JSON templates as invalid. Layout splits reset on every new tab, narrow editor panes crowd the top bar, and collection/folder auth and collection variables have no editing UI.
2. **Response inspection and runner debugging.** Response search hides non-matching lines instead of highlighting matches in place, destroying JSON structure. Timing phases are hidden in a native hover tooltip, loading has no elapsed timer, and failed rows in the Collection Runner cannot be inspected or opened.
3. **VS Code native workflows.** Fresh installs show blank sidebar views. Collections cannot be reorganized with drag-and-drop, switching environments requires hunting for the sidebar or a request tab, jumping to a request across collections has no Quick Pick search, and the Environment Editor silently drops unsaved changes when switching items.

The goal of this work is to remove all of these friction points on `feat/enhancements` while keeping LocalPost fast, lightweight, and 100% local.

## Goals, non-goals, and anti-goals

### Goals
- Make everyday request editing, response inspection, and collection management feel native and low-friction.
- Keep bundle size small and tab startup fast without adding heavy third-party editor frameworks.
- Preserve strict local-only privacy, OS Keychain secret isolation, atomic JSON writes, and strict webview CSP.
- Keep `npm run typecheck`, `npm test`, and `npm run test:e2e` passing with new unit and e2e tests covering the new logic.

### Non-goals
- Cloud sync, team sharing servers, or telemetry.
- Full IDE language servers (LSP, TypeScript autocomplete, multi-cursor) inside webview textareas. Heavy response inspection is handed off to VS Code's own editor tab.
- WebSocket, gRPC, or SSE protocol support (out of scope for this branch).

### Anti-goals
- Bloating the webview bundle with hundreds of kilobytes of JS that slows down opening request tabs.
- Storing UI preferences (split orientation, split ratio, word wrap) inside `.localpost/` JSON files where they would create Git noise.
- Breaking existing Postman v2.1 import/export, existing `.localpost/` files on disk, or existing unit/e2e tests.

## Constraints

- **Zero runtime dependencies** on the extension host (`src/`). Webview (`webview/`) continues using React 18 only.
- **Strict CSP** in `WebviewPanelManager.buildWebviewHtml`: no external fonts, CDNs, or inline scripts without nonces.
- **Atomic storage writes** via `WriteQueue` + `writeJsonAtomic` in `LocalRepository`.
- **Secret isolation**: any variable marked `secret: true` (in Globals, Environments, or Collections) is blanked to `""` on disk and stored in `SecretStore` (VS Code `SecretStorage`).

## Approaches considered

1. **Approach A: Lightweight React + native VS Code features (Selected).**
   Upgrade the existing React components (`KeyValueTable`, `CodeEditor`, `VariableUrlInput`, `ResponseViewer`, `CollectionRunnerView`, `EnvironmentEditor`) with pure TypeScript/React utilities, add a dedicated `collectionSettings` webview mode, persist UI prefs in VS Code `globalState`, and lean on VS Code's native APIs (`Open in Editor` via untitled `TextDocument`, `viewsWelcome`, `TreeDragAndDropController`, `StatusBarItem`, and `showQuickPick`).
   *Trade-off:* No multi-cursor or JS IntelliSense inside the webview textarea, in exchange for keeping the `.vsix` around 130 KB, instant tab startup, and automatic VS Code theme fidelity.
2. **Approach B: Embed CodeMirror 6 in webviews (Rejected).**
   Replace `CodeEditor` and response body rendering with CodeMirror 6.
   *Trade-off:* Adds 450-600 KB of bundle weight, slows tab open time, and requires custom theme adapters across VS Code light/dark/high-contrast themes. LocalPost's primary value is being fast and lightweight inside VS Code, and `Open in Editor` already unlocks full VS Code editing for large responses.

## Architecture and detailed design

Work is organized into three vertical slices, all landing on `feat/enhancements`.

---

### Slice 1: Request workbench, tables, code editor, and collection/folder settings

#### 1.1 `KeyValueTable` and `FormDataTable` auto-appending rows + Bulk Edit
Files: `webview/src/components/KeyValueTable.tsx`, `src/core/http/bulkKeyValue.ts` (new pure helper so it is unit-tested with Vitest).

- **Auto-appending trailing blank row.** When `readOnlyKeys` is false, `KeyValueTable` and `FormDataTable` always render a trailing blank row (virtual row not committed to `rows` until the user types a key, value, or description, or picks a file). Typing into the trailing row appends a real `KeyValueItem` / `FormDataItem` with `enabled: true` and immediately creates a fresh trailing blank row. Keep the `+ Add Row` / `+ Add Field` button only as an optional fallback or remove the extra click since the blank row is always present (builder's call, keeping keyboard Tab flow smooth).
- **Bulk Edit mode on `KeyValueTable`.** Add an optional `allowBulkEdit?: boolean` prop (enabled for Query Params, Headers, and `x-www-form-urlencoded` body).
  - Toggle button `Bulk Edit` / `Key-Value Edit` in the table header bar.
  - Format: one entry per line as `key: value`. Disabled rows serialize with a leading `//` (e.g., `//X-Debug: true`). Empty lines are ignored on parse. Lines without `:` treat the whole trimmed text as key with empty value.
  - Round-tripping back to Key-Value Edit preserves `id` and `description` when a parsed `(key, index)` matches an existing row, and updates `params` -> URL sync in `RequestWorkbench` identically to table edits.

#### 1.2 `CodeEditor` ergonomics and template-aware JSON validation
Files: `webview/src/components/CodeEditor.tsx`, `src/core/http/jsonTemplate.ts` (new pure helper with unit tests).

- **Template-aware JSON validation and Beautify.**
  - Before calling `JSON.parse`, `validateJsonTemplate(text)` replaces unquoted `{{varName}}` placeholders with a unique numeric/string sentinel (preserving exact character offsets or tracking line/column accurately) so templates like `{"id": {{userId}}, "active": {{isActive}}}` validate as valid JSON while still catching genuine syntax errors (trailing commas, missing quotes, unclosed braces).
  - Inside quoted strings (`"hello {{name}}"`), `{{...}}` is already valid JSON and left untouched.
  - `beautifyJsonTemplate(text)` formats with 2-space indent and restores every `{{varName}}` placeholder verbatim without adding quotes around originally unquoted tokens.
  - When invalid, display the actual error message and line/column inline in a compact error bar below the code toolbar (not only inside a hover `title`).
- **Keyboard editing ergonomics in `CodeEditor`:**
  - `Tab`: indents selection by 2 spaces (supports multi-line selections); `Shift+Tab`: unindents current line or selected lines by up to 2 spaces.
  - `Enter`: preserves current line's leading whitespace, and adds 2 extra spaces when the character immediately before the cursor is `{` or `[`. If the cursor sits between `{}` or `[]`, splits across three lines with the cursor indented on the middle line.
  - Auto-closing pairs for `"`, `{`, `[`, `(` when the next character is whitespace, empty, or a closing delimiter (`}`, `]`, `)`, `,`). Typing a closing delimiter when the cursor is already right before that same character skips over it instead of duplicating. Pressing `Backspace` inside an empty pair (`""`, `{}`, `[]`, `()`) deletes both characters.

#### 1.3 Clickable variable pills, resolved URL preview, Auth secret toggles, and popover polish
Files: `webview/src/components/VariableUrlInput.tsx`, `webview/src/views/RequestWorkbench.tsx`, `webview/src/components/AuthEditor.tsx` (new shared component), `src/shared/types.ts`, `src/vscode/webviewHost.ts`, `src/core/storage/localRepository.ts`.

- **Clickable `{{var}}` pills in `VariableUrlInput`.**
  - Clicking an unresolved orange pill opens a compact inline quick-define popover anchored to the pill with inputs for `Value`, `Scope` (defaults to Active Environment if one is active, else Globals; dropdown lets user pick Active Environment, Collection if saved in a collection, or Globals), and `Secret` checkbox, plus `Save` / `Cancel`.
  - Clicking a resolved green pill opens the same quick-edit popover showing its current value (masked with Show/Hide if secret) and source scope (`environment`, `collection`, or `global`), with an option to update it in place or click `Open in Editor` (which opens Environment Editor for environment/global vars or Collection Settings for collection vars).
  - New `WebviewToHostMessage`: `{ type: 'upsertVariable'; scope: 'environment' | 'globals' | 'collection'; collectionId?: string; key: string; value: string; secret?: boolean }`. Host writes through `LocalRepository.upsertVariable(...)` (respecting `SecretStore` if `secret: true`) and broadcasts `syncState` to all open panels. *(Design call: supporting `'collection'` in `upsertVariable` keeps quick-edit and `JsonTreeView` "Save as var" consistent across all editable scopes.)*
- **Resolved URL preview.**
  - Below the URL bar (or alongside the variable pills when any `{{var}}`, `:pathParam`, or query param is active), show a single-line monospace preview of the exact resolved URL (`Preview: https://api.example.com/users/42?page=1`) using the same variable and path-param substitution rules as the request pipeline, with secret variable values masked as `••••••` in the display string.
  - Clicking the copy icon copies the real resolved URL (matching `Copy cURL` behavior so pasted URLs actually work). When the URL contains a secret variable, the copy button tooltip explicitly warns `Copy resolved URL (includes secret)` and the confirmation toast notes `(includes secret)`. *(Design call: matches `Copy cURL` while preventing surprise secret copies.)*
- **Popover and modal dismissal.**
  - Pressing `Escape` or clicking outside closes the `Vars` popover, quick-variable popover, timing popover, `CodeSnippetModal`, and `SaveRequestModal`.
  - Add a search input inside the `Vars` popover to filter variables by key or value.
- **Shared `AuthEditor` component with Show/Hide secret toggles.**
  - Extract auth editing UI into `webview/src/components/AuthEditor.tsx` so both `RequestWorkbench` and the new `CollectionSettingsView` share identical controls.
  - Add `Show` / `Hide` toggles on Basic Auth Password, Bearer Token, and API Key Value inputs (masked by default when the value does not look like a pure `{{var}}` token, or toggleable anytime; builder's call on default visibility for Bearer/API Key while Password defaults to hidden).

#### 1.4 Persisted UI preferences and narrow-pane toolbar
Files: `src/shared/types.ts`, `src/vscode/webviewHost.ts`, `src/extension.ts`, `webview/src/views/RequestWorkbench.tsx`, `webview/src/styles/theme.css`.

- **UI preferences in VS Code `globalState`.**
  - Add `UiPreferences` type: `{ splitMode: 'vertical' | 'horizontal'; splitRatio: number; responseWordWrap: boolean }`.
  - Pass `vscode.ExtensionContext.globalState` (or a small typed `UiPreferencesStore` wrapper) into `WebviewPanelManager`.
  - Include `uiPreferences` in `initRequest`. When the user toggles split mode, finishes dragging the divider (on `mouseup`), or toggles response word wrap, webview sends `{ type: 'saveUiPreferences'; preferences: Partial<UiPreferences> }`. Host merges and persists to `globalState.update('localpost.uiPreferences', next)`.
- **Responsive `.lp-topbar`.**
  - Allow `.lp-topbar` to wrap cleanly (`flex-wrap: wrap`) on narrow widths with compact gaps, keep `.lp-topbar-left` shrinkable (`min-width: 140px`) and `.lp-name-input` bounded with ellipsis, and keep `.lp-topbar-right` wrapping gracefully so no buttons clip off-screen when VS Code is split into two columns.

#### 1.5 Collection and Folder Settings UI
Files: `package.json`, `src/shared/types.ts`, `src/core/storage/localRepository.ts`, `src/vscode/commands.ts`, `src/vscode/webviewHost.ts`, `webview/src/main.tsx`, `webview/src/views/CollectionSettingsView.tsx` (new).

- **Storage support.**
  - Update `LocalRepository` so `Collection.variables` supports `secret: true` via `SecretStore` using scope `col:${collection.id}` (reusing `hydrateVariables` and `extractSecrets` in `listCollections`, `getCollection`, `saveCollection`, and cleaning up secrets in `deleteCollection`), matching `Environment` and `Globals`.
  - Add `updateCollectionSettings(collectionId, { name?, description?, auth, variables })` and `updateFolderAuth(collectionId, folderId, auth)` methods in `LocalRepository`, emitting `'collections'`.
  - **Folder `No Auth` override fix:** Update `LocalRepository.findRequest` and `collectRequestsForRun` so a folder with `auth.type === 'none'` explicitly overrides parent auth to `{ type: 'none' }` (instead of falling through to `inheritedAuth`). Both `createFolder` and Postman folder imports already default unconfigured folders to `auth: { type: 'inherit' }`, so existing `.localpost/` files remain unaffected while `No Auth` in Folder Settings works as expected. *(Design call.)*
- **Host and command wiring.**
  - Add command `localpost.editCollectionSettings` ("Configure Auth & Variables", icon `$(settings-gear)`) in `package.json` under `view/item/context` for `view == localpost.collections && (viewItem == collection || viewItem == folder)`.
  - Add `'collectionSettings'` to `WebviewMode`. `WebviewPanelManager.openCollectionSettingsPanel(collectionId, folderId?)` opens or reveals a keyed panel (`colSettings:${collectionId}:${folderId ?? 'root'}`).
  - When collection or folder settings are saved, `broadcastSyncState()` also refreshes `inheritedAuth` and `collectionVariables` on every open `RequestPanel` belonging to that collection (extending `syncState` to carry `inheritedAuth?: AuthConfig`).
- **Webview view (`CollectionSettingsView.tsx`).**
  - For a **Collection**: displays collection title, optional description input, `AuthEditor` (options: `none`, `bearer`, `basic`, `apikey`), and a Collection Variables table (with enabled checkbox, key, value, Secret checkbox + Show/Hide, description, auto-appending row).
  - For a **Folder**: displays `Collection / Folder` breadcrumb, `AuthEditor` (options: `inherit`, `none`, `bearer`, `basic`, `apikey`) with a note showing what parent auth is inherited when `inherit` is selected.
  - Supports `Cmd/Ctrl+S` to save and dirty indicator (`• Save Changes`).

---

### Slice 2: Response viewer and Collection Runner

#### 2.1 Response Viewer search, JSON tree, Open in Editor, timing popover, and live loading
Files: `webview/src/components/ResponseViewer.tsx`, `webview/src/components/JsonTreeView.tsx` (new), `src/shared/types.ts`, `src/vscode/webviewHost.ts`, `webview/src/styles/theme.css`.

- **In-place Find + optional Line Filter.**
  - Keep a single search input in the response body toolbar with a small mode toggle button (`Find` vs `Filter`, defaulting to `Find`).
  - In `Find` mode: highlights every case-insensitive match inside the rendered response body (`<mark class="lp-find-match">` and `<mark class="lp-find-match active">`), displays `3 / 14` (or `0 / 0`), offers `Prev` (`Shift+Enter`) and `Next` (`Enter`) buttons, and scrolls the active match into view. Works in both `Pretty` and `Raw` views (capped safely on `isLargeBody` to the rendered slice).
  - In `Filter` mode: preserves the existing line-filtering behavior for users who want grep-style output.
  - Shortcut: `Cmd/Ctrl+F` while focused inside the response pane focuses the response search box (while letting normal browser find work elsewhere if not in response pane, or focusing response Find whenever a response is present; builder's call).
- **Collapsible JSON Tree view (`JsonTreeView.tsx`).**
  - When `isJson` is true and `!isLargeBody`, add a `Tree` button next to `Pretty | Raw | Preview`.
  - Renders parsed JSON as an interactive collapsible tree with expand/collapse chevrons, item counts (`{4 keys}`, `[12 items]`), `Expand All` / `Collapse All` toolbar buttons, and match highlighting when Find is active.
  - Hovering or clicking action icons on any leaf/node provides:
    - `Copy value` (raw string or JSON stringified value)
    - `Copy path` (e.g., `data.user.token` or `items[0].id`)
    - `Save as var` (opens a compact inline prompt to save that value as a variable in the Active Environment or Globals via `upsertVariable`).
- **Line numbers and Word Wrap toggle.**
  - Add a `Wrap` toggle button in the response toolbar (initialized from `uiPreferences.responseWordWrap` and saved on change).
  - Render line numbers alongside `Pretty` and `Raw` views so users can reference lines when discussing payloads or debugging errors.
- **Open in native VS Code editor.**
  - Add `Open in Editor` button in `.lp-resp-meta` alongside `Copy Body` and `Save Response`.
  - New `WebviewToHostMessage`: `{ type: 'openResponseInEditor'; content: string; language: string }`.
  - Host calls `vscode.workspace.openTextDocument({ content, language })` (mapping JSON -> `'json'`, HTML -> `'html'`, XML -> `'xml'`, else `'plaintext'`) and `vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside })`.
- **Interactive Timing Breakdown popover.**
  - Make `Time: 123 ms` in `.lp-resp-meta` a clickable button/pill (with a subtle chevron/underline cue).
  - Clicking toggles a positioned popover displaying horizontal proportional waterfall bars and millisecond values for DNS, TCP, TLS (if > 0), TTFB, Download, and Total. Dismisses on Escape or click outside.
- **Live sending indicator.**
  - While `loading` is true, display a CSS spinner animation, `"Sending request..."`, and a live elapsed counter (`0.3s`, `1.4s`, ...) updating every 100ms using `performance.now()`.
- **Header & cookie quick copy.**
  - Add a subtle hover/inline `Copy` button on each row in Response Headers, Sent Headers, and Cookies tables to copy that row's value to the clipboard.

#### 2.2 Collection Runner inspection, filtering, progress bar, and Re-run Failed
Files: `src/shared/types.ts`, `src/core/runner/collectionRunner.ts`, `src/vscode/webviewHost.ts`, `webview/src/views/CollectionRunnerView.tsx`, `webview/src/styles/theme.css`.

- **Richer in-memory run results.**
  - Extend `CollectionRunItemResult` with optional runtime-only preview fields: `responseBodyPreview?: string` (truncated at 200 KB), `responseContentType?: string`, `responseHeaders?: ResponseHeader[]`, `sentHeaders?: ResponseHeader[]`, `consoleLogs?: ScriptConsoleEntry[]`, `folderId?: string`.
  - Pass `filterRequestIds?: string[]` into `CollectionRunOptions` and `startRunner` message so `Re-run Failed` executes only the failed request IDs in their original collection order.
- **Runner UI upgrades (`CollectionRunnerView.tsx`).**
  - **Progress bar**: horizontal bar showing `completedRequests / totalRequests` percentage, colored green while all passing and red/amber if failures occur.
  - **Filter bar**: `All (N)`, `Failed (N)`, `Passed (N)` filter buttons plus a search input matching request name or URL.
  - **Expandable row details**: clicking any result row toggles an inline detail panel below it with tabs for `Response Body` (pretty-printed JSON when applicable), `Headers`, `Console`, and `Tests`, plus an `Open Request` button that sends `{ type: 'openCollectionRequest'; collectionId: string; requestId: string }` to the host to open that request in a Request Workbench tab.
  - **Re-run Failed button**: shown in the top bar after a run completes with `failedRequests > 0`, launching a targeted run of only the failed requests.

---

### Slice 3: VS Code sidebar, drag-and-drop, welcome views, search, status bar, and environment safety

#### 3.1 Empty-state welcome views
File: `package.json`.

- Add `contributes.viewsWelcome`:
  - `localpost.collections`: brief guidance with native VS Code buttons for `New Request` (`command:localpost.newRequest`), `Import Postman JSON` (`command:localpost.importPostman`), and `Import cURL` (`command:localpost.importCurl`).
  - `localpost.history`: brief empty-state message with `New Request` (`command:localpost.newRequest`).

#### 3.2 Drag-and-drop in Collections TreeView
Files: `src/core/storage/localRepository.ts`, `src/vscode/collectionsTree.ts`, `src/extension.ts`, `src/vscode/webviewHost.ts`.

- **Repository move operation (`LocalRepository.moveCollectionItem`).**
  - Signature: `moveCollectionItem(source: { collectionId: string; itemId: string }, target: { collectionId: string; targetFolderId?: string; beforeItemId?: string }): Promise<boolean>`.
  - Handles:
    - Reordering a request or folder within the same container (`beforeItemId` specifies insertion point; omitting appends to end).
    - Moving a request or folder into another folder within the same collection.
    - Moving a request or folder across two different collections (removing from source collection and inserting into target collection, using the file queues in deterministic collection-ID sort order to prevent deadlocks).
    - Cycle guard: rejects dropping a folder into itself or any of its descendants (returns `false`, no disk mutation).
  - Emits `'collections'`.
- **TreeView drag-and-drop controller (`CollectionsTreeProvider`).**
  - Implement `vscode.TreeDragAndDropController<CollectionTreeNode>` with custom MIME type `application/vnd.code.tree.localpost.collections`.
  - Allow dragging `request` and `folder` nodes (not top-level `collection` nodes).
  - Dropping onto a `collection` moves the item to that collection's root; dropping onto a `folder` moves it into that folder; dropping onto a `request` inserts it immediately before that request in the request's parent container.
  - Register via `vscode.window.createTreeView('localpost.collections', { treeDataProvider: collectionsTree, dragAndDropController: collectionsTree, showCollapseAll: true })` in `src/extension.ts`.
- **Open request panel reconciliation.**
  - When a request moves across folders or collections, `WebviewPanelManager.reconcileMovedRequests()` updates any open panel's map key (`${collectionId}:${requestId}`) and `context` (`collectionId`, `folderId`, `collectionName`, `inheritedAuth`) and pushes updated state to the webview so subsequent saves target the new location.

#### 3.3 Status Bar environment switcher and Quick Pick request search
Files: `package.json`, `src/extension.ts`, `src/vscode/commands.ts`, `src/vscode/statusBar.ts` (new).

- **Status Bar Environment Switcher (`src/vscode/statusBar.ts`).**
  - Create a `vscode.StatusBarItem` (`StatusBarAlignment.Left`, priority `100`) displaying `$(symbol-variable) LocalPost: <envName>` or `$(symbol-variable) LocalPost: No Env` with tooltip `"Switch active LocalPost environment"`.
  - Clicking runs `localpost.switchEnvironment` (also registered in Command Palette): shows `vscode.window.showQuickPick` with `"No Environment"`, all saved environments (active one marked with `$(check)`), and a `"$(edit) Manage Environments..."` action at the bottom.
  - Refreshes automatically on activation, `rebindRepository`, and `repository.onDidChange` (`'environments'` or `'all'`).
  - **Activation:** Add `"workspaceContains:.localpost/**"` to `activationEvents` in `package.json` so the Status Bar Environment Switcher appears automatically on startup in workspaces that use LocalPost, without eagerly activating in unrelated workspaces. *(Design call.)*
- **Quick Pick Request Search (`localpost.searchRequests`).**
  - Registered in `package.json` commands (`"Search Requests"`, icon `$(search)`) and placed in `localpost.collections` `view/title` navigation group (`navigation@0` or `navigation@4`).
  - Loads all collections (flattening nested folders into `Collection / Folder` breadcrumbs) plus recent history entries (separated by `vscode.QuickPickItemKind.Separator` sections: `Collections` and `Recent History`).
  - Each item shows `[METHOD] Request Name` as label, `Collection / Folder` (or `History · 200 · 5m ago`) as description, and the URL as detail. Selecting an item opens it immediately via `panels.openRequestPanel(...)`.

#### 3.4 Environment Editor unsaved-change protection and `Cmd/Ctrl+S`
Files: `webview/src/views/EnvironmentEditor.tsx`.

- Wire `Cmd/Ctrl+S` keyboard listener to trigger `handleSave()`.
- When `isDirty` is true and the user clicks a different environment or Globals in the sidebar (or submits the New Environment form), do not silently overwrite `draftVars`. Instead, store `pendingSelection` and show a clear inline confirmation bar at the top of the editor pane:
  - `"You have unsaved changes in <currentName>."` with buttons `Save & Switch`, `Discard & Switch`, and `Cancel`.
  - `Save & Switch` persists the current draft before loading `pendingSelection`; `Discard & Switch` drops the draft and switches; `Cancel` stays on the current item.

## Testing and verification plan

- **Unit tests (Vitest under `tests/unit/`):**
  - `bulkKeyValue.test.ts`: bulk edit serialize/parse round-trip, disabled `//` lines, empty lines, values containing colons, preserving descriptions and IDs.
  - `jsonTemplate.test.ts`: `{{var}}` unquoted and quoted JSON validation, valid/invalid cases with line/column errors, Beautify preserving `{{var}}` tokens verbatim.
  - `storage.test.ts` (extended): `Collection.variables` secret isolation via `SecretStore`, `updateCollectionSettings`, `updateFolderAuth`, `upsertVariable`, and `moveCollectionItem` (reorder within folder, move between folders, move across collections, cycle prevention).
  - `collectionRunner.test.ts` (extended): response preview capture/truncation and `filterRequestIds` re-run failed behavior.
- **Extension E2E tests (`tests/e2e/suite/extension.test.ts`):**
  - Verify new commands (`localpost.editCollectionSettings`, `localpost.searchRequests`, `localpost.switchEnvironment`) are registered.
  - Verify collection settings panel opens cleanly and persists collection auth + secret collection variables (blanked on disk).
  - Verify `moveCollectionItem` updates collection structure cleanly.
- **Full verification commands before finishing:**
  - `npm run typecheck`
  - `npm run build`
  - `npm test`
  - `npm run test:e2e`

## Decisions left to the builder

- Exact CSS visual details (spacing, icons, border colors) using the existing `--lp-*` VS Code theme CSS variables in `webview/src/styles/theme.css`.
- Whether `+ Add Row` remains visible beneath the auto-appending trailing blank row in `KeyValueTable`.
- Exact default masking state for Bearer Token / API Key inputs in `AuthEditor` (Basic Auth password must default to hidden; Bearer and API Key must have Show/Hide toggles).
- Exact `Cmd/Ctrl+F` scoping inside `RequestWorkbench` so it focuses response Find when a response is shown without breaking editing inside modals.
