import { afterAll, beforeAll, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import { TEST_DATABASE_URL } from './helpers/env'
import { provisionTestDatabase, dropTestDatabase, sql } from './helpers/db'
import { readChemicalDiscovery } from '@/lib/services/chemical-discovery'

let pool: Pool
let db: PrismaClient
beforeAll(async () => {
  await provisionTestDatabase()
  pool = new Pool({ connectionString: TEST_DATABASE_URL })
  db = new PrismaClient({ adapter: new PrismaPg(pool) })
})
afterAll(async () => {
  await db?.$disconnect()
  if (pool && !pool.ended) await pool.end()
  await dropTestDatabase()
})

it('ranks this week by discussion breadth, then widens only when there is no eligible recent mention', async () => {
  expect(await readChemicalDiscovery(db)).toEqual({ period: 'popular', items: [] })
  await sql(`INSERT INTO "User"(id,email,username,"passwordHash","updatedAt")
    SELECT id,id||'@example.test',id,'unused',now() FROM unnest(ARRAY['guest1','guest2']) AS u(id)`)
  await sql(`INSERT INTO "Chemical"(id,"casNumber",name,"postCount","updatedAt") VALUES
    ('old','67-64-1','Archive',300,now()),('month','67-56-1','Monthly',1,now()),
    ('breadth','64-17-5','Weekly',2,now()),('volume','71-43-2','Weekly',3,now())`)
  await sql(`INSERT INTO "Post"(id,"authorId",content,"createdAt","updatedAt")
    SELECT p.id, p.author, 'Sample', now() - p.days * interval '1 day', now() FROM
    (VALUES ('old1','guest1',60),('month1','guest1',14),('a','guest1',4),('b','guest2',3),
      ('v1','guest1',1),('v2','guest1',1),('v3','guest1',1)) p(id, author, days)`)
  await sql(`UPDATE "Post" SET "parentId"='a' WHERE id='b'`)
  await sql(`INSERT INTO "_ChemicalToPost"("A","B") VALUES ('old','old1'),('month','month1'),
    ('breadth','a'),('breadth','b'),('volume','v1'),('volume','v2'),('volume','v3')`)
  const week = await readChemicalDiscovery(db)
  expect(week.period).toBe('week')
  expect(week.items.map(x => x.casNumber)).toEqual(['64-17-5','71-43-2'])

  await sql(`UPDATE "Post" SET "deletedAt"=now() WHERE id IN ('a','b','v1','v2','v3')`)
  const month = await readChemicalDiscovery(db)
  expect(month.period).toBe('month')
  expect(month.items.map(x => x.casNumber)).toEqual(['67-56-1'])

  await sql(`UPDATE "Post" SET "createdAt"=now()-interval '45 days' WHERE id='month1'`)
  const archive = await readChemicalDiscovery(db)
  expect(archive.period).toBe('popular')
  expect(archive.items[0].casNumber).toBe('67-64-1')
})
