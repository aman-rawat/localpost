# Contributing & Release Workflow

## Local Development

```bash
npm install
npm run typecheck
npm run build
npm test
npm run test:e2e
```

Press `F5` in VS Code to launch an Extension Development Host, or package a local `.vsix`:

```bash
npm run package
code --install-extension localpost-<version>.vsix
```

## Branching Conventions

- `main` is production and always reflects a tested, releasable state.
- Cut short-lived branches from `main` for every change:
  - `feat/<short-name>` for new features
  - `fix/<short-name>` for bug fixes
  - `docs/<short-name>` for documentation updates
  - `chore/<short-name>` for build, tooling, or dependency updates
  - `hotfix/<version>` for urgent patches cut from a release tag
- Merge into `main` only after `npm run typecheck`, `npm test`, and `npm run test:e2e` pass.

## Release Checklist

1. Bump `"version"` in `package.json` (SemVer: `MAJOR.MINOR.PATCH`).
2. Move entries from `[Unreleased]` into the new version heading in `CHANGELOG.md`.
3. Run full checks and package the `.vsix`:
   ```bash
   npm run typecheck && npm test && npm run test:e2e && npm run package
   ```
4. Merge to `main` and create an annotated tag matching the version:
   ```bash
   git tag -a v0.1.1 -m "Release v0.1.1"
   git push origin main --tags
   ```
5. Upload `localpost-<version>.vsix` via **... > Update** in the [VS Code Marketplace Management Portal](https://marketplace.visualstudio.com/manage) (or run `npx vsce publish --no-dependencies`).
