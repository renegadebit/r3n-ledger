/**
 * Phase 4: categories editing, splits (allocations), refunds, adjustments and the
 * cash-basis profit calculation. Types and IPC schemas shared by main and renderer.
 *
 * R3N Ledger helps prepare figures; it does not provide tax advice.
 */
import { z } from 'zod'
import type { IsoDate } from './dates'
import { CATEGORY_KINDS, TREATMENTS, type Treatment } from './domain'
import { basisPointsSchema, idSchema, isoDateSchema, minorSchema } from './schemas'
import { SA_CATEGORY_BY_CODE } from './selfAssessment'

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null))
const nullableId = idSchema.nullish().transform((v) => v ?? null)

// ---------------------------------------------------------------- categories

export const categorySaveSchema = z
  .object({
    id: idSchema.optional(),
    parentId: nullableId,
    name: z.string().trim().min(1, 'Name is required').max(120),
    kind: z.enum(CATEGORY_KINDS),
    saCategory: z.string().max(60).nullish().transform((v) => v || null),
    defaultAllowableBp: basisPointsSchema.default(10_000),
    description: optionalText(1000),
    isActive: z.boolean().default(true)
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.saCategory === null) return
    const sa = SA_CATEGORY_BY_CODE.get(c.saCategory)
    if (!sa) ctx.addIssue({ code: 'custom', path: ['saCategory'], message: 'Unknown Self Assessment line' })
    else if (c.kind === 'non_business') ctx.addIssue({ code: 'custom', path: ['saCategory'], message: 'Non-business categories are not reported on Self Assessment' })
    else if (sa.section !== c.kind) ctx.addIssue({ code: 'custom', path: ['saCategory'], message: `“${sa.label}” is an ${sa.section} line, but this is an ${c.kind} category` })
  })
export type CategorySaveInput = z.input<typeof categorySaveSchema>

/** How many records use each category (for the Categories screen and safe deletion). */
export interface CategoryUsage {
  categoryId: number
  transactions: number
  allocations: number
  adjustments: number
  rules: number
}

// ---------------------------------------------------------------- allocations (splits)

/** One part of a split transaction. Amounts carry the transaction's sign. */
export interface Allocation {
  id: number
  transactionId: number
  amountMinor: number
  businessId: number | null
  categoryId: number | null
  allowableBp: number | null
  treatment: Treatment
  notes: string | null
}

export const allocationInputSchema = z
  .object({
    amountMinor: minorSchema.refine((v) => v !== 0, { message: 'Each part needs an amount' }),
    businessId: nullableId,
    categoryId: nullableId,
    allowableBp: basisPointsSchema.nullish().transform((v) => v ?? null),
    treatment: z.enum(TREATMENTS).default('normal'),
    notes: optionalText(1000)
  })
  .strict()
  .refine((a) => a.treatment !== 'normal' || a.categoryId !== null, {
    message: 'Business parts of a split need a category',
    path: ['categoryId']
  })
export type AllocationInput = z.input<typeof allocationInputSchema>

export const allocationsSetSchema = z
  .object({
    transactionId: idSchema,
    /** Empty = remove the split. Otherwise at least two parts summing to the transaction amount. */
    allocations: z.array(allocationInputSchema).max(50)
  })
  .strict()
  .refine((s) => s.allocations.length !== 1, { message: 'A split needs at least two parts', path: ['allocations'] })

// ---------------------------------------------------------------- refunds

export const refundLinkSchema = z
  .object({
    id: idSchema,
    /** null = unlink. */
    refundOfId: idSchema.nullable(),
    /** Copy the original's business, category, allowable % and treatment (and split). */
    copyCategorisation: z.boolean().default(true)
  })
  .strict()
  .refine((r) => r.id !== r.refundOfId, { message: 'A transaction cannot be a refund of itself' })

export interface RefundCandidate {
  id: number
  date: IsoDate
  amountMinor: number
  description: string
  merchant: string
  categoryId: number | null
  /** The amount matches the refund exactly. */
  exactAmount: boolean
}

/** A brief reference to another transaction. */
export interface TransactionRef {
  id: number
  date: IsoDate
  amountMinor: number
  description: string
}

// ---------------------------------------------------------------- adjustments

export const ADJUSTMENT_KINDS = ['gross_sales', 'processing_fee', 'cash_income', 'cash_expense', 'correction', 'other'] as const
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number]

export const ADJUSTMENT_KIND_LABELS: Record<AdjustmentKind, string> = {
  gross_sales: 'Gross sales',
  processing_fee: 'Processing fee',
  cash_income: 'Cash income',
  cash_expense: 'Cash expense',
  correction: 'Correction',
  other: 'Other'
}

