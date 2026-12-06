import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { openDatabase, type Db } from './db/connection'
import { getSchemaVersion, LATEST_SCHEMA_VERSION } from './db/migrate'
import { createAppContext, type AppContext } from './context'
import { importProfileConfigSchema } from '@shared/importProfile'
import { reviewApplySchema, transactionQuerySchema } from '@shared/schemas'
import { allocationsSetSchema, feeGrossUpSchema } from '@shared/accounts'
import { createHandlers } from './ipc/handlers'
import { dispatch } from './ipc/registry'
import { createLogger, type Logger } from './log'
import { loadWindowState, trackWindowState } from './windowState'
import electronUpdater from 'electron-updater'
import { createUpdateService, type UpdateService } from './services/updateService'
import { createBackup } from './services/backupService'

const here = fileURLToPath(new URL('.', import.meta.url))
const isSmokeTest = process.env.R3N_SMOKE_TEST === '1'
const rendererUrl = process.env.ELECTRON_RENDERER_URL

let db: Db | null = null
let mainWindow: BrowserWindow | null = null
let updates: UpdateService | null = null
let activeOperations = 0

function databasePath(): string {
  return process.env.R3N_DB_PATH || join(app.getPath('userData'), 'r3n-ledger.sqlite')
}

/** Logs, window state and safety backups live beside the database (the data folder by default). */
const dataDir = () => dirname(databasePath())
const logDir = () => join(dataDir(), 'logs')

const logger: Logger = createLogger(logDir(), { echo: isSmokeTest || !app.isPackaged })
process.on('uncaughtException', (err) => logger.error('Uncaught exception in main process', err))
process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection in main process', reason))

/** Only accept IPC from our own renderer, never from navigated or embedded content. */
function isTrustedSender(sender: WebContents, frameUrl: string | undefined): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || sender.id !== mainWindow.webContents.id || !frameUrl) return false
  if (rendererUrl) return frameUrl.startsWith(rendererUrl)
  return frameUrl.startsWith('file://')
}

function registerIpc(database: Db): AppContext {
  const ctx = createAppContext(database, { dbPath: databasePath(), dataDir: dataDir() })
  const { autoUpdater } = electronUpdater
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = {
    info: (message: string) => logger.info(message),
    warn: (message: string) => logger.warn(message),
    error: (message: string) => logger.error(message),
    debug: () => {}
  }
  updates = createUpdateService({
    driver: autoUpdater,
    enabled: app.isPackaged && process.platform === 'win32' && !isSmokeTest,
    canInstall: () => activeOperations === 0,
    backup: () => {
      const folder = join(dataDir(), 'backups')
      mkdirSync(folder, { recursive: true })
      return createBackup(database, join(folder, `before-update-${Date.now()}.r3nbackup`))
    },
    logError: (error) => logger.error('App update failed', error)
  })
  const handlers = createHandlers(
    ctx,
    {
      updates,
      getAppInfo: () => ({
        appName: 'R3N Ledger',
        version: app.getVersion(),
        electronVersion: process.versions.electron,
        platform: process.platform,
        databasePath: databasePath(),
        userDataPath: app.getPath('userData')
      }),
      openDataFolder: async () => {
        await shell.openPath(app.getPath('userData'))
      },
      chooseImportFile: async () => {
        const options: Electron.OpenDialogOptions = {
          title: 'Choose a bank statement',
          properties: ['openFile'],
          filters: [
            { name: 'Bank statements', extensions: ['csv', 'xlsx', 'txt'] },
            { name: 'All files', extensions: ['*'] }
          ]
        }
        const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
      chooseSavePath: async (title, defaultName, filters) => {
        const options: Electron.SaveDialogOptions = { title, defaultPath: join(app.getPath('documents'), defaultName), filters }
        const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
        return result.canceled || !result.filePath ? null : result.filePath
      },
      chooseOpenPath: async (title, filters) => {
        const options: Electron.OpenDialogOptions = { title, properties: ['openFile'], filters }
        const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
      showInFolder: (path) => shell.showItemInFolder(path),
      openLogFolder: async () => {
        await shell.openPath(logDir())
      },
      logRendererError: (report) => logger.error(`Renderer: ${report.source}: ${report.message}`, report.stack ?? undefined),
      relaunch: () => {
        app.relaunch()
        app.exit(0)
      }
    },
    { current: getSchemaVersion(database), latest: LATEST_SCHEMA_VERSION }
  )

  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(channel, async (event, input: unknown) => {
      if (!isTrustedSender(event.sender, event.senderFrame?.url)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'Untrusted sender' } }
      }
      const isUpdate = channel.startsWith('updates:')
      if (!isUpdate && updates?.getState().status === 'installing') {
        return { ok: false, error: { code: 'CONFLICT', message: 'The app is restarting to install an update.' } }
      }
      if (!isUpdate) activeOperations++
      try { return await dispatch(handlers, channel, input, logger) }
      finally { if (!isUpdate) activeOperations-- }
    })
  }
  return ctx
}

