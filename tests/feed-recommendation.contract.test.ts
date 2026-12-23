import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { provisionTestDatabase, dropTestDatabase, sql } from './helpers/db'
import { api, json, registerAndLogin, type Session } from './helpers/http'
import { SERVER_URL } from './helpers/env'
import { startTestServer, stopTestServer } from './helpers/server'

type Page = { posts: { id: string; authorId: string }[]; nextCursor: string | null }
const ids = (page: Page) => page.posts.map(post => post.id)
let reader: Session
let readerKey: string
const stamp = new Date(Date.now() - 3_600_000).toISOString()
const postId = (n: number) => 'ranking_fixture_' + String(n).padStart(3, '0')

beforeAll(async () => {
  await provisionTestDatabase()
  await startTestServer()
  reader = await registerAndLogin('ranking_reader')
  const authors = [reader]
  for (const tag of ['a','b','c']) authors.push(await registerAndLogin('rank_' + tag))
  const authorIds = await sql<{ id: string }>('SELECT id FROM "User" WHERE username = ANY($1)', [authors.map(a => a.username)])
  await sql(`INSERT INTO "Post" (id, "authorId", content, "shortCode", "createdAt", "updatedAt", "likeCount")
    SELECT 'ranking_fixture_' || lpad(n::text,3,'0'), ($1::text[])[1 + n % 4],
      'Fixture post ' || n, 'rank' || lpad(n::text,4,'0'), $2::timestamp, $2::timestamp, n % 13
    FROM generate_series(1,65) n`, [authorIds.map(a => a.id), stamp])
  await sql(`INSERT INTO "Post" (id, "authorId", content, "parentId", "createdAt","updatedAt")
    VALUES ('ranking_fixture_reply',$1,'Fixture reply',$2,$3::timestamp,$3::timestamp)`, [authorIds[0].id, postId(1), stamp])
  const response = await api('/api/account/api-keys', {
    method: 'POST', cookie: reader.cookie, body: JSON.stringify({ name: 'ranking-fixture' }),
  })
  expect(response.status).toBe(201)
  readerKey = (await json<{ rawKey: string }>(response)).rawKey
})

afterAll(async () => {
  await stopTestServer()
  await dropTestDatabase()
})

async function page(cursor?: string, tab = 'foryou', take = 10) {
  const params = new URLSearchParams({ tab, take: String(take) })
  if (cursor) params.set('cursor', cursor)
  const res = await api('/api/posts?' + params, { cookie: reader.cookie })
  expect(res.status).toBe(200)
  return json<Page>(res)
}

it('preserves ranked windows across equal timestamps and mutations; REST/MCP share continuation', async () => {
  const first = await page()
  expect(first.posts).toHaveLength(10)
  expect(new Set(first.posts.slice(0, 4).map(post => post.authorId)).size).toBe(4)
  expect(first.nextCursor).toMatch(/^r1\./)
  const cursor = first.nextCursor!
  const arranged = await page(cursor)
  expect(arranged.posts).toHaveLength(10)

  const transport = new StreamableHTTPClientTransport(new URL('/mcp', SERVER_URL), {
    requestInit: { headers: { Authorization: `Bearer ${readerKey}` } },
  })
  const client = new Client({ name: 'ranking-fixture', version: '1.0.0' }, { capabilities: {} })
  try {
    await client.connect(transport)
    const result = await client.callTool({ name: 'list_posts', arguments: { tab: 'foryou', take: 10, cursor } })
    expect(result.isError).not.toBe(true)
    expect(ids(result.structuredContent as Page)).toEqual(ids(arranged))
    const legacy = await client.callTool({ name: 'list_posts', arguments: { tab: 'foryou', cursor: stamp } })
    expect(legacy.isError).not.toBe(true)
    expect((legacy.structuredContent as Page).posts).toEqual([])
  } finally {
    await client.close()
  }

  await sql('UPDATE "Post" SET "likeCount" = 10000 WHERE id = $1', [arranged.posts[9].id])
  expect(ids(await page(cursor))).toEqual(ids(arranged))

  const deleted = arranged.posts[0].id
  await sql('UPDATE "Post" SET "deletedAt" = now() WHERE id = $1', [deleted])
  await sql(`INSERT INTO "Post" (id, "authorId", content, "shortCode", "createdAt","updatedAt", "likeCount")
    VALUES ('ranking_fixture_new',$1,'New fixture post','rank0000',now(),now(),100000)`, [first.posts[0].authorId])

  const seen = ids(first)
  let next: string | null = cursor
  let pages = 0
  while (next && pages++ < 10) {
    const result = await page(next)
    seen.push(...ids(result))
    next = result.nextCursor
  }
  expect(next).toBeNull()
  expect(seen).toHaveLength(64)
  expect(new Set(seen)).toEqual(new Set(Array.from({ length: 65 }, (_, i) => postId(i + 1)).filter(id => id !== deleted)))
  expect(ids(await page())).toContain('ranking_fixture_new')
  expect(ids(await page(undefined, 'latest'))[0]).toBe('ranking_fixture_new')

  for (const legacy of [stamp, stamp + '|' + postId(60)]) {
    const response = await api('/api/posts?' + new URLSearchParams({ tab: 'foryou', cursor: legacy }), { cookie: reader.cookie })
    expect(response.status).toBe(200)
  }
})
