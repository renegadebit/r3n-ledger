import { openDatabase } from '../src/main/db/connection'
import { createAppContext } from '../src/main/context'

/** Fresh, fully migrated in-memory database with the app's composition root. */
export function makeContext() {
  const db = openDatabase(':memory:')
  return createAppContext(db)
}
