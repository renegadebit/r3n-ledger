/**
 * Domain types and enumerations shared by the main process and renderer.
 * Database rows are mapped to these camelCase shapes by the repositories.
 */
import type { IsoDate } from './dates'
import type { CurrencyCode } from './money'
import type { Allocation, TransactionRef } from './accounts'

export const ACCOUNT_TYPES = ['current', 'savings', 'credit_card', 'cash', 'payment_processor', 'loan', 'other'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  current: 'Current account',
  savings: 'Savings',
  credit_card: 'Credit card',
  cash: 'Cash',
  payment_processor: 'Payment processor',
  loan: 'Loan',
  other: 'Other'
}

/** What a category represents. Only income/expense count towards profit. */
export const CATEGORY_KINDS = ['income', 'expense', 'non_business'] as const
export type CategoryKind = (typeof CATEGORY_KINDS)[number]

/**
 * How a transaction is treated in profit calculations. Everything except `normal`
 * stays visible in the ledger but is excluded from profit totals.
 */
export const TREATMENTS = ['normal', 'personal', 'transfer', 'excluded'] as const
export type Treatment = (typeof TREATMENTS)[number]

export const TREATMENT_LABELS: Record<Treatment, string> = {
  normal: 'Business',
  personal: 'Personal',
  transfer: 'Internal transfer',
  excluded: 'Excluded'
}

/** Categorisation status. `reviewed` transactions are never overwritten by rules silently. */
export const CATEGORISATION_STATUSES = ['uncategorised', 'auto', 'flagged', 'reviewed'] as const
export type CategorisationStatus = (typeof CATEGORISATION_STATUSES)[number]

export const TRANSACTION_SOURCES = ['import', 'manual'] as const
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number]

