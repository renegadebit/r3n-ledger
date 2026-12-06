import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { Db } from '../db/connection'
import type { ChosenFile, ImportPreview, ImportResult, ParsedImportRow } from '@shared/domain'
import { importProfileConfigSchema, type ImportProfileConfig } from '@shared/importProfile'
import type { importCommitSchema, importPreviewSchema } from '@shared/schemas'
import type { z } from 'zod'
import { AppError, notFound } from '../errors'
import { assignDedupeSeq, detectProfile, normaliseTable, tableHeaders, type NormaliseResult } from '../import/normalise'
import { cellText, readCsv, readXlsx, type RawTable } from '../import/tabular'
import type { AccountRepository } from '../repositories/accountRepository'
import type { ImportProfileRepository } from '../repositories/importProfileRepository'
import type { ImportRepository } from '../repositories/importRepository'
import type { MerchantRepository } from '../repositories/merchantRepository'
import type { TransactionRepository } from '../repositories/transactionRepository'
import type { AuditService } from './auditService'

const MAX_FILE_BYTES = 50 * 1024 * 1024
const PREVIEW_ROWS = 200

interface RegisteredFile extends ChosenFile {
  path: string
  bytes?: Buffer
  table?: RawTable
}

function toPreviewRow(r: ParsedImportRow & { raw?: unknown; dedupeKey?: string; dedupeSeq?: number }): ParsedImportRow {
  const { raw: _raw, dedupeKey: _k, dedupeSeq: _s, ...row } = r
  return row
}

/** Best-effort mapping for an unknown file, from common header names. */
export function guessConfig(headers: string[]): ImportProfileConfig {
  const find = (re: RegExp, exclude?: RegExp) => headers.find((h) => re.test(h) && !(exclude && exclude.test(h)))
  const amount = find(/^(amount|value|amount \(.*\))$/i) ?? find(/amount/i)
  const debit = find(/debit|paid out|money out|withdrawal/i)
  const credit = find(/credit|paid in|money in|deposit/i)
  const description = find(/description|details|narrative|memo|counter ?party|payee|merchant|name/i)
  return importProfileConfigSchema.parse({
    headerRow: 1,
    dateColumn: find(/date/i) ?? headers[0] ?? 'Date',
    dateFormat: 'auto',
    amountMode: amount || !(debit && credit) ? 'signed' : 'debit_credit',
    amountColumn: amount,
    debitColumn: amount ? undefined : debit,
    creditColumn: amount ? undefined : credit,
    descriptionColumns: [description ?? headers[1] ?? 'Description'],
    referenceColumn: find(/reference|^ref/i),
    counterpartyColumn: find(/counter ?party|payee|merchant/i),
    typeColumn: find(/type/i),
    balanceColumn: find(/balance/i),
    bankCategoryColumn: find(/category/i)
  })
}

