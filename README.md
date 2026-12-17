# LocalPost API Client

LocalPost is a local-only Postman-style HTTP API client built as a VS Code extension. It stores all collections, environments, history, and cookies on your machine and makes no network requests other than the HTTP calls you send.

## What it does

- **Environment variables and globals.** Create named local environments and global variables, switch the active environment from the sidebar or workbench top bar, inspect resolved values inline, and use `{{variable}}` tokens across URLs, query params, path params, headers, auth, and bodies. Mark variables as secrets to keep them in your OS Keychain via VS Code `SecretStorage` rather than plaintext JSON.
- **Paste cURL into the URL bar.** Paste any `curl` command (including multiline Chrome DevTools "Copy as cURL" commands with `$'...'` quoting, `-H`, `-b`, `--data-raw`, `-F`, `-u`, `-k`, `-L`) directly into the URL input box. LocalPost parses it and fills in the method, URL, query params, headers, auth, body, and settings, with one-click Undo.
- **Copy cURL from any request.** Click **Copy cURL** in the request workbench toolbar, or right-click any saved collection request or history entry and pick **Copy as cURL**. Open the **Code** modal for `cURL`, JavaScript `fetch`, Node `axios`, or Python `requests`, with a toggle between resolved environment values and raw `{{variables}}`.
- **Collections, folders, and runner.** Organize requests into local collections and nested folders in the Activity Bar sidebar. Run an entire collection or folder sequentially with the Collection Runner.
- **Postman v2.1 import and export.** Import existing Postman Collection v2.1 and Environment JSON files, and export collections and environments back to Postman JSON (secret values are excluded by default).
- **Pre-request and test scripts.** Write Postman-style `pm.test(...)`, `pm.expect(...)`, `pm.response.json()`, `pm.environment.set(...)`, and `pm.globals.set(...)` scripts with an execution timeout guard.
- **Cookies and history.** Automatic local cookie jar matching RFC 6265 domain/path/Secure rules, Cookie Manager panel, and capped local request history.

## Local storage layout

When a workspace is open and `localpost.storageMode` is `"workspace"` (the default), LocalPost writes to `<workspace>/.localpost/`:

```text
.localpost/
  .gitignore          # ignores history.json, cookies.json, *.tmp.*, *.corrupt.*
  meta.json
  globals.json
  collections/<id>.json
  environments/<id>.json
  history.json
  cookies.json
```

Switch `localpost.storageMode` to `"global"` in VS Code settings to keep all data in VS Code's `globalStorageUri` instead.

## Install and run locally

```bash
npm install
npm run build
npm run package
```

Install the generated `.vsix` in VS Code:

```bash
"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" --install-extension localpost-0.1.0.vsix
```

Or press `F5` in VS Code to launch an Extension Development Host.

## Tests

```bash
npm run typecheck
npm test
npm run test:e2e
```
