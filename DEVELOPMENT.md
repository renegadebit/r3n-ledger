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
4. Create a GitHub release for that tag with user-facing release notes. Attach `R3N-Ledger-Setup-<version>.exe` and `SHA256SUMS.txt`.

The installer is per-user, supports choosing an installation directory, and creates desktop and Start menu shortcuts. Uninstall preserves application data. Builds are currently unsigned; no automatic updater is configured. The `.blockmap` file is build metadata and is not needed for manual installation.

Packaging includes only the compiled app and production dependencies. Keep bank statements, workbooks, databases, exports and backups out of packaged folders and release attachments. The packaging allowlist is in `electron-builder.yml`.

To regenerate icons from `resources/r3n-ledger-icon.png`:

```sh
npx electron scripts/make-icons.cjs
```

## Local data and diagnostics

The default Windows ledger is `%APPDATA%\R3N Ledger\r3n-ledger.sqlite`. For a separate development ledger, set `R3N_DB_PATH` to an absolute database path before starting the app.

Logs live in `logs/r3n-ledger.log` beside the database, rotate at 1 MB, and record errors and startup rather than transactions. Window state is saved in `window-state.json`.

`.gitignore` excludes financial files, including CSV, Excel, SQLite and backup files. Only synthetic test fixtures belong in the repository.
