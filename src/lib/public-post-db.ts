import { PrismaClient, type Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'

const PUBLIC_POST_BUDGET = {
  connections: Number(process.env.PUBLIC_POST_POOL_MAX) || 8,
  acquireMs: 8_000,
  statementMs: 12_000,
  transactionMs: 18_000,
}

export function createPublicPostReader(
  connectionString: string | undefined,
  budget = PUBLIC_POST_BUDGET,
) {
  const pool = new Pool({
    connectionString,
    application_name: 'cascool-public-post',
    max: budget.connections,
    connectionTimeoutMillis: budget.acquireMs,
    idleTimeoutMillis: 30_000,
    statement_timeout: budget.statementMs,
  })
  const client = new PrismaClient({ adapter: new PrismaPg(pool) })

  return {
    pool,
    read<T>(operation: (db: Prisma.TransactionClient) => Promise<T>) {
      return client.$transaction(operation, {
        // Let pg expire and remove the actual pool waiter first; Prisma's
        // maxWait alone can return an error while leaving a pg waiter behind.
        maxWait: budget.acquireMs + 500,
        timeout: budget.transactionMs,
      })
    },
    async close() {
      try {
        await client.$disconnect()
      } finally {
        await pool.end()
      }
    },
  }
}

// Anonymous detail reads have their own small pool and PostgreSQL-side
// deadline. Signed-in pages, API, writes and other pages use the existing pool.
// Reuse the pool across Next route module instances, initializing on first read.
const state = globalThis as typeof globalThis & {
  cascoolPublicPostReader?: ReturnType<typeof createPublicPostReader>
}

export function readPublicPost<T>(operation: (db: Prisma.TransactionClient) => Promise<T>) {
  state.cascoolPublicPostReader ??= createPublicPostReader(process.env.DATABASE_URL)
  return state.cascoolPublicPostReader.read(operation)
}
