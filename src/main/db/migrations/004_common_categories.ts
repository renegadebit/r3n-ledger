import type { Migration } from '../migrate'
import type { CategoryKind } from '@shared/domain'

interface Starter {
  name: string
  sa: string | null
  description?: string
}

// Append-only additions for both new and existing ledgers. Guidance checked against
// https://www.gov.uk/expenses-if-youre-self-employed and the SA103F notes.
// Percentages are starting points: users must enter the business-use share.
const BUSINESS_USE = 'Claim only the business-use share. Split mixed business and personal costs.'
const VEHICLE = 'Business journeys only; exclude commuting. Do not also claim the same vehicle running costs through mileage allowances.'
const GROUPS: { name: string; kind: CategoryKind; items: Starter[] }[] = [
  { name: 'Income', kind: 'income', items: [
    { name: 'Commission income', sa: 'turnover' },
    { name: 'Royalties and licensing income', sa: 'turnover', description: 'Royalties earned through this trade only; other royalties may belong elsewhere on your return.' }
  ] },
  { name: 'Cost of sales', kind: 'expense', items: [
    { name: 'Raw materials', sa: 'cost_of_goods' },
    { name: 'Carriage on purchases', sa: 'cost_of_goods', description: 'Delivery costs of stock or materials bought for the business.' }
  ] },
  { name: 'Office and communications', kind: 'expense', items: [
    { name: 'Stationery', sa: 'office_costs' },
    { name: 'Printing and printer ink', sa: 'office_costs' },
    { name: 'Phone and mobile', sa: 'office_costs', description: BUSINESS_USE },
    { name: 'Broadband and internet', sa: 'office_costs', description: BUSINESS_USE },
    { name: 'Computer equipment', sa: 'office_costs', description: `Cash-basis business equipment purchases. ${BUSINESS_USE}` }
  ] },
  { name: 'Premises and utilities', kind: 'expense', items: [
    { name: 'Business premises rent', sa: 'premises' },
    { name: 'Business rates', sa: 'premises' },
    { name: 'Electricity and gas', sa: 'premises', description: BUSINESS_USE },
    { name: 'Water charges', sa: 'premises', description: BUSINESS_USE },
    { name: 'Business premises insurance', sa: 'premises' },
    { name: 'Cleaning', sa: 'premises', description: BUSINESS_USE },
    { name: 'Waste disposal', sa: 'premises' },
    { name: 'Premises repairs and maintenance', sa: 'repairs', description: 'Business repairs, not property purchases or capital improvements.' },
    { name: 'Equipment repairs and maintenance', sa: 'repairs' }
  ] },
  { name: 'Travel and vehicles', kind: 'expense', items: [
    { name: 'Fuel', sa: 'car_van_travel', description: VEHICLE },
    { name: 'Vehicle insurance', sa: 'car_van_travel', description: VEHICLE },
    { name: 'Vehicle tax', sa: 'car_van_travel', description: VEHICLE },
    { name: 'Vehicle repairs and servicing', sa: 'car_van_travel', description: VEHICLE },
    { name: 'Breakdown cover', sa: 'car_van_travel', description: VEHICLE },
    { name: 'Vehicle hire', sa: 'car_van_travel', description: `${VEHICLE} Car hire can have additional restrictions; adjust the allowable percentage where required.` },
    { name: 'Business parking and tolls', sa: 'car_van_travel', description: 'Business journeys only. Excludes parking fines and other penalties.' },
    { name: 'Public transport', sa: 'car_van_travel', description: 'Business journeys only; exclude ordinary commuting.' },
    { name: 'Taxis', sa: 'car_van_travel', description: 'Business journeys only; exclude ordinary commuting.' },
    { name: 'Air fares', sa: 'car_van_travel', description: BUSINESS_USE },
    { name: 'Business accommodation', sa: 'car_van_travel', description: 'Accommodation for qualifying business trips only.' },
    { name: 'Overnight business meals', sa: 'car_van_travel', description: 'Meals on qualifying overnight business trips, not everyday lunches or client entertainment.' }
  ] },
  { name: 'Staff and subcontractors', kind: 'expense', items: [
    { name: 'Staff wages and salaries', sa: 'staff_costs', description: 'Employee pay only. A sole trader cannot deduct their own drawings as wages.' },
    { name: "Employer's National Insurance", sa: 'staff_costs', description: 'Employer contributions for employees, not your personal National Insurance.' },
    { name: 'Staff pension contributions', sa: 'staff_costs', description: 'Employer contributions for employees, not your personal pension.' },
    { name: 'Staff benefits', sa: 'staff_costs' },
    { name: 'Recruitment and agency fees', sa: 'staff_costs' },
    { name: 'Subcontract labour', sa: 'staff_costs', description: 'Non-construction subcontract labour. Use Construction subcontractors for construction-industry payments.' },
    { name: 'Construction subcontractors', sa: 'subcontractors', description: 'Construction-industry payments to subcontractors; CIS obligations are handled separately.' },
    { name: 'Staff training', sa: 'staff_costs', description: 'Training related to the business for employees.' }
  ] },
  { name: 'Professional and financial costs', kind: 'expense', items: [
    { name: 'Accountancy and bookkeeping', sa: 'professional_fees', description: 'Business accounts and bookkeeping only; exclude personal tax-return preparation costs.' },
    { name: 'Business legal fees', sa: 'professional_fees', description: 'Business revenue costs only. Property purchases, capital work and fines need separate treatment.' },
    { name: 'Professional indemnity insurance', sa: 'professional_fees' },
    { name: 'Public and employer liability insurance', sa: 'premises' },
    { name: 'Business credit card interest', sa: 'loan_interest', description: 'Business interest only; repayments of principal are not an expense.' }
  ] },
  { name: 'Marketing and selling', kind: 'expense', items: [
    { name: 'Website design and maintenance', sa: 'advertising', description: 'Business website running costs; review separately if the work creates a capital asset.' },
    { name: 'Trade fairs and market stall fees', sa: 'other_expenses' },
    { name: 'Marketplace selling fees', sa: 'other_expenses', description: 'Selling and listing fees only. Record payment processing fees separately and avoid counting fees twice.' }
  ] },
  { name: 'Tools, workwear and training', kind: 'expense', items: [
    { name: 'Small tools', sa: 'other_expenses', description: 'Cash-basis business tools. Cars, land and property require different treatment.' },
    { name: 'Equipment hire', sa: 'other_expenses' },
    { name: 'Uniforms and protective clothing', sa: 'other_expenses', description: 'Qualifying uniforms, costumes or protective workwear only; everyday clothing is not allowable.' },
    { name: 'Workwear cleaning and repairs', sa: 'other_expenses', description: 'Qualifying uniforms and protective workwear only.' },
    { name: 'Trade and professional subscriptions', sa: 'other_expenses', description: 'Memberships and publications related to your business; exclude personal or social memberships.' },
    { name: 'Business training', sa: 'other_expenses', description: 'Training supporting your existing business; exclude training to start a new, unrelated business.' }
  ] },
  { name: 'Non-business', kind: 'non_business', items: [
    { name: 'Income Tax payments', sa: null },
    { name: 'Personal National Insurance', sa: null },
    { name: 'Personal pension contributions', sa: null },
    { name: 'Loan principal repayments', sa: null, description: 'Principal repayments do not reduce profit. Record qualifying business interest separately.' },
    { name: 'Fines and penalties', sa: null },
    { name: 'Everyday clothing', sa: null }
  ] }
]

