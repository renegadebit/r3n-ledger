import type { Category } from './domain'

/**
 * Self Assessment (self-employment pages) reporting categories that user categories
 * can optionally map to. These are a reporting aid only: box numbers differ between
 * the short (SA103S) and full (SA103F) forms and change between years, so we
 * deliberately key by a stable code and show a descriptive label.
 *
 * R3N Ledger targets UK sole traders using the cash basis only, so accruals-only
 * lines (irrecoverable debts, depreciation) are intentionally absent.
 *
 * R3N Ledger helps prepare figures; it does not provide tax advice.
 */
export interface SaCategory {
  code: string
  label: string
  section: 'income' | 'expense' | 'other'
  help?: string
}

export const SA_CATEGORIES: readonly SaCategory[] = [
  { code: 'turnover', label: 'Turnover (takings, fees, sales)', section: 'income' },
  { code: 'other_income', label: 'Any other business income', section: 'income' },
  { code: 'cost_of_goods', label: 'Cost of goods bought for resale or goods used', section: 'expense' },
  { code: 'subcontractors', label: 'Construction industry – payments to subcontractors', section: 'expense' },
  { code: 'staff_costs', label: 'Wages, salaries and other staff costs', section: 'expense' },
  { code: 'car_van_travel', label: 'Car, van and travel expenses', section: 'expense' },
  { code: 'premises', label: 'Rent, rates, power and insurance costs', section: 'expense' },
  { code: 'repairs', label: 'Repairs and maintenance of property and equipment', section: 'expense' },
  { code: 'office_costs', label: 'Phone, fax, stationery and other office costs', section: 'expense' },
  { code: 'advertising', label: 'Advertising and business entertainment costs', section: 'expense',
    help: 'Business entertainment is generally not allowable.' },
  { code: 'loan_interest', label: 'Interest on bank and other loans', section: 'expense' },
  { code: 'financial_charges', label: 'Bank, credit card and other financial charges', section: 'expense' },
  { code: 'professional_fees', label: 'Accountancy, legal and other professional fees', section: 'expense' },
  { code: 'other_expenses', label: 'Other business expenses', section: 'expense' },
  { code: 'capital_expenditure', label: 'Equipment and other capital purchases', section: 'expense',
    help: 'On the cash basis most equipment is deducted as an expense when paid for; cars and land/property are treated differently.' }
]

export const SA_CATEGORY_BY_CODE: ReadonlyMap<string, SaCategory> = new Map(SA_CATEGORIES.map((c) => [c.code, c]))

/** A category's Self Assessment line: its own mapping, else its nearest mapped ancestor's. */
export function effectiveSaCategory(categoryId: number, byId: ReadonlyMap<number, Pick<Category, 'id' | 'parentId' | 'saCategory'>>): string | null {
  const seen = new Set<number>()
  let c = byId.get(categoryId)
  while (c && !seen.has(c.id)) {
    if (c.saCategory) return c.saCategory
    seen.add(c.id)
    c = c.parentId === null ? undefined : byId.get(c.parentId)
  }
  return null
}

