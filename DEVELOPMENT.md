# Development and releases

R3N Ledger uses Electron, Vue, TypeScript and a local SQLite database. For installation and everyday use, see the [README](README.md).

## Run from source

Use Windows with Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

Installation rebuilds `better-sqlite3` for Electron. Tests run in Electron's Node runtime to use the same native module as the app.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the test suite |
| `npm run typecheck` | Check main, preload, shared and renderer types |
| `npm run build` | Typecheck and compile the app into `out/` |
| `npm run smoke` | Build and check startup, rendering, IPC and validation with a temporary ledger |
| `npm run dist` | Build a Windows x64 NSIS installer in `release/` |
| `npm run smoke:packaged` | Check startup of `release/win-unpacked/R3N Ledger.exe` |

Smoke checks use a throwaway ledger. Never set `R3N_SMOKE_SEED_CSV` when preparing public screenshots or releases.

## Build a release

1. Set the release version in `package.json` and `package-lock.json` together (`npm version <version> --no-git-tag-version`).
2. Run `npm test`, `npm run smoke`, `npm run dist` and `npm run smoke:packaged` on Windows.
3. Check the installer and generate a SHA-256 checksum. Commit the source and documentation, then tag that commit as `v<version>` and push it.
4. Create a draft GitHub release for that tag with user-facing release notes. Attach `R3N-Ledger-Setup-<version>.exe`, its `.exe.blockmap`, `latest.yml` and `SHA256SUMS.txt`. Publish only after every upload completes. The updater needs the manifest and matching installer from the same build.

The installer is per-user, supports choosing an installation directory, and creates desktop and Start menu shortcuts. Uninstall preserves application data. Builds are currently unsigned. `win.verifyUpdateCodeSignature` is explicitly disabled for these unsigned installers; electron-updater verifies downloads against the SHA-512 hashes in the GitHub release manifest. Enable signature verification when a signing certificate is configured.

`npm run dist` uses `--publish never` to build the installer, updater configuration and manifest locally without publishing anything. Never embed a GitHub token in the app. The updater uses public GitHub Releases, skips prereleases and downgrades, and checks after 10 seconds then every six hours if enabled in Settings. It asks before downloading and installing, and does not install on ordinary quit. Development and smoke mode disable the updater's network requests.

Before installation, the main process blocks new ledger requests, waits for current work to be idle, and writes `backups/before-update-<timestamp>.r3nbackup`. If the backup fails, the app stays open. The usual quit handler closes SQLite before the updater replaces the app. This local safety copy does not reset the reminder to keep your own backups elsewhere.

Packaging includes only the compiled app and production dependencies. Keep bank statements, workbooks, databases, exports and backups out of packaged folders and release attachments. The packaging allowlist is in `electron-builder.yml`.

To regenerate icons from `resources/r3n-ledger-icon.png`:

```sh
npx electron scripts/make-icons.cjs
```

## Local data and diagnostics

The default Windows ledger is `%APPDATA%\R3N Ledger\r3n-ledger.sqlite`. For a separate development ledger, set `R3N_DB_PATH` to an absolute database path before starting the app.

Logs live in `logs/r3n-ledger.log` beside the database, rotate at 1 MB, and record errors and startup rather than transactions. Window state is saved in `window-state.json`.

`.gitignore` excludes financial files, including CSV, Excel, SQLite and backup files. Only synthetic test fixtures belong in the repository.
