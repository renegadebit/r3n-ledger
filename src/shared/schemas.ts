/**
 * Zod schemas for data crossing the IPC boundary. The main process validates
 * every request against these before touching the database.
 */
import { z } from 'zod'
import { isIsoDate } from './dates'
import { ACCOUNT_TYPES } from './domain'

export const isoDateSchema = z.string().refine(isIsoDate, { message: 'Expected a valid date (YYYY-MM-DD)' })
export const idSchema = z.number().int().positive()
export const minorSchema = z.number().int().refine(Number.isSafeInteger, { message: 'Amount out of range' })
export const basisPointsSchema = z.number().int().min(0).max(10_000)
export const currencySchema = z.literal('GBP')

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null))

export const dateRangeSchema = z
  .object({ start: isoDateSchema, end: isoDateSchema })
  .refine((r) => r.start <= r.end, { message: 'Start date must not be after end date' })

export const settingsUpdateSchema = z
  .object({
    checkForUpdates: z.boolean(),
    theme: z.enum(['light', 'dark', 'system']),
    sidebarCollapsed: z.boolean(),
    selectedTaxYear: z.number().int().min(2000).max(2100),
    baseCurrency: currencySchema
  })
  .partial()
  .strict()

export const businessSaveSchema = z
  .object({
    id: idSchema.optional(),
    name: z.string().trim().min(1, 'Name is required').max(120),
    description: optionalText(1000),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().default(0)
  })
  .strict()

export const accountSaveSchema = z
  .object({
    id: idSchema.optional(),
    name: z.string().trim().min(1, 'Name is required').max(120),
    institution: optionalText(120),
    accountType: z.enum(ACCOUNT_TYPES),
    currency: currencySchema.default('GBP'),
    accountIdentifier: optionalText(60),
    defaultBusinessId: idSchema.nullish().transform((v) => v ?? null),
    defaultImportProfileId: idSchema.nullish().transform((v) => v ?? null),
    openingBalanceMinor: minorSchema.default(0),
    openingBalanceDate: isoDateSchema.nullish().transform((v) => v ?? null),
    isActive: z.boolean().default(true),
    notes: optionalText(4000)
  })
  .strict()

export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>
export type BusinessSaveInput = z.input<typeof businessSaveSchema>
export type AccountSaveInput = z.input<typeof accountSaveSchema>

// ---------------------------------------------------------------- Phase 2

import { GROUP_BY_OPTIONS, TREATMENTS, CATEGORISATION_STATUSES } from './domain'
import { importProfileConfigSchema } from './importProfile'

const tokenSchema = z.string().min(8).max(100)

export const importPreviewSchema = z
  .object({
    token: tokenSchema,
    /** Explicit mapping; omitted = auto-detect a profile from the headers. */
    config: importProfileConfigSchema.optional(),
    accountId: idSchema.optional()
  })
  .strict()

export const importCommitSchema = z
  .object({
    token: tokenSchema,
    accountId: idSchema,
    config: importProfileConfigSchema,
    profileId: idSchema.nullish().transform((v) => v ?? null),
    /** Save this mapping as a new named profile. */
    saveProfileAs: z.string().trim().min(1).max(120).nullish().transform((v) => v ?? null)
  })
  .strict()

export const importRollbackSchema = z.object({ importId: idSchema, force: z.boolean().default(false) }).strict()

export const transactionQuerySchema = z
  .object({
    start: isoDateSchema.optional(),
    end: isoDateSchema.optional(),
    search: z.string().trim().max(200).optional(),
    accountId: idSchema.optional(),
    businessId: idSchema.optional(),
    noBusiness: z.boolean().optional(),
    categoryId: idSchema.optional(),
    /** Include descendants of categoryId. */
    includeSubcategories: z.boolean().default(true),
    noCategory: z.boolean().optional(),
    merchant: z.string().max(200).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    status: z.enum(CATEGORISATION_STATUSES).optional(),
    treatment: z.enum(TREATMENTS).optional(),
    direction: z.enum(['in', 'out']).optional(),
    importId: idSchema.optional(),
    /** Uncategorised or flagged (the review queue's definition). */
    needsReview: z.boolean().optional(),
    /** Only split transactions. */
    split: z.boolean().optional(),
    sortBy: z.enum(['date', 'amount', 'description', 'counterparty', 'account', 'category', 'business', 'status']).default('date'),
    sortDir: z.enum(['asc', 'desc']).default('desc'),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(10).max(5000).default(100)
  })
  .strict()

