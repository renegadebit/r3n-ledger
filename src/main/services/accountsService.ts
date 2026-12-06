import type { ProfitAndLoss } from '@shared/accounts'
import { calculateProfit } from '../accounts/profit'
import type { CategoryRepository } from '../repositories/categoryRepository'
import type { LedgerRepository } from '../repositories/ledgerRepository'

/** Cash-basis profit and loss for any date range, optionally for one business. */
export function createAccountsService(deps: { ledger: LedgerRepository; categories: CategoryRepository }) {
  return {
    profit(q: { start: string; end: string; businessId: number | null }): ProfitAndLoss {
      return calculateProfit(deps.ledger.lines(q), deps.categories.list(), q)
    }
  }
}

export type AccountsService = ReturnType<typeof createAccountsService>
