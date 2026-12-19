import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, type PoolClient } from 'pg'
import { setTimeout as sleep } from 'node:timers/promises'
import { createPublicPostReader } from '@/lib/public-post-db'
import { provisionTestDatabase, dropTestDatabase } from './helpers/db'
import { TEST_DATABASE_URL } from './helpers/env'

describe('isolated public post read resources', () => {
  beforeAll(provisionTestDatabase)
  afterAll(dropTestDatabase)

  it('really removes a timed-out connection waiter and reuses the released connection', async () => {
    const reader = createPublicPostReader(TEST_DATABASE_URL, {
      connections: 1, acquireMs: 250, statementMs: 1_000, transactionMs: 2_000,
    })
    let held: PoolClient | undefined
    try {
      held = await reader.pool.connect()
      const queued = reader.read((db) => db.post.count())
      await expect(queued).rejects.toThrow()
      expect(reader.pool.waitingCount).toBe(0)
      held.release()
      held = undefined
      expect(await reader.read((db) => db.post.count())).toBe(0)
    } finally {
      held?.release()
      await reader.close()
    }
  })

  it('cancels an expired statement in PostgreSQL and restores the same read path', async () => {
    const reader = createPublicPostReader(TEST_DATABASE_URL, {
      connections: 1, acquireMs: 500, statementMs: 350, transactionMs: 2_000,
    })
    const blocker = new Client({ connectionString: TEST_DATABASE_URL })
    const observer = new Client({ connectionString: TEST_DATABASE_URL })
    try {
      await blocker.connect()
      await observer.connect()
      await blocker.query('BEGIN')
      await blocker.query('LOCK TABLE "Post" IN ACCESS EXCLUSIVE MODE')
      let settled = false
      const read = reader.read((db) => db.post.count()).finally(() => { settled = true })
      // Attach the failure handler immediately, independently of the polling.
      const expectation = expect(read).rejects.toThrow(/statement timeout/i)
      async function blockedReads() {
        const { rows } = await observer.query<{ count: string }>(
          `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
             AND application_name = 'cascool-public-post' AND wait_event_type = 'Lock'`,
        )
        return Number(rows[0].count)
      }
      let sawWaiting = false
      while (!settled) {
        if (await blockedReads() === 1) { sawWaiting = true; break }
        await sleep(10)
      }
      await expectation
      expect(sawWaiting).toBe(true)
      expect(await blockedReads()).toBe(0)
      // The unrelated connection did not inherit the detail-page timeout.
      expect((await observer.query('SHOW statement_timeout')).rows[0].statement_timeout).toBe('0')
      await blocker.query('ROLLBACK')
      expect(await reader.read((db) => db.post.count())).toBe(0)
    } finally {
      await blocker.end()
      await observer.end()
      await reader.close()
    }
  })
})