export const transactionGroupsSchema = z
  .object({ query: transactionQuerySchema, groupBy: z.enum(GROUP_BY_OPTIONS) })
  .strict()

export const transactionPatchSchema = z
  .object({
    businessId: idSchema.nullable(),
    categoryId: idSchema.nullable(),
    merchantId: idSchema.nullable(),
    allowableBp: basisPointsSchema.nullable(),
    treatment: z.enum(TREATMENTS),
    status: z.enum(CATEGORISATION_STATUSES),
    notes: optionalText(4000)
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to update' })

export const transactionUpdateSchema = z
  .object({
    ids: z.array(idSchema).min(1).max(50_000),
    patch: transactionPatchSchema,
    /** Manual edits mark transactions reviewed unless status is set explicitly. */
    markReviewed: z.boolean().default(true)
  })
  .strict()

export const manualTransactionSchema = z
  .object({
    accountId: idSchema,
    date: isoDateSchema,
    amountMinor: minorSchema.refine((v) => v !== 0, { message: 'Amount must not be zero' }),
    description: z.string().trim().min(1, 'Description is required').max(500),
    reference: optionalText(200),
    businessId: idSchema.nullish().transform((v) => v ?? null),
    categoryId: idSchema.nullish().transform((v) => v ?? null),
    treatment: z.enum(TREATMENTS).default('normal'),
    notes: optionalText(4000)
  })
  .strict()

export const idsSchema = z.object({ ids: z.array(idSchema).min(1).max(50_000) }).strict()

export const importProfileSaveSchema = z
  .object({
    id: idSchema.optional(),
    name: z.string().trim().min(1).max(120),
    institution: optionalText(120),
    fileType: z.enum(['csv', 'xlsx']),
    config: importProfileConfigSchema
  })
  .strict()

export type TransactionQuery = z.input<typeof transactionQuerySchema>
export type TransactionPatch = z.output<typeof transactionPatchSchema>

// ---------------------------------------------------------------- Phase 3

export const reviewGroupsSchema = z
  .object({ start: isoDateSchema.optional(), end: isoDateSchema.optional(), accountId: idSchema.optional() })
  .strict()

export const reviewApplySchema = z
  .object({
    merchantKey: z.string().min(1).max(500),
    start: isoDateSchema.optional(),
    end: isoDateSchema.optional(),
    accountId: idSchema.optional(),
    /** Normalised merchant name; defaults to the key. */
    merchantName: z.string().trim().min(1).max(200).nullish().transform((v) => v ?? null),
    categoryId: idSchema.nullable(),
    businessId: idSchema.nullable(),
    treatment: z.enum(TREATMENTS).default('normal'),
    allowableBp: basisPointsSchema.nullish().transform((v) => v ?? null),
    createRule: z.boolean().default(true),
    /** Restrict the created rule to money in or money out. */
    ruleDirection: z.enum(['in', 'out']).nullish().transform((v) => v ?? null)
  })
  .strict()
  .refine((r) => r.categoryId !== null || r.treatment !== 'normal', {
    message: 'Choose a category, or mark the group as personal, transfer or excluded'
  })

export const idInputSchema = z.object({ id: idSchema }).strict()
export const ruleEnableSchema = z.object({ id: idSchema, enabled: z.boolean() }).strict()
export const ruleReorderSchema = z.object({ ids: z.array(idSchema).min(1).max(10_000) }).strict()
export const merchantRenameSchema = z.object({ id: idSchema, name: z.string().trim().min(1).max(200) }).strict()
