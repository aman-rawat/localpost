# LocalPost API Client

LocalPost is a local-only Postman-style HTTP API client for VS Code. It keeps collections, environments, cookies, and history on your machine and makes no network requests other than the HTTP calls you send.

- **No cloud accounts or sync servers.** Your data stays in `.localpost/` inside your workspace or in VS Code `globalStorage`.
- **No telemetry or remote assets.** Webviews run under a strict Content Security Policy with zero external fonts or CDNs.
- **Native VS Code sidebar.** Collections, Environments, and History use native VS Code TreeViews; open requests run as multi-tab editor panels matched to your VS Code theme.

## Install

### From the VS Code Marketplace

Search for **LocalPost API Client** (`amanrwt99.localpost`) in the VS Code Extensions view (`Cmd/Ctrl+Shift+X`), or run:

```bash
code --install-extension amanrwt99.localpost
```

### From a local `.vsix`

```bash
npm install
npm run package
code --install-extension localpost-0.1.0.vsix
```

## Quick start

1. Click the **LocalPost** icon in the VS Code Activity Bar.
2. Click **+** (New Request) in the Collections header, or run `LocalPost: New Request` from the Command Palette.
3. Enter a URL or paste a full `curl` command directly into the URL box to fill in method, headers, auth, query params, and body automatically.
4. Press `Cmd/Ctrl+Enter` to send, `Cmd/Ctrl+S` to save into a collection, or click **Copy cURL** to copy the request back out.

## Features

### Environment variables and globals

- Create named local environments (for example `Local`, `Staging`, `Prod`) alongside `Globals` in the Environments view or via `LocalPost: Manage Environments`.
- Switch the active environment from the sidebar or directly from the request top bar.
- Use `{{varName}}` across URLs, query params, path params, headers, auth fields, and bodies. Scope precedence is `local (script) > active environment > collection > globals`.
- Built-in dynamic tokens evaluate on each send: `{{$guid}}`, `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`, and `{{$randomName}}`.
- Mark any variable as **Secret** to store its value in your OS Keychain via VS Code `SecretStorage`. On disk, `.localpost/environments/<id>.json` stores `""` for secret values, and environment exports strip secrets unless you explicitly opt in.

### Paste cURL into the URL bar

