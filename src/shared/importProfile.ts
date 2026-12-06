import { z } from 'zod'

/** Date formats the importer understands. 'auto' detects from the data. */
export const DATE_FORMATS = ['auto', 'DD/MM/YYYY', 'DD/MM/YY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD MMM YYYY'] as const
export type DateFormat = (typeof DATE_FORMATS)[number]

/**
 * Persisted column mapping for a bank export format. Column references are header
 * names (matched case-insensitively), so profiles survive column reordering.
 */
export const importProfileConfigSchema = z.object({
  headerRow: z.number().int().min(1).default(1),
  delimiter: z.string().max(1).optional(),
  dateColumn: z.string().min(1),
  dateFormat: z.enum(DATE_FORMATS).default('auto'),
  amountMode: z.enum(['signed', 'debit_credit']),
  amountColumn: z.string().optional(),
  debitColumn: z.string().optional(),
  creditColumn: z.string().optional(),
  /** For exports where money out is shown positive in a signed column. */
  invertSign: z.boolean().default(false),
  descriptionColumns: z.array(z.string()).min(1),
  referenceColumn: z.string().optional(),
  counterpartyColumn: z.string().optional(),
  typeColumn: z.string().optional(),
  balanceColumn: z.string().optional(),
  bankCategoryColumn: z.string().optional(),
  notesColumn: z.string().optional()
})

export type ImportProfileConfig = z.infer<typeof importProfileConfigSchema>

export const STARLING_PROFILE: ImportProfileConfig = {
  headerRow: 1,
  dateColumn: 'Date',
  dateFormat: 'DD/MM/YYYY',
  amountMode: 'signed',
  amountColumn: 'Amount (GBP)',
  invertSign: false,
  descriptionColumns: ['Counter Party'],
  referenceColumn: 'Reference',
  counterpartyColumn: 'Counter Party',
  typeColumn: 'Type',
  balanceColumn: 'Balance (GBP)',
  bankCategoryColumn: 'Spending Category',
  notesColumn: 'Notes'
}

/** Column fields a user can map in the import wizard, in display order. */
export const MAPPABLE_COLUMNS = [
  ['dateColumn', 'Date'],
  ['amountColumn', 'Amount (signed)'],
  ['debitColumn', 'Money out (debit)'],
  ['creditColumn', 'Money in (credit)'],
  ['referenceColumn', 'Reference'],
  ['counterpartyColumn', 'Counterparty / payee'],
  ['typeColumn', 'Transaction type'],
  ['balanceColumn', 'Balance'],
  ['bankCategoryColumn', 'Bank category'],
  ['notesColumn', 'Notes']
] as const
