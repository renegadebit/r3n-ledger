/**
 * Typed IPC contract: for every channel, the Zod schema its input must satisfy
 * and the TypeScript type of its output. The main process registers exactly one
 * handler per channel (enforced by types) and validates input at runtime.
 */
import { z } from 'zod'
import type { UpdateState } from '../updates'
import type {
  Account,
  AppInfo,
  AppSettings,
  Business,
  Category,
  ChosenFile,
  ImportPreview,
  ImportProfile,
  ImportRecord,
  ImportResult,
  MerchantSummary,
  OverviewSummary,
  ReviewGroup,
  Transaction,
  TransactionDetail,
  TransactionGroup,
  TransactionPage
} from '../domain'
import {
  accountSaveSchema,
  businessSaveSchema,
  dateRangeSchema,
  idInputSchema,
  idsSchema,
  merchantRenameSchema,
  reviewApplySchema,
  reviewGroupsSchema,
  ruleEnableSchema,
  ruleReorderSchema,
  importCommitSchema,
  importPreviewSchema,
  importProfileSaveSchema,
  importRollbackSchema,
  manualTransactionSchema,
  settingsUpdateSchema,
  transactionGroupsSchema,
  transactionQuerySchema,
  transactionUpdateSchema
} from '../schemas'
import type { IpcChannel } from './channels'
import {
  adjustmentListSchema,
  adjustmentSaveSchema,
  allocationsSetSchema,
  categorySaveSchema,
  feeGrossUpSchema,
  profitQuerySchema,
  refundLinkSchema,
  reportLinesSchema,
  exportRequestSchema,
  csvExportSchema,
  backupRestoreSchema,
  type BackupSummary,
  type ReportLinesResult,
  type SavedFile,
  type Adjustment,
  type Allocation,
  type CategoryUsage,
  type ProfitAndLoss,
  type RefundCandidate
} from '../accounts'
import { ruleApplySchema, rulePreviewSchema, ruleSaveSchema, type Rule, type RuleApplyResult, type RulePreviewResult } from '../rules'

export interface ChannelDef<I extends z.ZodType, O> {
  input: I
  /** Phantom field carrying the output type; never set at runtime. */
  readonly __output?: O
}

const def =
  <O>() =>
  <I extends z.ZodType>(input: I): ChannelDef<I, O> => ({ input })

const none = z.undefined()

export const ipcContract = {
  'app:getInfo': def<AppInfo>()(none),
  'updates:state': def<UpdateState>()(none),
  'updates:check': def<UpdateState>()(none),
  'updates:download': def<UpdateState>()(none),
  'updates:install': def<UpdateState>()(none),
  'app:openDataFolder': def<void>()(none),
  'app:openLogFolder': def<void>()(none),
  /** The renderer reports unexpected errors here so they reach the log file. */
  'app:logError': def<void>()(
    z.object({ source: z.string().max(100), message: z.string().max(2000), stack: z.string().max(8000).nullable() }).strict()
  ),
  'settings:get': def<AppSettings>()(none),
  'settings:update': def<AppSettings>()(settingsUpdateSchema),
  'overview:summary': def<OverviewSummary>()(dateRangeSchema),
  'businesses:list': def<Business[]>()(none),
  'businesses:save': def<Business>()(businessSaveSchema),
  'accounts:list': def<Account[]>()(none),
  'accounts:save': def<Account>()(accountSaveSchema),
  'categories:list': def<Category[]>()(none),
  'categories:usage': def<CategoryUsage[]>()(none),
  'categories:save': def<Category>()(categorySaveSchema),
  'categories:delete': def<void>()(idInputSchema),
  'importProfiles:list': def<ImportProfile[]>()(none),
  'importProfiles:save': def<ImportProfile>()(importProfileSaveSchema),
  /** Opens a native file dialog; null if cancelled. */
  'imports:chooseFile': def<ChosenFile | null>()(none),
  'imports:preview': def<ImportPreview>()(importPreviewSchema),
  'imports:commit': def<ImportResult>()(importCommitSchema),
  'imports:list': def<ImportRecord[]>()(none),
  'imports:rollback': def<{ deletedCount: number }>()(importRollbackSchema),
  'transactions:list': def<TransactionPage>()(transactionQuerySchema),
  'transactions:ids': def<number[]>()(transactionQuerySchema),
  'transactions:groups': def<TransactionGroup[]>()(transactionGroupsSchema),
  /** skippedSplit: split transactions whose categorisation was left alone (edit their parts instead). */
  'transactions:update': def<{ updated: number; skippedSplit: number }>()(transactionUpdateSchema),
  'transactions:createManual': def<Transaction>()(manualTransactionSchema),
  'transactions:delete': def<{ deleted: number }>()(idsSchema),
  'transactions:detail': def<TransactionDetail>()(idInputSchema),
  'transactions:setSplit': def<Allocation[]>()(allocationsSetSchema),
  'transactions:refundCandidates': def<RefundCandidate[]>()(idInputSchema),
  'transactions:linkRefund': def<Transaction>()(refundLinkSchema),
  'adjustments:list': def<Adjustment[]>()(adjustmentListSchema),
  'adjustments:save': def<Adjustment>()(adjustmentSaveSchema),
  'adjustments:grossUpFees': def<Adjustment[]>()(feeGrossUpSchema),
  'adjustments:delete': def<{ deleted: number }>()(idInputSchema),
  'reports:profit': def<ProfitAndLoss>()(profitQuerySchema),
  /** The ledger lines behind one report total; they always sum to it. */
  'reports:lines': def<ReportLinesResult>()(reportLinesSchema),
  /** Each export opens a native save dialog; saved=false if cancelled. */
  'exports:workbook': def<SavedFile>()(exportRequestSchema),
  'exports:csv': def<SavedFile>()(csvExportSchema),
  'exports:revealLast': def<void>()(none),
  'backup:create': def<SavedFile>()(none),
  /** Opens a native dialog and checks the chosen file; null if cancelled. */
  'backup:chooseRestore': def<BackupSummary | null>()(none),
  /** Replaces the database with the backup and restarts the app. */
  'backup:restore': def<{ safetyFile: string }>()(backupRestoreSchema),
  'rules:list': def<Rule[]>()(none),
  'rules:save': def<Rule>()(ruleSaveSchema),
  'rules:delete': def<void>()(idInputSchema),
  'rules:setEnabled': def<Rule>()(ruleEnableSchema),
  'rules:reorder': def<void>()(ruleReorderSchema),
  'rules:preview': def<RulePreviewResult>()(rulePreviewSchema),
  'rules:apply': def<RuleApplyResult>()(ruleApplySchema),
  'review:groups': def<ReviewGroup[]>()(reviewGroupsSchema),
  'review:applyGroup': def<{ updated: number; ruleId: number | null; merchantId: number }>()(reviewApplySchema),
  'merchants:list': def<MerchantSummary[]>()(none),
  'merchants:rename': def<void>()(merchantRenameSchema)
} satisfies Record<IpcChannel, ChannelDef<z.ZodType, unknown>>

export type IpcContract = typeof ipcContract
/** What the renderer sends (before defaults/transforms). */
export type ChannelInput<C extends IpcChannel> = z.input<IpcContract[C]['input']>
/** What the handler receives (after validation, defaults and transforms). */
export type ChannelParsedInput<C extends IpcChannel> = z.output<IpcContract[C]['input']>
export type ChannelOutput<C extends IpcChannel> = IpcContract[C] extends ChannelDef<z.ZodType, infer O> ? O : never