/** Kinds whose direction is fixed: +1 money in, -1 money out. Others may be either. */
export const ADJUSTMENT_KIND_SIGN: Partial<Record<AdjustmentKind, 1 | -1>> = {
  gross_sales: 1,
  cash_income: 1,
  processing_fee: -1,
  cash_expense: -1
}

export interface Adjustment {
  id: number
  date: IsoDate
  amountMinor: number
  kind: AdjustmentKind
  description: string
  businessId: number | null
  categoryId: number | null
  allowableBp: number | null
  relatedTransactionId: number | null
  groupKey: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export const adjustmentSaveSchema = z
  .object({
    id: idSchema.optional(),
    date: isoDateSchema,
    amountMinor: minorSchema.refine((v) => v !== 0, { message: 'Amount must not be zero' }),
    kind: z.enum(ADJUSTMENT_KINDS),
    description: z.string().trim().min(1, 'Description is required').max(500),
    businessId: nullableId,
    categoryId: idSchema,
    allowableBp: basisPointsSchema.nullish().transform((v) => v ?? null),
    relatedTransactionId: nullableId,
    notes: optionalText(4000)
  })
  .strict()
  .superRefine((a, ctx) => {
    const sign = ADJUSTMENT_KIND_SIGN[a.kind]
    if (sign && Math.sign(a.amountMinor) !== sign) {
      ctx.addIssue({ code: 'custom', path: ['amountMinor'], message: `${ADJUSTMENT_KIND_LABELS[a.kind]} must be money ${sign > 0 ? 'in' : 'out'}` })
    }
  })
export type AdjustmentSaveInput = z.input<typeof adjustmentSaveSchema>

/**
 * Gross up payment-processor fees: payouts arrive net of fees, so record the fees as
 * both sales (income) and an expense. Profit is unchanged; turnover shows the gross.
 */
export const feeGrossUpSchema = z
  .object({
    date: isoDateSchema,
    /** The fees, as a positive amount. */
    feeMinor: minorSchema.refine((v) => v > 0, { message: 'Enter the fees as a positive amount' }),
    description: z.string().trim().min(1).max(500),
    businessId: nullableId,
    incomeCategoryId: idSchema,
    feeCategoryId: idSchema,
    relatedTransactionId: nullableId
  })
  .strict()

export const adjustmentListSchema = z
  .object({ start: isoDateSchema.optional(), end: isoDateSchema.optional() })
  .strict()

// ---------------------------------------------------------------- profit calculation

export const profitQuerySchema = z
  .object({ start: isoDateSchema, end: isoDateSchema, businessId: nullableId })
  .strict()
  .refine((r) => r.start <= r.end, { message: 'Start date must not be after end date' })

export type LedgerLineSource = 'transaction' | 'allocation' | 'adjustment'

/** One amount that counts in the accounts: an unsplit transaction, a split part or an adjustment. */
export interface LedgerLine {
  source: LedgerLineSource
  /** Transaction id, allocation id or adjustment id. */
  sourceId: number
  /** The bank transaction behind the line (null for adjustments). */
  transactionId: number | null
  date: IsoDate
  amountMinor: number
  categoryId: number | null
  businessId: number | null
  /** Explicit allowable %; null = category default. */
  allowableBp: number | null
  treatment: Treatment
  /** Bank account (null for adjustments). */
  accountId: number | null
  description: string
  /** Normalised merchant, else counterparty, else description; null for adjustments. */
  merchant: string | null
  notes: string | null
}

/** Where a line ends up in the accounts. Only income and expense lines count towards profit. */
export const LINE_BUCKETS = ['income', 'expense', 'nonBusiness', 'uncategorised', 'personal', 'transfer', 'excluded'] as const
export type LineBucket = (typeof LINE_BUCKETS)[number]

export const LINE_BUCKET_LABELS: Record<LineBucket, string> = {
  income: 'Business income',
  expense: 'Business expense',
  nonBusiness: 'Non-business category',
  uncategorised: 'Uncategorised',
  personal: 'Personal',
  transfer: 'Internal transfer',
  excluded: 'Excluded'
}

/** A ledger line with the figures it contributes. Totals in reports are exact sums of these. */
export interface ReportLine extends LedgerLine {
  bucket: LineBucket
  /** The category's Self Assessment line (own or inherited); null when unmapped or not counted. */
  saCode: string | null
  /** Allowable % applied (expenses only). */
  effectiveBp: number | null
  /** Counted income (refunds to customers negative). */
  incomeMinor: number
  /** Counted business spending (refunds from suppliers negative). */
  expenseMinor: number
  allowableMinor: number
  disallowableMinor: number
}

/** Which lines make up a report total. All given fields must match. */
export const reportLineFilterSchema = z
  .object({
    bucket: z.enum(LINE_BUCKETS).optional(),
    categoryId: idSchema.optional(),
    /** SA line code; null = income/expense lines not mapped to a line. */
    saCode: z.string().max(60).nullable().optional(),
    merchant: z.string().max(500).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    /** Business id; null = lines with no business. */
    business: idSchema.nullable().optional()
  })
  .strict()
export type ReportLineFilter = z.infer<typeof reportLineFilterSchema>

export const reportLinesSchema = z
  .object({ start: isoDateSchema, end: isoDateSchema, businessId: nullableId, filter: reportLineFilterSchema.default({}) })
  .strict()
  .refine((r) => r.start <= r.end, { message: 'Start date must not be after end date' })

export interface ReportLinesResult {
  lines: ReportLine[]
  totals: { count: number; amountMinor: number; incomeMinor: number; expenseMinor: number; allowableMinor: number; disallowableMinor: number }
}

export interface MerchantTotal {
  merchant: string
  count: number
  totalMinor: number
  allowableMinor: number
}

export interface CategoryTotal {
  categoryId: number
  name: string
  saCategory: string | null
  count: number
  /** Income: money received (refunds negative). Expense: money spent (refunds negative). */
  totalMinor: number
  allowableMinor: number
  disallowableMinor: number
}

export interface SaTotal {
  /** SA line code, or null for categories not mapped to a line. */
  code: string | null
  label: string
  section: 'income' | 'expense'
  totalMinor: number
  allowableMinor: number
  disallowableMinor: number
}

export interface FlowTotal {
  count: number
  inMinor: number
  outMinor: number
}

export interface BusinessProfit {
  businessId: number | null
  incomeMinor: number
  expensesMinor: number
  allowableExpensesMinor: number
  netProfitMinor: number
}

export interface MonthProfit {
  month: string
  incomeMinor: number
  expensesMinor: number
  allowableExpensesMinor: number
  netProfitMinor: number
}

export interface ProfitAndLoss {
  range: { start: IsoDate; end: IsoDate }
  businessId: number | null
  incomeMinor: number
  expensesMinor: number
  allowableExpensesMinor: number
  disallowableExpensesMinor: number
  /** Income less allowable expenses: the cash-basis profit before any tax adjustments. */
  netProfitMinor: number
  /** Income less all business expenses, allowable or not. */
  accountingProfitMinor: number
  incomeByCategory: CategoryTotal[]
  expensesByCategory: CategoryTotal[]
  bySaLine: SaTotal[]
  byBusiness: BusinessProfit[]
  byMonth: MonthProfit[]
  /** Income by payer (merchant); adjustments grouped under "(adjustments)". */
  incomeBySource: MerchantTotal[]
  /** Business spending by supplier (merchant). */
  expensesBySupplier: MerchantTotal[]
  /** Business-treatment lines in non-business categories (drawings, personal income...). */
  nonBusiness: FlowTotal
  /** Personal, transfer and excluded treatments. */
  excluded: Record<Exclude<Treatment, 'normal'>, FlowTotal>
  /** Business-treatment lines with no category: not included in profit. */
  uncategorised: FlowTotal
  lineCounts: Record<LedgerLineSource, number>
}

// ---------------------------------------------------------------- exports and backups

export const exportRequestSchema = z
  .object({ start: isoDateSchema, end: isoDateSchema, businessId: nullableId })
  .strict()
  .refine((r) => r.start <= r.end, { message: 'Start date must not be after end date' })

export const CSV_EXPORTS = ['ledger', 'profitAndLoss'] as const
export type CsvExportKind = (typeof CSV_EXPORTS)[number]
export const csvExportSchema = z
  .object({ start: isoDateSchema, end: isoDateSchema, businessId: nullableId, kind: z.enum(CSV_EXPORTS) })
  .strict()
  .refine((r) => r.start <= r.end, { message: 'Start date must not be after end date' })

/** Result of a save-file action. The renderer never sees full paths. */
export interface SavedFile {
  saved: boolean
  fileName: string | null
}

/** What a backup file contains, shown before restoring it. */
export interface BackupSummary {
  token: string
  fileName: string
  fileSize: number
  modifiedAt: string
  schemaVersion: number
  transactionCount: number
  accountCount: number
  firstDate: IsoDate | null
  lastDate: IsoDate | null
}

export const backupRestoreSchema = z.object({ token: z.string().min(8).max(100) }).strict()
