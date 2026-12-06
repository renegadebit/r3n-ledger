import type { AppContext } from '../context'
import type { HandlerMap } from './registry'
import type { AppInfo } from '@shared/domain'
import { AppError } from '../errors'
import { basename } from 'node:path'
import type { UpdateService } from '../services/updateService'

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface HostServices {
  updates: UpdateService
  getAppInfo(): Omit<AppInfo, 'schemaVersion' | 'latestSchemaVersion'>
  openDataFolder(): Promise<void>
  /** Show a native open-file dialog; returns the chosen path or null. */
  chooseImportFile(): Promise<string | null>
  /** Native save dialog; returns the chosen path or null. */
  chooseSavePath(title: string, defaultName: string, filters: FileFilter[]): Promise<string | null>
  /** Native open dialog for any purpose; returns the chosen path or null. */
  chooseOpenPath(title: string, filters: FileFilter[]): Promise<string | null>
  showInFolder(path: string): void
  openLogFolder(): Promise<void>
  logRendererError(report: { source: string; message: string; stack: string | null }): void
  /** Restart the app (after a restore). */
  relaunch(): void
}

/** One handler per channel; the HandlerMap type makes a missing channel a compile error. */
export function createHandlers(ctx: AppContext, host: HostServices, schema: { current: number; latest: number }): HandlerMap {
  const { repos, services } = ctx
  let lastExport: string | null = null
  const saved = (path: string | null) => {
    if (path) lastExport = path
    return { saved: path !== null, fileName: path ? basename(path) : null }
  }
  const ref = (id: number) => {
    const t = repos.transactions.get(id)
    return t ? { id: t.id, date: t.date, amountMinor: t.amountMinor, description: t.originalDescription } : null
  }
  return {
    'app:getInfo': () => ({ ...host.getAppInfo(), schemaVersion: schema.current, latestSchemaVersion: schema.latest }),
    'updates:state': () => host.updates.getState(),
    'updates:check': () => host.updates.check(),
    'updates:download': () => host.updates.download(),
    'updates:install': () => host.updates.install(),
    'app:openDataFolder': () => host.openDataFolder(),
    'app:openLogFolder': () => host.openLogFolder(),
    'app:logError': (report) => host.logRendererError(report),
    'settings:get': () => repos.settings.getAll(),
    'settings:update': (patch) => repos.settings.update(patch),
    'overview:summary': (range) => repos.overview.summary(range),
    'businesses:list': () => services.businesses.list(),
    'businesses:save': (input) => services.businesses.save(input),
    'accounts:list': () => services.accounts.list(),
    'accounts:save': (input) => services.accounts.save(input),
    'categories:list': () => services.categories.list(),
    'categories:usage': () => services.categories.usage(),
    'categories:save': (input) => services.categories.save(input),
    'categories:delete': ({ id }) => services.categories.delete(id),
    'importProfiles:list': () => repos.importProfiles.list(),
    'importProfiles:save': (input) => {
      const { id, ...fields } = input
      if (id === undefined) return repos.importProfiles.get(repos.importProfiles.insert(fields))!
      if (!repos.importProfiles.update(id, fields)) throw new AppError('VALIDATION', 'Built-in profiles cannot be changed; save a copy instead')
      return repos.importProfiles.get(id)!
    },
    'imports:chooseFile': async () => {
      const path = await host.chooseImportFile()
      return path ? services.imports.registerFile(path) : null
    },
    'imports:preview': (input) => services.imports.preview(input),
    'imports:commit': (input) => services.imports.commit(input),
    'imports:list': () => services.imports.list(),
    'imports:rollback': (input) => services.imports.rollback(input.importId, input.force),
    'transactions:list': (q) => repos.transactions.query(q),
    'transactions:ids': (q) => repos.transactions.queryIds(q),
    'transactions:groups': (input) => repos.transactions.groups(input.query, input.groupBy),
    'transactions:update': (input) => services.transactions.update(input),
    'transactions:createManual': (input) => services.transactions.createManual(input),
    'transactions:delete': (input) => services.transactions.deleteManual(input.ids),
    'transactions:detail': ({ id }) => {
      const transaction = repos.transactions.get(id)
      if (!transaction) throw new AppError('NOT_FOUND', `Transaction ${id} was not found`)
      const detail = repos.transactions.detail(id)
      return {
        transaction,
        raw: detail?.raw ? (JSON.parse(detail.raw) as Record<string, string>) : null,
        importFileName: detail?.fileName ?? null,
        history: repos.transactions.history(id),
        allocations: repos.allocations.listFor(id),
        refundOf: transaction.refundOfId ? ref(transaction.refundOfId) : null,
        refunds: repos.transactions.refundsOf(id)
      }
    },
    'transactions:setSplit': (input) => services.splits.setAllocations(input),
    'transactions:refundCandidates': ({ id }) => services.splits.refundCandidates(id),
    'transactions:linkRefund': (input) => services.splits.linkRefund(input),
    'adjustments:list': (range) => services.adjustments.list(range),
    'adjustments:save': (input) => services.adjustments.save(input),
    'adjustments:grossUpFees': (input) => services.adjustments.grossUpFees(input),
    'adjustments:delete': ({ id }) => services.adjustments.delete(id),
    'reports:profit': (q) => services.profit.profit(q),
    'reports:lines': ({ filter, ...scope }) => services.exports.reportLines(scope, filter),
    'exports:workbook': async (scope) => {
      const path = await host.chooseSavePath('Save accounts workbook', services.exports.defaultFileName(scope, 'accounts', 'xlsx'), [{ name: 'Excel workbook', extensions: ['xlsx'] }])
      if (path) await services.exports.writeWorkbook(scope, path)
      return saved(path)
    },
    'exports:csv': async ({ kind, ...scope }) => {
      const what = kind === 'ledger' ? 'ledger lines' : 'profit and loss'
      const path = await host.chooseSavePath('Save CSV', services.exports.defaultFileName(scope, what, 'csv'), [{ name: 'CSV', extensions: ['csv'] }])
      if (path) services.exports.writeCsv(scope, kind, path)
      return saved(path)
    },
    'exports:revealLast': () => {
      if (!lastExport) throw new AppError('NOT_FOUND', 'Nothing has been exported yet')
      host.showInFolder(lastExport)
    },
    'backup:create': async () => {
      const name = `R3N Ledger backup ${new Date().toISOString().slice(0, 10)}.r3nbackup`
      const path = await host.chooseSavePath('Save backup', name, [{ name: 'R3N Ledger backup', extensions: ['r3nbackup'] }])
      if (path) await services.backups.backup(path)
      return saved(path)
    },
    'backup:chooseRestore': async () => {
      const path = await host.chooseOpenPath('Choose a backup to restore', [
        { name: 'R3N Ledger backup', extensions: ['r3nbackup', 'sqlite'] },
        { name: 'All files', extensions: ['*'] }
      ])
      return path ? services.backups.inspect(path) : null
    },
    'backup:restore': async ({ token }) => {
      const result = await services.backups.restore(token)
      setTimeout(() => host.relaunch(), 300)
      return result
    },
    'rules:list': () => services.rules.list(),
    'rules:save': (draft) => services.rules.save(draft),
    'rules:delete': ({ id }) => services.rules.delete(id),
    'rules:setEnabled': ({ id, enabled }) => services.rules.setEnabled(id, enabled),
    'rules:reorder': ({ ids }) => services.rules.reorder(ids),
    'rules:preview': ({ rule, scope }) => services.rules.preview(rule, scope),
    'rules:apply': (input) => services.rules.apply(input),
    'review:groups': (input) => services.review.groups(input),
    'review:applyGroup': (input) => services.review.applyGroup(input),
    'merchants:list': () => repos.merchants.list(),
    'merchants:rename': ({ id, name }) => {
      if (!repos.merchants.rename(id, name)) throw new AppError('NOT_FOUND', `Merchant ${id} was not found`)
    }
  }
}