/** Smoke-test only: create an account and import a (synthetic) statement before the UI loads. */
async function seedSmokeData(ctx: AppContext, csvPath: string): Promise<void> {
  const account = ctx.services.accounts.save({
    name: 'Smoke Test Bank', institution: 'Starling Bank', accountType: 'current', currency: 'GBP', accountIdentifier: null,
    defaultBusinessId: 1, defaultImportProfileId: null, openingBalanceMinor: 0, openingBalanceDate: null, isActive: true, notes: null
  })
  const file = ctx.services.imports.registerFile(csvPath)
  const preview = await ctx.services.imports.preview({ token: file.token })
  const config = importProfileConfigSchema.parse(preview.config)
  await ctx.services.imports.commit({ token: file.token, accountId: account.id, config, profileId: preview.detectedProfileId, saveProfileAs: null })
  // One review decision, so screenshots show merchants, rules and categorised rows.
  const postage = ctx.repos.categories.list().find((c) => c.name === 'Postage')
  if (postage) {
    ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Royal Mail', categoryId: postage.id, businessId: 1, ruleDirection: 'out' }))
  }
  // Phase 4: a few more decisions, a business/personal split and a fee gross-up.
  const cat = (name: string) => ctx.repos.categories.list().find((c) => c.name === name)!.id
  for (const [merchantKey, category] of [['Etsy Payments', 'Sales income'], ['Print Studio', 'Production costs'], ['Customer J Smith', 'Services income']] as const) {
    ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey, categoryId: cat(category), businessId: 1 }))
  }
  ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Savings Pot', categoryId: null, businessId: null, treatment: 'transfer' }))
  const host = ctx.repos.transactions.queryIds(transactionQuerySchema.parse({ merchant: 'Web Host Ltd' }))[0]
  if (host) {
    const t = ctx.repos.transactions.get(host)!
    const business = Math.round(t.amountMinor * 0.7)
    ctx.services.splits.setAllocations(allocationsSetSchema.parse({ transactionId: host, allocations: [
      { amountMinor: business, categoryId: cat('Hosting'), businessId: 1, notes: '70% business use' },
      { amountMinor: t.amountMinor - business, treatment: 'personal', notes: '30% personal use' }
    ] }))
  }
  ctx.services.adjustments.grossUpFees(feeGrossUpSchema.parse({
    date: '2025-09-30', feeMinor: 4_215, description: 'Etsy fees, Apr–Sep 2025', businessId: 1,
    incomeCategoryId: cat('Sales income'), feeCategoryId: cat('Bank and payment processing fees')
  }))
  ctx.repos.settings.update({ selectedTaxYear: 2025 })
}

