import { writeFileSync } from 'node:fs'
import type { CsvExportKind, ReportLineFilter, ReportLinesResult } from '@shared/accounts'
import { taxYearForDate, taxYearLabel, taxYearRange } from '@shared/taxYear'
import { calculateProfit, classifyLines, selectReportLines } from '../accounts/profit'
import { categoryPaths, type ExportData } from '../exports/exportData'
import { ledgerCsv, profitAndLossCsv } from '../exports/csv'
import { buildWorkbook } from '../exports/workbook'
import type { AccountRepository } from '../repositories/accountRepository'
import type { BusinessRepository } from '../repositories/businessRepository'
import type { CategoryRepository } from '../repositories/categoryRepository'
import type { LedgerRepository } from '../repositories/ledgerRepository'

export interface ExportScope {
  start: string
  end: string
  businessId: number | null
}

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** "Tax year 2025/26 (6 April 2025 to 5 April 2026)" or "1 January 2026 to 31 March 2026". */
export function periodLabel(start: string, end: string): string {
  const year = taxYearForDate(start)
  const exact = taxYearRange(year)
  const dates = `${longDate(start)} to ${longDate(end)}`
  return exact.start === start && exact.end === end ? `Tax year ${taxYearLabel(year)} (${dates})` : dates
}

/** Reports, drill-downs and file exports: all built from the same classified ledger lines. */
export function createExportService(deps: {
  ledger: LedgerRepository
  categories: CategoryRepository
  businesses: BusinessRepository
  accounts: AccountRepository
}) {
  function gather(scope: ExportScope, generatedAt = new Date()): ExportData {
    const categories = deps.categories.list()
    const rawLines = deps.ledger.lines(scope)
    const paths = categoryPaths(categories)
    const businesses = new Map(deps.businesses.list().map((b) => [b.id, b.name]))
    const accounts = new Map(deps.accounts.list().map((a) => [a.id, a.name]))
    return {
      title: 'R3N Ledger',
      periodLabel: periodLabel(scope.start, scope.end),
      businessLabel: scope.businessId === null ? 'All businesses' : (businesses.get(scope.businessId) ?? `Business #${scope.businessId}`),
      generatedAt,
      pl: calculateProfit(rawLines, categories, scope),
      lines: classifyLines(rawLines, categories, scope),
      categoryPath: (id) => (id === null ? '' : (paths.get(id) ?? `#${id}`)),
      businessName: (id) => (id === null ? '' : (businesses.get(id) ?? `#${id}`)),
      accountName: (id) => (id === null ? '' : (accounts.get(id) ?? `#${id}`))
    }
  }

  /** A filesystem-friendly default name, e.g. "R3N Ledger accounts 2025-26.xlsx". */
  function defaultFileName(scope: ExportScope, what: string, extension: string): string {
    const year = taxYearForDate(scope.start)
    const exact = taxYearRange(year)
    const period = exact.start === scope.start && exact.end === scope.end ? taxYearLabel(year).replace('/', '-') : `${scope.start} to ${scope.end}`
    const business = scope.businessId === null ? '' : ` ${deps.businesses.get(scope.businessId)?.name ?? ''}`
    return `R3N Ledger ${what}${business} ${period}.${extension}`.replace(/[<>:"/\\|?*]+/g, '-').replace(/\s+/g, ' ')
  }

  return {
    gather,
    defaultFileName,
    reportLines(scope: ExportScope, filter: ReportLineFilter): ReportLinesResult {
      return selectReportLines(deps.ledger.lines(scope), deps.categories.list(), scope, filter)
    },
    async workbookBuffer(scope: ExportScope): Promise<Buffer> {
      return Buffer.from(await buildWorkbook(gather(scope)).xlsx.writeBuffer())
    },
    csv(scope: ExportScope, kind: CsvExportKind): string {
      const data = gather(scope)
      return kind === 'ledger' ? ledgerCsv(data) : profitAndLossCsv(data)
    },
    async writeWorkbook(scope: ExportScope, path: string): Promise<void> {
      writeFileSync(path, await this.workbookBuffer(scope))
    },
    writeCsv(scope: ExportScope, kind: CsvExportKind, path: string): void {
      writeFileSync(path, this.csv(scope, kind), 'utf8')
    }
  }
}

export type ExportService = ReturnType<typeof createExportService>
