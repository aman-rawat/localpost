<div align="center">

# LocalPost API Client

**A fast, 100% local-only Postman-style HTTP API client built natively for VS Code.**

No accounts. No cloud sync. No telemetry. Your collections, environments, and secrets never leave your machine.

![Local Only](https://img.shields.io/badge/storage-100%25%20local-4ec9b0?style=flat-square)
![Zero Telemetry](https://img.shields.io/badge/telemetry-none-3794ff?style=flat-square)
![VS Code](https://img.shields.io/badge/VS%20Code-1.85%2B-007acc?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-f59e0b?style=flat-square)

</div>

![LocalPost sending a POST request in VS Code](media/screenshots/create-user-request.png)

---

## Why LocalPost?

Most API clients push you toward cloud accounts, workspace limits, or bloated Electron windows. LocalPost lives right inside VS Code with native Activity Bar TreeViews and multi-tab editor panels that match your VS Code theme automatically.

| Feature | How LocalPost handles it |
| --- | --- |
| **Storage** | Plain, git-friendly JSON files in `.localpost/` (or VS Code `globalStorage`). Zero servers. |
| **Secrets** | Variables marked **Secret** are stored in your OS Keychain via VS Code `SecretStorage`, never written to plaintext JSON. |
| **cURL workflow** | Paste any `curl` command directly into the URL bar to auto-populate every field. Copy cURL from any request or history item in one click. |
| **Environments** | Named local environments + Globals with `{{variable}}` interpolation, live inline preview, and dynamic tokens. |
| **Postman compatible** | Import and export Postman Collection v2.1 and Environment JSON, plus `pm.test` / `pm.expect` scripts. |

---

## Quick Start

1. Click the **LocalPost** icon in the VS Code Activity Bar.
2. Click **+** (**New Request**) in the Collections header, or run `LocalPost: New Request` from the Command Palette.
3. Type a URL (like `{{baseUrl}}/users`) or **paste a `curl` command straight into the URL bar**.
4. Press <kbd>Cmd</kbd>+<kbd>Enter</kbd> (macOS) or <kbd>Ctrl</kbd>+<kbd>Enter</kbd> (Windows/Linux) to send.

---

## Highlights

### Paste cURL straight into the URL bar

Copy a request from Chrome DevTools (**Copy as cURL**) or a terminal and paste it directly into the URL box. LocalPost parses it on the spot and fills in:

- HTTP method (`-X`, `-G`, `-I`, or inferred `POST` when sending data)
- URL, query parameters, and `:path` parameters
- Headers (`-H`), cookies (`-b` / `--cookie`), user-agent (`-A`), and referer (`-e`)
- Auth (`-u` Basic Auth, `Authorization: Bearer ...`, `Authorization: Basic ...`)
- Body (`-d`, `--data-raw`, `--data-urlencode`, `-F` form-data, `--json`, `--data-binary`)
- Settings (`-k` insecure SSL, `-L` follow redirects, `-m` timeout)

Changed your mind? Click **Undo** in the inline banner to restore your previous request immediately.

### Copy cURL and code snippets from anywhere

- Click **Copy cURL** in the workbench toolbar for one-click copy.
- Right-click any saved request in **Collections** or any entry in **History** and pick **Copy as cURL**.
- Click **&lt;/&gt; Code** to generate **cURL**, **JavaScript (`fetch`)**, **Node (`axios`)**, or **Python (`requests`)**, with a toggle to switch between resolved environment values and raw `{{variables}}`.

![LocalPost Code Snippet modal generating cURL, JavaScript fetch, Node axios, and Python requests](media/screenshots/code-snippets.png)

### Environment variables, Globals, and OS Keychain secrets

Switch environments from the sidebar or directly from the request top bar. Hover or inspect resolved values live right under the URL bar or in the **Vars** popover.

- **Scope precedence:** `Script local > Active Environment > Collection > Globals`
- **Built-in dynamic variables:** `{{$guid}}`, `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`, `{{$randomName}}`
- **Secret isolation:** Check **Secret** on any variable to mask it in the UI and store its value in your OS Keychain via VS Code `SecretStorage` (`""` on disk).

![LocalPost Environment Editor with masked OS Keychain secret variable](media/screenshots/environment-editor.png)

### Postman-style Pre-request and Test scripts

Write assertions and chain requests using familiar `pm.*` APIs:

```javascript
pm.test('Status code is 200', () => {
  pm.expect(pm.response.code).to.equal(200);
});

pm.test('Returns auth token', () => {
  const data = pm.response.json();
  pm.expect(data).to.have.property('token');
  pm.environment.set('authToken', data.token);
});
```

- Runs inside a timeout-guarded Node `vm` context (configurable via `localpost.scriptTimeoutMs`).
- Can be turned off completely via `localpost.enableScripts: false`.

### Full request and response workbench

- **Methods:** `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`
- **Auth:** No Auth, Inherit from parent folder/collection, Bearer Token, Basic Auth, API Key (header or query)
- **Bodies:** `none`, `raw` (JSON with Beautify and live validation, Text, XML, HTML, JavaScript), `x-www-form-urlencoded`, `form-data` (text + local files), `binary`, and `GraphQL` (query + JSON variables)
- **Response viewer:** Pretty syntax-highlighted JSON, Raw, sandboxed HTML Preview, inline image preview, line filter, response + sent headers, parsed `Set-Cookie` headers, test results, script console, DNS/TCP/TLS/TTFB timing breakdown, Copy Body, and Save Response to File
- **Collection Runner:** Run any collection or folder sequentially with live pass/fail counts; environment updates from `pm.environment.set` flow automatically to subsequent requests
- **Cookie Manager:** Local RFC 6265 cookie jar with domain/path/Secure matching and an editor panel to inspect, add, or clear cookies
- **Postman v2.1 Import & Export:** Import and export Postman Collection v2.1 and Environment JSON files locally

![LocalPost Collection Runner showing 9/9 requests passing with test assertions](media/screenshots/collection-runner.png)

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>Cmd/Ctrl</kbd> + <kbd>Enter</kbd> | Send request (or parse cURL if the URL bar holds a `curl` command) |
| <kbd>Cmd/Ctrl</kbd> + <kbd>S</kbd> | Save request to its collection (opens **Save As** if unsaved) |

---

## Extension Settings

| Setting | Default | Description |
| --- | --- | --- |
| `localpost.storageMode` | `"workspace"` | `"workspace"` saves to `<workspace>/.localpost`; `"global"` saves to VS Code `globalStorage`. |
| `localpost.historyLimit` | `200` | Maximum number of local request history entries retained (`10` to `2000`). |
| `localpost.enableScripts` | `true` | Enable or disable pre-request and post-response script execution. |
| `localpost.scriptTimeoutMs` | `5000` | Maximum execution time in milliseconds for a single script. |
| `localpost.defaultTimeoutMs` | `30000` | Default HTTP request timeout in milliseconds. |
| `localpost.maxResponseSizeMb` | `50` | Maximum buffered response size in megabytes. |

---

## Local Storage & Privacy

When `localpost.storageMode` is `"workspace"` and a folder is open, LocalPost stores human-readable JSON under `<workspace>/.localpost/`:

```text
.localpost/
  .gitignore              # Auto-created: ignores history.json, cookies.json, *.tmp.*, *.corrupt.*
  meta.json               # Active environment and schema version
  globals.json            # Global variables (secret values stored in OS Keychain)
  collections/<id>.json   # One JSON file per collection (safe to commit to Git)
  environments/<id>.json  # One JSON file per environment (secret values blanked on disk)
  history.json            # Local request history (gitignored)
  cookies.json            # Local cookie jar (gitignored)
```

<details>
<summary><strong>Security & privacy details</strong></summary>

- **Zero background network calls:** LocalPost never contacts external servers, analytics endpoints, or CDNs.
- **Strict Webview CSP:** Webviews use `default-src 'none'`, nonce-scoped scripts, and sandboxed `<iframe sandbox="">` for HTML previews.
- **Cross-origin redirect protection:** Redirects to a different origin automatically strip `Authorization`, `Proxy-Authorization`, and manual `Cookie` headers. Only `http:` and `https:` URLs are allowed.
- **Imported file path guard:** File upload paths imported from cURL or Postman are flagged unverified and blocked until you explicitly confirm them via VS Code's file picker.

</details>

<details>
<summary><strong>FAQ</strong></summary>

**Can I share collections with my team via Git?**
Yes. Collections live in `.localpost/collections/<id>.json` and environments in `.localpost/environments/<id>.json`. LocalPost automatically creates `.localpost/.gitignore` to ignore `history.json` and `cookies.json`, and keeps `secret: true` variable values in your OS Keychain instead of JSON.

**How do I test a local HTTPS server with a self-signed certificate?**
Open the **Settings** tab on your request and uncheck **Verify SSL Certificates** (or click **Disable SSL Verification & Retry** directly on the SSL error card).

**Can I migrate from Postman?**
Yes. Click the import icon in the Collections sidebar (or run `LocalPost: Import Postman JSON`) and select any Postman Collection v2.1 or Environment `.json` file.

</details>

---

## License

MIT License. See the `LICENSE` file included with this extension.
