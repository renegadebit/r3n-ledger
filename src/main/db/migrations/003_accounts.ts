import type { Migration } from '../migrate'

/**
 * Phase 4 (accounts).
 * - adjustments.group_key links adjustments created together, e.g. the two halves of a
 *   processor-fee gross-up, so they are edited and deleted as one.
 * - Index for looking up refunds of a transaction.
 */
export const migration003: Migration = {
  version: 3,
  name: 'accounts',
  up: `
ALTER TABLE adjustments ADD COLUMN group_key TEXT;
CREATE INDEX ix_adjustments_group ON adjustments (group_key) WHERE group_key IS NOT NULL;
CREATE INDEX ix_transactions_refund_of ON transactions (refund_of_id) WHERE refund_of_id IS NOT NULL;
`
}