- Paste any `curl` command directly into the URL input box (including multiline Chrome DevTools "Copy as cURL" commands with `\` continuations, `$'...'` ANSI-C quoting, `-H`, `-b`/`--cookie`, `-d`/`--data-raw`/`--data-urlencode`, `-F`, `-u`, `-X`, `-G`, `-k`, `-L`, `--json`, and `--compressed`).
- LocalPost parses the command and fills in method, URL, query params, path params, headers, auth, body, and request settings, with a one-click **Undo** banner.
- Imported local file paths (`-F file=@...` or `--data-binary @...`) are marked unverified and blocked from upload until you confirm them with VS Code's file picker.

### Copy cURL and code snippets from any request

- Click **Copy cURL** in the request workbench toolbar to copy the current request immediately.
- Right-click any saved request in **Collections** or any entry in **History** and choose **Copy as cURL**.
- Open **Code** in the workbench toolbar for `cURL`, JavaScript `fetch`, Node `axios`, and Python `requests`, with a checkbox to switch between resolved environment values and raw `{{variables}}`.

### Request workbench and response viewer

- Methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`.
- Bidirectional sync between URL query strings, `:path` parameters, and the **Params** table.
- Auth: `No Auth`, `Inherit auth from parent` (folder or collection), `Bearer Token`, `Basic Auth`, and `API Key` (header or query).
- Bodies: `none`, `raw` (`JSON` with Beautify and validation, `Text`, `XML`, `HTML`, `JavaScript`), `x-www-form-urlencoded`, `form-data` (text and local files), `binary`, and `GraphQL` (query + JSON variables).
- Response viewer: Pretty syntax-highlighted JSON, Raw, sandboxed HTML Preview (`<iframe sandbox="">`), image preview, line filter, response and sent headers, parsed `Set-Cookie` headers, test results, script console, timing breakdown, Copy Body, and Save Response to File.
- HTTP safety: `http:` and `https:` schemes only, manual redirect handling that strips `Authorization` and manual `Cookie` headers on cross-origin hops, gzip/deflate/brotli decompression, per-request timeout, SSL verification toggle for local self-signed servers, and in-flight Cancel.

### Pre-request and test scripts

Write JavaScript in the **Pre-request** and **Tests** tabs using Postman-style APIs:

- `pm.test(name, fn)` and `pm.expect(value)` (`.to.equal`, `.to.eql`, `.to.include`, `.to.have.property`, `.to.have.lengthOf`, `.to.be.above`, `.to.be.below`, `.to.be.true/false/null/undefined/ok`, `.to.be.an`, `.to.match`, `.to.be.oneOf`, plus `.not`)
- `pm.response.code`, `pm.response.status`, `pm.response.headers`, `pm.response.responseTime`, `pm.response.text()`, `pm.response.json()`
- `pm.environment.get/set/unset/has`, `pm.globals.get/set/unset/has`, `pm.variables.get/set/has`
- `console.log`, `console.warn`, `console.error`

Scripts run inside a timeout-guarded Node `vm` context without `require` or `process`. You can turn script execution off completely with `localpost.enableScripts: false`.

### Collections, Postman v2.1 import/export, cookies, and runner

- Organize requests into collections and nested folders, with Rename, Duplicate, Delete, and Save As.
- Import and export Postman Collection v2.1 JSON and Postman Environment JSON.
- Run a collection or folder sequentially with **Collection Runner** (variable updates from `pm.environment.set` carry forward to later requests).
- Inspect, add, edit, and clear local cookies in the **Cookie Manager**.

## Keyboard shortcuts (in Request Workbench)

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + Enter` | Send request (or parse cURL if URL bar contains a `curl` command) |
| `Cmd/Ctrl + S` | Save request (opens Save As if unsaved) |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `localpost.storageMode` | `"workspace"` | `"workspace"` stores files in `<workspace>/.localpost`; `"global"` stores in VS Code `globalStorageUri`. |
| `localpost.historyLimit` | `200` | Maximum number of local history entries kept (10 to 2000). |
| `localpost.enableScripts` | `true` | Enable or disable pre-request and post-response script execution. |
| `localpost.scriptTimeoutMs` | `5000` | Maximum runtime in milliseconds for a single script. |
| `localpost.defaultTimeoutMs` | `30000` | Default HTTP request timeout in milliseconds for new requests. |
| `localpost.maxResponseSizeMb` | `50` | Maximum buffered response size in megabytes. |

## Local storage layout

When `localpost.storageMode` is `"workspace"` and a folder is open, LocalPost stores files under `<workspace>/.localpost/`:

```text
.localpost/
  .gitignore              # Auto-created; ignores history.json, cookies.json, *.tmp.*, *.corrupt.*
  meta.json               # Schema version and active environment ID
  globals.json            # Global variables (secret values stored in SecretStorage)
  collections/<id>.json   # One JSON file per collection
  environments/<id>.json  # One JSON file per environment (secret values blanked on disk)
  history.json            # Capped local request history
  cookies.json            # Local cookie jar
```

Writes use atomic temp-file renames serialized per file. Corrupted JSON files are backed up as `<file>.corrupt.<timestamp>` rather than breaking activation.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
npm run test:e2e
npm run package
```

## Branching and release workflow

- `main` is production and always reflects a tested, releasable state.
- Branch off `main` for every change:
  - `feat/<short-name>` for new features
  - `fix/<short-name>` for bug fixes
  - `docs/<short-name>` for documentation updates
  - `chore/<short-name>` for build, tooling, or dependency updates
  - `hotfix/<version>` for urgent patches cut from a release tag
- Merge back into `main` only after `npm run typecheck`, `npm test`, and `npm run test:e2e` pass.
- For every Marketplace release:
  1. Bump `"version"` in `package.json` (SemVer: `MAJOR.MINOR.PATCH`) and add an entry to `CHANGELOG.md`.
  2. Run `npm run package` to generate `localpost-<version>.vsix`.
  3. Create an annotated git tag on `main` matching the version:
     ```bash
     git tag -a v0.1.0 -m "Release v0.1.0"
     git push origin main --tags
     ```
  4. Upload the `.vsix` to the VS Code Marketplace (or run `npx vsce publish --no-dependencies`).

## License

[MIT](LICENSE)
