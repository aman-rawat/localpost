# Changelog

All notable changes to LocalPost API Client are documented in this file.

## [0.2.0] - 2026-12-18

### Added

- **Request Workbench ergonomics:** Auto-appending trailing rows in Params, Headers, Form-Data, Environments, and Collection Variables tables, plus a Bulk Edit (`key: value` / `//` disabled) toggle for Params, Headers, and `x-www-form-urlencoded` bodies.
- **Template-aware Code Editor:** `Tab` / `Shift+Tab` multi-line indent/unindent, `Enter` auto-indent (with `{}`/`[]` block expansion), auto-closing brackets and quotes, inline JSON error messages with line/column locations, and `{{variable}}`-aware JSON validation and Beautify.
- **One-click variable creation & editing:** Click any `{{var}}` pill to edit or create variables inline (across Active Environment, Collection, or Globals), with automatic `Unset variables:` strips inside request tabs, quick creation inside the `Vars` popover, and clickable unresolved pills on the response warning banner.
- **Collection & Folder Settings panel:** Right-click any Collection or Folder (`Configure Auth & Variables`) to manage inherited auth (including folder-level `No Auth` opt-out) and OS Keychain-backed Collection Variables.
- **Response Viewer upgrades:** In-place Find with match highlighting, counts, and Prev/Next navigation (plus optional line Filter mode), `Cmd/Ctrl+F` shortcut, collapsible JSON Tree view with `Copy value`/`Copy path`/`Save as var`, line numbers, persisted word-wrap toggle, `Open in Editor` button, clickable Timing Breakdown waterfall popover, live sending elapsed timer with spinner, and inline Copy buttons for headers and cookies.
- **Collection Runner upgrades:** Live progress bar, `All`/`Failed`/`Passed` and text filters, expandable per-request response/headers/console/tests drawer, `Open` request shortcut, and `Re-run Failed`.
- **VS Code native UX:** Empty-state `viewsWelcome` actions in Collections and History, drag-and-drop reordering and folder/collection moves in Collections (`TreeDragAndDropController`) with open tab reconciliation, Status Bar active environment switcher, `LocalPost: Search Requests` Quick Pick across collections and history, persisted split layout preferences in VS Code `globalState`, `Show/Hide` toggles for auth secrets, `Escape` dismissal for modals/popovers, and unsaved-change protection + `Cmd/Ctrl+S` in the Environment Editor.

## [0.1.2] - 2026-12-18

### Added

- Real VS Code UI screenshots in `README.md` covering the Request Workbench, Code Snippet generator, Environment Editor with OS Keychain secret masking, and Collection Runner.
- Public GitHub repository, homepage, and issue tracker links in `package.json`.

## [0.1.1] - 2026-12-18

### Changed

- Updated Marketplace `README.md` with logo header, badges, feature highlights, keyboard shortcuts, settings table, and security/FAQ details.
- Added dark `galleryBanner` (`#181c26`) to match the extension icon on the VS Code Marketplace.
- Moved developer, testing, and branching/release docs into `CONTRIBUTING.md`.

## [0.1.0] - 2026-12-17

### Added

- Local-only storage under `<workspace>/.localpost/` (or VS Code `globalStorageUri`) with atomic writes, per-file serialization, and auto-generated `.gitignore`.
- Native VS Code Activity Bar views for Collections (with nested folders), Environments, and History.
- Multi-tab React Request Workbench themed with VS Code CSS variables.
- Local environments and globals with OS Keychain secret isolation via VS Code `SecretStorage`, active environment switching, inline `{{variable}}` preview, and dynamic built-in variables.
- Paste cURL directly into the URL input box to auto-populate method, URL, query params, headers, auth, body, and settings (with Undo).
- One-click **Copy cURL** from the request workbench, Collections tree, and History tree, plus code snippet generation for `cURL`, `fetch`, `axios`, and Python `requests`.
- Native Node `http`/`https`/`zlib` client with `http:`/`https:` scheme checks, manual redirects with cross-origin credential stripping, cookie jar, gzip/deflate/brotli decompression, SSL verify toggle, timeout, cancellation, and timing breakdown.
- Pre-request and test script runner (`pm.test`, `pm.expect`, `pm.response`, `pm.environment`, `pm.globals`) with execution timeout guard.
- Postman Collection v2.1 and Environment JSON import and export.
- Sequential Collection Runner and local Cookie Manager.
- Marketplace icon (`128x128` PNG) and `.vsix` packaging.
