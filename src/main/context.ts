import type { Db } from './db/connection'
import { createAccountRepository } from './repositories/accountRepository'
import { createImportRepository } from './repositories/importRepository'
import { createMerchantRepository } from './repositories/merchantRepository'
import { createRuleRepository } from './repositories/ruleRepository'
import { createReviewService } from './services/reviewService'
import { createRuleService } from './services/ruleService'
import { createTransactionRepository } from './repositories/transactionRepository'
import { createImportService } from './services/importService'
import { createTransactionService } from './services/transactionService'
import { createBusinessRepository } from './repositories/businessRepository'
import { createCategoryRepository } from './repositories/categoryRepository'
import { createImportProfileRepository } from './repositories/importProfileRepository'
import { createOverviewRepository } from './repositories/overviewRepository'
import { createSettingsRepository } from './repositories/settingsRepository'
import { createAccountService } from './services/accountService'
import { createAuditService } from './services/auditService'
import { createBusinessService } from './services/businessService'
import { createAllocationRepository } from './repositories/allocationRepository'
import { createAdjustmentRepository } from './repositories/adjustmentRepository'
import { createLedgerRepository } from './repositories/ledgerRepository'
import { createAccountsService } from './services/accountsService'
import { createAdjustmentService } from './services/adjustmentService'
import { createCategoryService } from './services/categoryService'
import { createSplitService } from './services/splitService'
import { createExportService } from './services/exportService'
import { createBackupService } from './services/backupService'
import { LATEST_SCHEMA_VERSION } from './db/migrate'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

/**
 * Composition root: wires repositories and services around one database handle.
 * Tests build the same context against an in-memory database.
 */
export interface ContextOptions {
  /** Path of the open database file (':memory:' in tests). */
  dbPath?: string
  /** Folder for app-managed files such as pre-restore safety copies. */
  dataDir?: string
}

export function createAppContext(db: Db, options: ContextOptions = {}): AppContextShape {
  const audit = createAuditService(db)
  const repos = {
    settings: createSettingsRepository(db),
    businesses: createBusinessRepository(db),
    accounts: createAccountRepository(db),
    categories: createCategoryRepository(db),
    importProfiles: createImportProfileRepository(db),
    overview: createOverviewRepository(db),
    transactions: createTransactionRepository(db),
    imports: createImportRepository(db),
    rules: createRuleRepository(db),
    merchants: createMerchantRepository(db),
    allocations: createAllocationRepository(db),
    adjustments: createAdjustmentRepository(db),
    ledger: createLedgerRepository(db)
  }
  const transactions = createTransactionService(db, repos.transactions, audit)
  const rules = createRuleService(db, { rules: repos.rules, transactions: repos.transactions, merchants: repos.merchants, audit })
  const services = {
    audit,
    businesses: createBusinessService(db, repos.businesses, audit),
    accounts: createAccountService(db, repos.accounts, audit),
    categories: createCategoryService(db, repos.categories, audit),
    splits: createSplitService(db, { transactions: repos.transactions, allocations: repos.allocations, audit }),
    adjustments: createAdjustmentService(db, { adjustments: repos.adjustments, categories: repos.categories, audit }),
    profit: createAccountsService({ ledger: repos.ledger, categories: repos.categories }),
    exports: createExportService({ ledger: repos.ledger, categories: repos.categories, businesses: repos.businesses, accounts: repos.accounts }),
    backups: createBackupService({
      db,
      dbPath: options.dbPath ?? ':memory:',
      latestSchema: LATEST_SCHEMA_VERSION,
      safetyDir: join(options.dataDir ?? tmpdir(), 'backups'),
      onBackup: (at) => repos.settings.recordBackup(at)
    }),
    transactions,
    rules,
    review: createReviewService(db, {
      transactions: repos.transactions,
      transactionService: transactions,
      merchants: repos.merchants,
      rules: repos.rules,
      ruleService: rules
    }),
    imports: createImportService(db, {
      imports: repos.imports,
      transactions: repos.transactions,
      accounts: repos.accounts,
      profiles: repos.importProfiles,
      merchants: repos.merchants,
      audit,
      afterImport: (ids) => rules.applyToNewTransactions(ids)
    })
  }
  return { db, repos, services }
}

export type AppContext = AppContextShape

export interface AppContextShape {
  db: Db
  repos: {
    settings: ReturnType<typeof createSettingsRepository>
    businesses: ReturnType<typeof createBusinessRepository>
    accounts: ReturnType<typeof createAccountRepository>
    categories: ReturnType<typeof createCategoryRepository>
    importProfiles: ReturnType<typeof createImportProfileRepository>
    overview: ReturnType<typeof createOverviewRepository>
    transactions: ReturnType<typeof createTransactionRepository>
    imports: ReturnType<typeof createImportRepository>
    rules: ReturnType<typeof createRuleRepository>
    merchants: ReturnType<typeof createMerchantRepository>
    allocations: ReturnType<typeof createAllocationRepository>
    adjustments: ReturnType<typeof createAdjustmentRepository>
    ledger: ReturnType<typeof createLedgerRepository>
  }
  services: {
    audit: ReturnType<typeof createAuditService>
    businesses: ReturnType<typeof createBusinessService>
    accounts: ReturnType<typeof createAccountService>
    categories: ReturnType<typeof createCategoryService>
    splits: ReturnType<typeof createSplitService>
    adjustments: ReturnType<typeof createAdjustmentService>
    profit: ReturnType<typeof createAccountsService>
    exports: ReturnType<typeof createExportService>
    backups: ReturnType<typeof createBackupService>
    transactions: ReturnType<typeof createTransactionService>
    rules: ReturnType<typeof createRuleService>
    review: ReturnType<typeof createReviewService>
    imports: ReturnType<typeof createImportService>
  }
}