export const migration004: Migration = {
  version: 4,
  name: 'common_categories',
  up: (db) => {
    const root = db.prepare<[string], { id: number; kind: CategoryKind }>(
      'SELECT id, kind FROM categories WHERE parent_id IS NULL AND name = ? COLLATE NOCASE'
    )
    // A user may have already added or moved a category, or made it inactive.
    // Preserve every such row rather than resetting it or creating another copy.
    const exists = db.prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE')
    const insert = db.prepare(`INSERT INTO categories
      (parent_id, name, kind, sa_category, default_allowable_bp, description, sort_order)
      VALUES (@parent, @name, @kind, @sa, @bp, @description,
        (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM categories WHERE parent_id IS @parent))`)
    for (const group of GROUPS) {
      const bp = group.kind === 'non_business' ? 0 : 10_000
      let parent = root.get(group.name)
      if (!parent) {
        const result = insert.run({ parent: null, name: group.name, kind: group.kind, sa: null, bp, description: null })
        parent = { id: Number(result.lastInsertRowid), kind: group.kind }
      }
      // Never put expenses under a user-customised income/non-business parent.
      if (parent.kind !== group.kind) continue
      for (const item of group.items) {
        if (exists.get(item.name)) continue
        insert.run({ parent: parent.id, name: item.name, kind: group.kind, sa: item.sa, bp, description: item.description ?? null })
      }
    }
  }
}
