import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import type { PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/db'

export interface DiscoveryTopic {
  casNumber: string
  name: string | null
}

// Recent means activity in the time window, not an all-time Chemical counter.
// The capped index scan includes replies, just as the topic discussions do.
export const DISCOVERY_SAMPLE_SIZE = 2048
const LIMIT = 8
export const CHEMICAL_DISCOVERY_TAG = 'trending-chemicals'
export type DiscoveryPeriod = 'week' | 'month' | 'popular'
export interface ChemicalDiscovery { period: DiscoveryPeriod; items: DiscoveryTopic[] }

export async function readChemicalDiscovery(db: Pick<PrismaClient, '$queryRaw' | 'chemical'>): Promise<ChemicalDiscovery> {
  const rows = await db.$queryRaw<(DiscoveryTopic & { period: 'week' | 'month' })[]>`
    WITH sampled AS MATERIALIZED (
      SELECT p.id, p."createdAt", p."authorId"
      FROM "Post" p
      WHERE p."deletedAt" IS NULL
        AND p."createdAt" BETWEEN (now() AT TIME ZONE 'UTC') - interval '30 days' AND (now() AT TIME ZONE 'UTC')
      ORDER BY p."createdAt" DESC, p.id DESC
      LIMIT ${DISCOVERY_SAMPLE_SIZE}
    ), mentions AS (
      SELECT cp."A" AS topic, s."authorId", s."createdAt",
        s."createdAt" >= (now() AT TIME ZONE 'UTC') - interval '7 days' AS recent
      FROM sampled s JOIN "_ChemicalToPost" cp ON cp."B" = s.id
    ), eligible AS (
      SELECT m.*, bool_or(recent) OVER () AS use_week FROM mentions m
    ), ranked AS (
      SELECT topic, use_week, count(DISTINCT "authorId") AS authors, count(*) AS mentions, max("createdAt") AS newest
      FROM eligible WHERE NOT use_week OR recent
      GROUP BY topic, use_week
      ORDER BY authors DESC, mentions DESC, newest DESC, topic ASC
      LIMIT ${LIMIT}
    )
    SELECT c."casNumber", c.name, CASE WHEN r.use_week THEN 'week' ELSE 'month' END AS period
    FROM ranked r JOIN "Chemical" c ON c.id = r.topic
    ORDER BY r.authors DESC, r.mentions DESC, r.newest DESC, r.topic ASC
  `
  if (rows.length) return { period: rows[0].period, items: rows.map(({ casNumber, name }) => ({ casNumber, name })) }
  // A quiet site still has useful topic entry points. Label these as popular,
  // never imply that archives are trending this week.
  const items = await db.chemical.findMany({
    where: { postCount: { gt: 0 } }, orderBy: [{ postCount: 'desc' }, { id: 'asc' }],
    take: LIMIT, select: { casNumber: true, name: true },
  })
  return { period: 'popular', items }
}

const sharedDiscovery = unstable_cache(
  () => readChemicalDiscovery(prisma), ['chemical-discovery-recent-v1'],
  { tags: [CHEMICAL_DISCOVERY_TAG], revalidate: 300 },
)
export const getChemicalDiscovery = cache(async (): Promise<ChemicalDiscovery | null> => {
  try { return await sharedDiscovery() } catch { return null }
})
