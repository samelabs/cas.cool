import { describe, expect, it, vi } from 'vitest'
import { ciGate } from '../scripts/release/executor.mjs'
import { fetchMainPushChecks, fetchRetainedChecks, readConnectionCount } from '../scripts/release/ci-evidence.mjs'
import { assertReleaseVersion } from '../scripts/release/version-check.mjs'

const sha = 'a'.repeat(40)
const run = {
  id: 2468, run_attempt: 2, event: 'push', head_branch: 'main', head_sha: sha,
  path: '.github/workflows/ci.yml@main', status: 'completed', conclusion: 'success',
}
const job = { run_id: run.id, name: 'checks', head_sha: sha, status: 'completed', conclusion: 'success' }

function responder(workflow = run, result = job) {
  return vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ workflow_runs: [workflow] }))
    .mockResolvedValueOnce(Response.json({ total_count: 1, jobs: [result] }))
}

describe('GitHub main push release evidence', () => {
  it('queries the official workflow and exact successful run attempt, not generic check names', async () => {
    const request = responder()
    const fetchCheckRuns = () => fetchMainPushChecks(sha, request)
    expect(await ciGate(sha, 'checks', { fetchCheckRuns })).toMatchObject({
      sha, check: 'checks', workflowRunId: run.id, workflowRunAttempt: run.run_attempt,
    })
    const first = new URL(String(request.mock.calls[0][0]))
    expect(first.pathname).toBe('/repos/samelabs/cas.cool/actions/workflows/ci.yml/runs')
    expect(Object.fromEntries(first.searchParams)).toEqual({ branch: 'main', event: 'push', head_sha: sha, per_page: '1' })
    expect(String(request.mock.calls[1][0])).toMatch(/\/runs\/2468\/attempts\/2\/jobs\?per_page=100$/)
    expect(new Headers(request.mock.calls[0][1]?.headers).has('Authorization')).toBe(false)
  })

  it.each([
    { event: 'pull_request' }, { head_branch: 'feature' }, { head_sha: 'b'.repeat(40) },
    { path: '.github/workflows/other.yml' }, { status: 'in_progress' },
    { conclusion: 'failure' }, { run_attempt: 0 },
  ])('rejects invalid workflow evidence before fetching jobs: %j', async (change) => {
    const request = responder({ ...run, ...change })
    await expect(fetchMainPushChecks(sha, request)).rejects.toThrow(/GitHub CI/)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('rejects no run, incomplete jobs, and a green job from a different SHA', async () => {
    const empty = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ workflow_runs: [] }))
    await expect(ciGate(sha, 'checks', { fetchCheckRuns: () => fetchMainPushChecks(sha, empty) })).rejects.toMatchObject({ code: 'CI_NO_RESULT' })
    const incomplete = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ workflow_runs: [run] }))
      .mockResolvedValueOnce(Response.json({ total_count: 101, jobs: [job] }))
    await expect(fetchMainPushChecks(sha, incomplete)).rejects.toThrow('incomplete')
    const wrongSha = responder(run, { ...job, head_sha: 'b'.repeat(40) })
    await expect(ciGate(sha, 'checks', { fetchCheckRuns: () => fetchMainPushChecks(sha, wrongSha) })).rejects.toMatchObject({ code: 'CI_SHA_MISMATCH' })
    await expect(fetchMainPushChecks(sha, responder(run, { ...job, run_id: 7654 }))).rejects.toThrow('selected workflow run')
  })

  it('keeps the original exact-SHA check-runs evidence for already accepted retained builds', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ check_runs: [job] }))
    await expect(ciGate(sha, 'checks', { fetchCheckRuns: () => fetchRetainedChecks(sha, request) }, { retained: true }))
      .resolves.toEqual({ check: 'checks', runs: 1, sha })
    expect(String(request.mock.calls[0][0])).toMatch(/\/commits\/[a-f0-9]{40}\/check-runs$/)
  })
})

describe('database write-stop proof', () => {
  it.each([{ stdout: '', code: 1 }, { stdout: '0', code: 2 }, { stdout: '', code: 0 },
    { stdout: '-1', code: 0 }, { stdout: 'NaN', code: 0 }, { stdout: '9007199254740992', code: 0 }])
  ('refuses an unverified count %j', (result) => {
    expect(() => readConnectionCount(result)).toThrow('could not verify')
  })
  it('accepts an actual integer count', () => {
    expect(readConnectionCount({ stdout: '0\n', code: 0 })).toBe(0)
    expect(readConnectionCount({ stdout: '3\n', code: 0 })).toBe(3)
  })
})

describe('release version evidence', () => {
  const v = '2.3.4'
  const files: Record<string, string> = {
    VERSION: v + '\n',
    'src/lib/version.ts': `/** comment */\nexport const VERSION = '${v}'\n`,
    'package.json': JSON.stringify({ version: v }),
    'package-lock.json': JSON.stringify({ version: v, packages: { '': { version: v } } }),
    'CHANGELOG.md': `# Changelog\n## [${v}] — 2026-12-21\n## [1.2.0]\n`,
  }
  it('requires the repository version and all five declarations to agree', () => {
    expect(assertReleaseVersion((file: string) => files[file])).toBe(v)
    for (const [file, changed] of [
      ['src/lib/version.ts', "export const VERSION = '2.3.3'"],
      ['package.json', '{"version":"2.3.3"}'],
      ['package-lock.json', '{"version":"2.3.3","packages":{"":{"version":"2.3.4"}}}'],
      ['package-lock.json', '{"version":"2.3.4","packages":{"":{"version":"2.3.3"}}}'],
      ['CHANGELOG.md', '## [2.3.3]'],
    ]) {
      expect(() => assertReleaseVersion((name: string) => name === file ? changed : files[name])).toThrow('expected 2.3.4')
    }
  })
})