export interface Business {
  id: number
  name: string
  description: string | null
  isActive: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface Account {
  id: number
  name: string
  institution: string | null
  accountType: AccountType
  currency: CurrencyCode
  accountIdentifier: string | null
  defaultBusinessId: number | null
  defaultImportProfileId: number | null
  openingBalanceMinor: number
  openingBalanceDate: IsoDate | null
  isActive: boolean
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface Category {
  id: number
  parentId: number | null
  name: string
  kind: CategoryKind
  saCategory: string | null
  /** Default allowable percentage in basis points (10000 = 100%). */
  defaultAllowableBp: number
  description: string | null
  isActive: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface ImportProfile {
  id: number
  name: string
  institution: string | null
  fileType: 'csv' | 'xlsx'
  isBuiltin: boolean
  config: unknown
  createdAt: string
  updatedAt: string
}

export type ThemePreference = 'light' | 'dark' | 'system'

export interface AppSettings {
  checkForUpdates: boolean
  theme: ThemePreference
  sidebarCollapsed: boolean
  /** Selected tax year, identified by its starting calendar year. */
  selectedTaxYear: number
  baseCurrency: CurrencyCode
  /** When the last backup was made (ISO timestamp), maintained by the app. */
  lastBackupAt: string | null
}

export interface AppInfo {
  appName: string
  version: string
  electronVersion: string
  platform: string
  databasePath: string
  userDataPath: string
  schemaVersion: number
  latestSchemaVersion: number
}

export interface OverviewSummary {
  range: { start: IsoDate; end: IsoDate }
  transactionCount: number
  uncategorisedCount: number
  flaggedCount: number
  businessIncomeMinor: number
  businessExpenditureMinor: number
  excludedCount: number
  accountCount: number
  ruleCount: number
  lastImportAt: string | null
}

export interface Transaction {
  id: number
  accountId: number
  importId: number | null
  source: TransactionSource
  date: IsoDate
  amountMinor: number
  currency: CurrencyCode
  balanceMinor: number | null
  originalDescription: string
  reference: string | null
  counterparty: string | null
  transactionType: string | null
  bankCategory: string | null
  merchantId: number | null
  merchantName: string | null
  businessId: number | null
  categoryId: number | null
  /** Explicit allowable % in basis points; null means "use the category default". */
  allowableBp: number | null
  /** The allowable % actually applied (explicit, else category default, else 100%). */
  effectiveAllowableBp: number
  treatment: Treatment
  status: CategorisationStatus
  categorisedByRuleId: number | null
  /** The transaction this one refunds, if linked. */
  refundOfId: number | null
  /** Number of split parts; 0 = not split. When split, the parts replace this row's categorisation. */
  allocationCount: number
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface TransactionTotals {
  count: number
  inMinor: number
  outMinor: number
}

export interface TransactionPage {
  rows: Transaction[]
  total: number
  page: number
  pageSize: number
  totals: TransactionTotals
}

export const GROUP_BY_OPTIONS = ['merchant', 'category', 'month', 'business', 'account'] as const
export type GroupBy = (typeof GROUP_BY_OPTIONS)[number]

export interface TransactionGroup {
  /** Value to filter on to drill into this group (null = "none"). */
  key: string | number | null
  label: string
  count: number
  inMinor: number
  outMinor: number
}

export interface ImportRecord {
  id: number
  accountId: number
  accountName: string
  profileId: number | null
  fileName: string
  status: 'completed' | 'rolled_back'
  rowCount: number
  importedCount: number
  duplicateCount: number
  skippedCount: number
  dateFrom: IsoDate | null
  dateTo: IsoDate | null
  createdAt: string
  rolledBackAt: string | null
  /** Transactions from this import that were manually reviewed since. */
  reviewedCount: number
}

export interface ChosenFile {
  token: string
  fileName: string
  fileType: 'csv' | 'xlsx'
  size: number
}

export interface ParsedImportRow {
  rowNumber: number
  date: IsoDate
  amountMinor: number
  balanceMinor: number | null
  description: string
  reference: string | null
  counterparty: string | null
  transactionType: string | null
  bankCategory: string | null
  notes: string | null
  /** Set in previews when an account is chosen: this row already exists. */
  duplicate?: boolean
}

export interface ImportRowError {
  rowNumber: number
  message: string
}

export interface ImportPreview {
  file: ChosenFile
  headers: string[]
  sampleRows: string[][]
  dataRowCount: number
  detectedProfileId: number | null
  config: unknown
  detectedDateFormat: string | null
  dateFormatAmbiguous: boolean
  rows: ParsedImportRow[]
  validCount: number
  errors: ImportRowError[]
  errorCount: number
  dateFrom: IsoDate | null
  dateTo: IsoDate | null
  inMinor: number
  outMinor: number
  duplicateCount: number | null
}

export interface ImportResult {
  importId: number
  /** Transactions categorised automatically by rules after import. */
  autoCategorisedCount: number
  rowCount: number
  importedCount: number
  duplicateCount: number
  skippedCount: number
  dateFrom: IsoDate | null
  dateTo: IsoDate | null
}

export interface ReviewGroup {
  /** Merchant key: normalised name, else counterparty, else description. */
  key: string
  count: number
  inMinor: number
  outMinor: number
  flaggedCount: number
  firstDate: IsoDate
  lastDate: IsoDate
  types: string[]
  /** Most common previous decision for this merchant, if any. */
  suggestion: { categoryId: number | null; businessId: number | null; treatment: Treatment; count: number } | null
}

export interface TransactionHistoryEntry {
  id: number
  createdAt: string
  action: string
  source: 'user' | 'rule' | 'import' | 'system'
  ruleId: number | null
  changes: Record<string, unknown> | null
}

export interface TransactionDetail {
  transaction: Transaction
  raw: Record<string, string> | null
  importFileName: string | null
  history: TransactionHistoryEntry[]
  allocations: Allocation[]
  refundOf: TransactionRef | null
  refunds: TransactionRef[]
}

export interface MerchantSummary {
  id: number
  name: string
  aliases: string[]
  transactionCount: number
}
