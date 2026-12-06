import type { Migration } from '../migrate'
import { STARLING_PROFILE } from '@shared/importProfile'
import type { CategoryKind } from '@shared/domain'

interface SeedCategory {
  name: string
  kind: CategoryKind
  sa?: string
  bp?: number
  description?: string
  children?: SeedCategory[]
}

/**
 * Sensible starting categories. All are editable. Default allowable percentages are
 * starting points, not tax advice: entertainment and similar are 0% by default.
 */
const CATEGORIES: SeedCategory[] = [
  {
    name: 'Income',
    kind: 'income',
    children: [
      { name: 'Sales income', kind: 'income', sa: 'turnover' },
      { name: 'Services income', kind: 'income', sa: 'turnover' },
      { name: 'Other business income', kind: 'income', sa: 'other_income' }
    ]
  },
  {
    name: 'Cost of sales',
    kind: 'expense',
    children: [
      { name: 'Stock purchases', kind: 'expense', sa: 'cost_of_goods' },
      { name: 'Production costs', kind: 'expense', sa: 'cost_of_goods' },
      { name: 'Art materials', kind: 'expense', sa: 'cost_of_goods' },
      { name: 'Packaging', kind: 'expense', sa: 'cost_of_goods' }
    ]
  },
  {
    name: 'Operating expenses',
    kind: 'expense',
    children: [
      { name: 'Postage', kind: 'expense', sa: 'office_costs' },
      { name: 'Advertising', kind: 'expense', sa: 'advertising' },
      { name: 'Hosting', kind: 'expense', sa: 'office_costs' },
      { name: 'Domains', kind: 'expense', sa: 'office_costs' },
      { name: 'Software subscriptions', kind: 'expense', sa: 'office_costs' },
      { name: 'Equipment', kind: 'expense', sa: 'capital_expenditure', description: 'Cash basis: usually deductible when paid for (cars excluded).' },
      { name: 'Office expenses', kind: 'expense', sa: 'office_costs' },
      { name: 'Professional fees', kind: 'expense', sa: 'professional_fees' },
      { name: 'Bank and payment processing fees', kind: 'expense', sa: 'financial_charges' },
      { name: 'Business loan interest', kind: 'expense', sa: 'loan_interest' },
      { name: 'Travel', kind: 'expense', sa: 'car_van_travel' },
      { name: 'Home working', kind: 'expense', sa: 'premises', description: 'Use of home: flat rate or proportion of actual costs.' },
      { name: 'Entertainment', kind: 'expense', sa: 'advertising', bp: 0, description: 'Business entertainment is generally not allowable.' },
      { name: 'Other expenses', kind: 'expense', sa: 'other_expenses' }
    ]
  },
  {
    name: 'Non-business',
    kind: 'non_business',
    bp: 0,
    children: [
      { name: 'Personal spending', kind: 'non_business', bp: 0 },
      { name: 'Personal income', kind: 'non_business', bp: 0 },
      { name: 'Internal transfer', kind: 'non_business', bp: 0 },
      { name: 'Drawings', kind: 'non_business', bp: 0 },
      { name: 'Capital introduced', kind: 'non_business', bp: 0 }
    ]
  }
]

const GENERIC_CSV_PROFILE = {
  headerRow: 1,
  dateColumn: 'Date',
  dateFormat: 'auto',
  amountMode: 'signed',
  amountColumn: 'Amount',
  invertSign: false,
  descriptionColumns: ['Description'],
  referenceColumn: 'Reference'
}

export const migration002: Migration = {
  version: 2,
  name: 'seed_defaults',
  up: (db) => {
    db.prepare(`INSERT INTO businesses (name, description, sort_order) VALUES (?, ?, 0)`).run(
      'Main business',
      'Default trading activity. Rename or add more under Businesses.'
    )

    const insertCategory = db.prepare(
      `INSERT INTO categories (parent_id, name, kind, sa_category, default_allowable_bp, description, sort_order)
       VALUES (@parentId, @name, @kind, @sa, @bp, @description, @sortOrder)`
    )
    const insertTree = (items: SeedCategory[], parentId: number | null, inheritedBp: number): void => {
      items.forEach((c, index) => {
        const bp = c.bp ?? inheritedBp
        const result = insertCategory.run({
          parentId,
          name: c.name,
          kind: c.kind,
          sa: c.sa ?? null,
          bp,
          description: c.description ?? null,
          sortOrder: index
        })
        if (c.children) insertTree(c.children, Number(result.lastInsertRowid), bp)
      })
    }
    insertTree(CATEGORIES, null, 10_000)

    const insertProfile = db.prepare(
      `INSERT INTO import_profiles (name, institution, file_type, config, is_builtin) VALUES (?, ?, ?, ?, 1)`
    )
    insertProfile.run('Starling Bank (CSV)', 'Starling Bank', 'csv', JSON.stringify(STARLING_PROFILE))
    insertProfile.run('Generic CSV', null, 'csv', JSON.stringify(GENERIC_CSV_PROFILE))
    insertProfile.run('Generic Excel (XLSX)', null, 'xlsx', JSON.stringify(GENERIC_CSV_PROFILE))
  }
}