export function createImportService(
  db: Db,
  deps: {
    imports: ImportRepository
    transactions: TransactionRepository
    accounts: AccountRepository
    profiles: ImportProfileRepository
    merchants: MerchantRepository
    audit: AuditService
    /** Called inside the import's database transaction with the new transaction ids. */
    afterImport?: (ids: number[]) => number
  }
) {
  const files = new Map<string, RegisteredFile>()

  function registerFile(path: string): ChosenFile {
    const ext = extname(path).toLowerCase()
    const fileType = ext === '.csv' || ext === '.txt' ? 'csv' : ext === '.xlsx' ? 'xlsx' : null
    if (!fileType) throw new AppError('VALIDATION', 'Choose a .csv or .xlsx file (older .xls files must be re-saved as .xlsx)')
    const size = statSync(path).size
    if (size > MAX_FILE_BYTES) throw new AppError('VALIDATION', 'File is larger than 50 MB')
    const file: RegisteredFile = { token: randomUUID(), fileName: basename(path), fileType, size, path }
    files.set(file.token, file)
    const { path: _p, ...chosen } = file
    return chosen
  }

  async function loadTable(token: string): Promise<RegisteredFile & { table: RawTable; bytes: Buffer }> {
    const file = files.get(token)
    if (!file) throw new AppError('NOT_FOUND', 'The selected file is no longer available. Please choose it again.')
    if (!file.table || !file.bytes) {
      const bytes = readFileSync(file.path)
      file.bytes = bytes
      try {
        file.table = file.fileType === 'csv' ? readCsv(bytes.toString('utf8')) : await readXlsx(bytes)
      } catch (err) {
        throw new AppError('VALIDATION', `Could not read ${file.fileName}: ${err instanceof Error ? err.message : String(err)}`)
      }
      if (file.table.rows.length === 0) throw new AppError('VALIDATION', 'The file is empty')
    }
    return file as RegisteredFile & { table: RawTable; bytes: Buffer }
  }

  function profileCandidates(fileType: 'csv' | 'xlsx') {
    return deps.profiles
      .list()
      .filter((p) => p.fileType === fileType)
      .flatMap((p) => {
        const parsed = importProfileConfigSchema.safeParse(p.config)
        return parsed.success ? [{ id: p.id, config: parsed.data }] : []
      })
  }

  function markDuplicates(accountId: number, result: NormaliseResult) {
    return assignDedupeSeq(result.rows).map((r) => ({ ...r, duplicate: deps.transactions.exists(accountId, r.dedupeKey, r.dedupeSeq) }))
  }

  async function preview(input: z.output<typeof importPreviewSchema>): Promise<ImportPreview> {
    const file = await loadTable(input.token)
    let config = input.config
    let detectedProfileId: number | null = null
    if (!config) {
      const headers = tableHeaders(file.table, 1)
      const detected = detectProfile(headers, profileCandidates(file.fileType))
      detectedProfileId = detected?.id ?? null
      config = detected?.config ?? guessConfig(headers)
    }
    const result = normaliseTable(file.table, config)
    const rows = input.accountId ? markDuplicates(input.accountId, result) : result.rows.map((r) => ({ ...r, duplicate: undefined }))
    const duplicateCount = input.accountId ? rows.filter((r) => r.duplicate).length : null
    const dates = result.rows.map((r) => r.date).sort()
    const { path: _p, table: _t, bytes: _b, ...chosen } = file

    return {
      file: chosen,
      headers: result.headers,
      sampleRows: file.table.rows.slice(config.headerRow, config.headerRow + 10).map((r) => r.map(cellText)),
      dataRowCount: result.dataRowCount,
      detectedProfileId,
      config,
      detectedDateFormat: result.dateFormat,
      dateFormatAmbiguous: result.dateFormatAmbiguous,
      rows: rows.slice(0, PREVIEW_ROWS).map(toPreviewRow),
      validCount: result.rows.length,
      errors: result.errors.slice(0, 100),
      errorCount: result.errors.length,
      dateFrom: dates[0] ?? null,
      dateTo: dates[dates.length - 1] ?? null,
      inMinor: result.rows.reduce((s, r) => s + (r.amountMinor > 0 ? r.amountMinor : 0), 0),
      outMinor: result.rows.reduce((s, r) => s + (r.amountMinor < 0 ? -r.amountMinor : 0), 0),
      duplicateCount
    }
  }

  async function commit(input: z.output<typeof importCommitSchema>): Promise<ImportResult> {
    const file = await loadTable(input.token)
    const account = deps.accounts.get(input.accountId)
    if (!account) throw notFound('Account', input.accountId)
    if (input.profileId && !deps.profiles.get(input.profileId)) throw notFound('Import profile', input.profileId)

    const result = normaliseTable(file.table, input.config)
    if (result.rows.length === 0) {
      throw new AppError('VALIDATION', result.errors[0]?.message ?? 'No valid transactions found in the file')
    }
    const rows = assignDedupeSeq(result.rows)
    const fileHash = createHash('sha256').update(file.bytes).digest('hex')

    const run = db.transaction((): ImportResult => {
      let profileId = input.profileId
      if (input.saveProfileAs) {
        profileId = deps.profiles.insert({ name: input.saveProfileAs, institution: account.institution, fileType: file.fileType, config: input.config })
      }
      const importId = deps.imports.insert({
        accountId: account.id,
        profileId,
        fileName: file.fileName,
        fileHash,
        fileSize: file.size,
        options: JSON.stringify(input.config)
      })

      let imported = 0
      let duplicates = 0
      const newIds: number[] = []
      for (const r of rows) {
        const id = deps.transactions.insert({
          accountId: account.id,
          importId,
          importRow: r.rowNumber,
          source: 'import',
          date: r.date,
          amountMinor: r.amountMinor,
          currency: account.currency,
          balanceMinor: r.balanceMinor,
          originalDescription: r.description,
          reference: r.reference,
          counterparty: r.counterparty,
          transactionType: r.transactionType,
          bankCategory: r.bankCategory,
          businessId: account.defaultBusinessId,
          categoryId: null,
          // Known merchants are recognised from aliases before any rule runs.
          merchantId: deps.merchants.resolveAlias(r.counterparty) ?? deps.merchants.resolveAlias(r.description),
          treatment: 'normal',
          status: 'uncategorised',
          notes: r.notes,
          rawData: JSON.stringify(r.raw),
          dedupeKey: r.dedupeKey,
          dedupeSeq: r.dedupeSeq
        })
        if (id === null) duplicates++
        else {
          imported++
          newIds.push(id)
        }
      }
      const autoCategorisedCount = deps.afterImport ? deps.afterImport(newIds) : 0

      const dates = rows.map((r) => r.date).sort()
      const summary = {
        rowCount: result.dataRowCount,
        importedCount: imported,
        duplicateCount: duplicates,
        skippedCount: result.errors.length,
        dateFrom: dates[0] ?? null,
        dateTo: dates[dates.length - 1] ?? null
      }
      deps.imports.finish(importId, summary)
      if (profileId && account.defaultImportProfileId === null) {
        db.prepare(`UPDATE accounts SET default_import_profile_id = ? WHERE id = ?`).run(profileId, account.id)
      }
      deps.audit.record({ entityType: 'import', entityId: importId, action: 'import', source: 'import', changes: { file: file.fileName, ...summary } })
      return { importId, autoCategorisedCount, ...summary }
    })

    const outcome = run()
    files.delete(input.token)
    return outcome
  }

  /**
   * Remove every transaction created by an import. Refuses (unless forced) when some
   * of them have since been manually reviewed, so work is never discarded silently.
   */
  function rollback(importId: number, force: boolean): { deletedCount: number } {
    return db.transaction(() => {
      const record = deps.imports.get(importId)
      if (!record) throw notFound('Import', importId)
      if (record.status === 'rolled_back') throw new AppError('CONFLICT', 'This import has already been rolled back')
      if (record.reviewedCount > 0 && !force) {
        throw new AppError(
          'CONFLICT',
          `${record.reviewedCount} transaction(s) from this import have been manually reviewed. Rolling back will discard that work.`,
          { reviewedCount: record.reviewedCount }
        )
      }
      const ids = deps.imports.transactionIds(importId)
      const deletedCount = deps.transactions.deleteMany(ids)
      deps.imports.markRolledBack(importId)
      deps.audit.record({ entityType: 'import', entityId: importId, action: 'rollback', changes: { deletedCount, forced: force } })
      return { deletedCount }
    })()
  }

  return { registerFile, preview, commit, rollback, list: () => deps.imports.list() }
}

export type ImportService = ReturnType<typeof createImportService>