function createWindow(): BrowserWindow {
  const stateFile = join(dataDir(), 'window-state.json')
  const { state, centre } = isSmokeTest ? loadWindowState('') : loadWindowState(stateFile)
  const win = new BrowserWindow({
    ...(centre ? { width: state.bounds.width, height: state.bounds.height, center: true } : state.bounds),
    // In development the exe has Electron's icon, so set ours; packaged builds use the exe icon.
    ...(app.isPackaged ? {} : { icon: join(here, '../../resources/icon.png') }),
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: 'R3N Ledger',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0a0a' : '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  win.once('ready-to-show', () => {
    if (isSmokeTest) return
    if (state.maximized) win.maximize()
    win.show()
  })
  if (!isSmokeTest) trackWindowState(win, stateFile)

  win.webContents.on('render-process-gone', (_event, details) => {
    logger.error(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`)
    if (!isSmokeTest && details.reason !== 'clean-exit' && !win.isDestroyed()) win.reload()
  })
  win.on('unresponsive', () => logger.warn('Window became unresponsive'))

  // No popups or in-app navigation: open external links in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (rendererUrl && url.startsWith(rendererUrl)) return
    event.preventDefault()
  })

  if (rendererUrl) void win.loadURL(rendererUrl)
  else void win.loadFile(join(here, '../renderer/index.html'))

  return win
}

/**
 * Smoke test: boot, wait for the renderer to mount and round-trip an IPC call,
 * then exit with 0 (success) or 1. Used by `npm run smoke`.
 */
function runSmokeTest(win: BrowserWindow): void {
  const fail = (reason: string) => {
    console.error(`[smoke] FAIL: ${reason}`)
    app.exit(1)
  }
  const timer = setTimeout(() => fail('timed out waiting for renderer'), 30_000)
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error(`[renderer] ${event.message}`)
  })
  win.webContents.on('did-fail-load', (_e, code, desc) => fail(`did-fail-load ${code} ${desc}`))
  win.webContents.on('render-process-gone', (_e, details) => fail(`renderer gone: ${details.reason}`))
  win.webContents.once('did-finish-load', async () => {
    try {
      const result = await win.webContents.executeJavaScript(`
        new Promise((resolve) => {
          const started = Date.now()
          const check = async () => {
            const shell = document.querySelector('[data-testid="app-shell"]')
            if (shell && window.r3n) {
              const info = await window.r3n.invoke('app:getInfo')
              const cats = await window.r3n.invoke('categories:list')
              const bad = await window.r3n.invoke('businesses:save', { name: '' })
              resolve({ shell: true, info, catCount: cats.ok ? cats.data.length : -1, validation: bad.ok ? 'missing' : bad.error.code,
                        nodeLeak: typeof window.require !== 'undefined' || typeof window.process !== 'undefined' })
            } else if (Date.now() - started > 20000) resolve({ shell: false })
            else setTimeout(check, 100)
          }
          check()
        })`)
      clearTimeout(timer)
      console.log(`[smoke] ${JSON.stringify(result)}`)
      if (!result.shell) return fail('app shell did not render')
      if (!result.info?.ok) return fail('app:getInfo failed')
      if (result.info.data.schemaVersion !== LATEST_SCHEMA_VERSION) return fail('schema not migrated')
      if (result.catCount <= 0) return fail('no seeded categories')
      if (result.validation !== 'VALIDATION') return fail('invalid input was not rejected')
      if (result.nodeLeak) return fail('Node globals exposed to renderer')
      const shotPath = process.env.R3N_SMOKE_SCREENSHOT
      if (shotPath) {
        // Optional: capture the UI for visual checks (theme via R3N_SMOKE_THEME = light | dark).
        const theme = process.env.R3N_SMOKE_THEME
        if (theme === 'light' || theme === 'dark') {
          await win.webContents.executeJavaScript(`document.documentElement.dataset.theme = 'r3n-${theme}'`)
        }
        win.showInactive() // hidden windows don't run CSS transitions
        await win.webContents.executeJavaScript(`location.hash = '#/${process.env.R3N_SMOKE_ROUTE ?? 'categories'}'`)
        await new Promise((r) => setTimeout(r, 800))
        const nav = await win.webContents.executeJavaScript(`(() => {
          const el = document.querySelector('.sidebar a.menu-active') || document.querySelector('.sidebar a.router-link-active')
          return el ? { text: el.textContent.trim(), cls: el.className, bg: getComputedStyle(el).backgroundColor } : null
        })()`)
        console.log(`[smoke] active nav ${JSON.stringify(nav)}`)
        const image = await win.webContents.capturePage()
        writeFileSync(shotPath, image.toPNG())
      }
      console.log('[smoke] PASS')
      app.exit(0)
    } catch (err) {
      fail(String(err))
    }
  })
}

if (!isSmokeTest && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    try {
      db = openDatabase(databasePath())
    } catch (err) {
      logger.error('Failed to open database', err)
      dialog.showErrorBox('R3N Ledger could not open its database', err instanceof Error ? err.message : String(err))
      app.exit(1)
      return
    }
    logger.info(`Starting R3N Ledger ${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform}), schema ${getSchemaVersion(db)}`)
    const ctx = registerIpc(db)
    if (isSmokeTest && process.env.R3N_SMOKE_SEED_CSV) {
      try {
        await seedSmokeData(ctx, process.env.R3N_SMOKE_SEED_CSV)
        if (process.env.R3N_SMOKE_EXPORT) {
          const scope = { start: '2025-04-06', end: '2026-04-05', businessId: null }
          await ctx.services.exports.writeWorkbook(scope, process.env.R3N_SMOKE_EXPORT)
          ctx.services.exports.writeCsv(scope, 'ledger', process.env.R3N_SMOKE_EXPORT.replace(/\.xlsx$/, '.csv'))
        }
      } catch (err) {
        console.error('[smoke] FAIL: seeding', err)
        app.exit(1)
        return
      }
    }
    mainWindow = createWindow()
    if (isSmokeTest) runSmokeTest(mainWindow)
    else {
      const checkUpdates = () => {
        if (ctx.repos.settings.getAll().checkForUpdates && updates?.getState().status !== 'disabled') {
          void updates?.check().catch((error) => logger.error('Update check failed', error))
        }
      }
      setTimeout(checkUpdates, 10_000).unref()
      setInterval(checkUpdates, 6 * 60 * 60 * 1000).unref()
      // A daily safety copy, shortly after start-up so it doesn't slow the first screen.
      setTimeout(() => {
        if (updates?.getState().status === 'installing') return
        activeOperations++
        ctx.services.backups
          .autoBackup()
          .then((name) => name && logger.info(`Automatic backup written: ${name}`))
          .catch((err) => logger.error('Automatic backup failed', err))
          .finally(() => activeOperations--)
      }, 15_000)
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', () => {
    db?.close()
    db = null
  })
  app.on('before-quit', (event) => {
    if (updates?.isPreparing()) event.preventDefault()
  })
}
