/**
 * Release executor unit contract (batch B5 + 轻量收口 fixes).
 *
 * Everything runs against throwaway temp directories with a scripted io —
 * no production path, no real git repo beyond what the fake exec answers,
 * and no database. The point of this suite is the GATE BEHAVIOR: which
 * deploys are refused, what a failure leaves behind, and that preflight
 * can never build/migrate/switch.
 *
 * The switch mechanism is PM2 re-registration (production has no symlink —
 * the running release IS the app's PM2 cwd); io.restartApp is the switch.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fsp } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DeployRefused, deploy, preflight } from '../scripts/release/executor.mjs'

const CUR_FULL = 'a'.repeat(40)
const TGT_FULL = 'b'.repeat(40)
const GOOD_CHECK = [{ name: 'checks', status: 'completed', conclusion: 'success', head_sha: TGT_FULL }]

let root: string
let opts: Record<string, unknown>

interface ScriptedIo {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  io: any
  calls: string[]
  controls: {
    checkRuns: { name: string; status: string; conclusion: string; head_sha: string }[]
    buildFails: boolean
    migrateFails: boolean
    manifestWriteFails: boolean
    healthOk: boolean
    previousHealthOk: boolean
    migrationDiff: string[]
    destructiveSql: boolean
  }
}

function makeIo(): ScriptedIo {
  const calls: string[] = []
  const controls: ScriptedIo['controls'] = {
    checkRuns: GOOD_CHECK,
    buildFails: false,
    migrateFails: false,
    manifestWriteFails: false,
    healthOk: true,
    previousHealthOk: true,
    migrationDiff: [],
    destructiveSql: false,
  }
  const exec = async (cmd: string) => {
    calls.push(cmd)
    if (cmd.startsWith('mkdir -p ')) {
      for (const dir of cmd.slice('mkdir -p '.length).split(' ')) await fsp.mkdir(dir, { recursive: true })
      return { code: 0, stdout: '', stderr: '' }
    }
    if (cmd.includes(' archive ') && cmd.includes('tar -x')) {
      // simulate the tar extraction step: the target dir comes to life
      const dir = cmd.match(/tar -x -C (\S+)/)?.[1]
      if (dir) await fsp.mkdir(dir, { recursive: true })
      return { code: 0, stdout: '', stderr: '' }
    }
    if (cmd.includes('git -C /repo rev-parse --verify a')) return { code: 0, stdout: CUR_FULL + '\n', stderr: '' }
    if (cmd.includes('git -C /repo rev-parse --verify b')) return { code: 0, stdout: TGT_FULL + '\n', stderr: '' }
    if (cmd.startsWith('git -C /repo rev-parse')) return { code: 0, stdout: cmd.includes('main') ? 'x'.repeat(40) + '\n' : '', stderr: '' }
    if (cmd.startsWith('git -C /repo diff --name-only')) return { code: 0, stdout: controls.migrationDiff.join('\n') + '\n', stderr: '' }
    if (cmd.startsWith('git -C /repo show')) {
      const sql = controls.destructiveSql ? 'ALTER TABLE "Chemical" DROP COLUMN "x";\n' : 'CREATE TABLE "T";\n'
      return { code: 0, stdout: sql, stderr: '' }
    }
    if (cmd.includes('npm run build')) return { code: controls.buildFails ? 1 : 0, stdout: '', stderr: controls.buildFails ? 'build boom' : '' }
    if (cmd.includes('prisma migrate deploy')) return { code: controls.migrateFails ? 1 : 0, stdout: '', stderr: controls.migrateFails ? 'mig boom' : '' }
    if (cmd.startsWith('df -Pm')) return { code: 0, stdout: '20000\n', stderr: '' }
    if (cmd.startsWith('rm -rf')) {
      await fsp.rm(cmd.replace('rm -rf ', ''), { force: true, recursive: true })
      return { code: 0, stdout: '', stderr: '' }
    }
    if (cmd.startsWith('rm -f ') && cmd.endsWith('maintenance.flag')) {
      await fsp.rm(cmd.replace('rm -f ', ''), { force: true })
      return { code: 0, stdout: '', stderr: '' }
    }
    if (cmd.startsWith('touch ') && cmd.endsWith('maintenance.flag')) {
      await fsp.writeFile(cmd.replace('touch ', ''), '')
      return { code: 0, stdout: '', stderr: '' }
    }
    if (cmd.startsWith('cp -p ')) {
      // simulate the .env copy from the current release
      const src = cmd.match(/cp -p (\S+) (\S+)/)?.[1]
      const dst = cmd.match(/cp -p (\S+) (\S+)/)?.[2]
      if (!src || !dst) return { code: 0, stdout: '', stderr: '' }
      try {
        await fsp.copyFile(src, dst)
        return { code: 0, stdout: '', stderr: '' }
      } catch {
        return { code: 1, stdout: '', stderr: `cp: cannot stat '${src}'` }
      }
    }
    if (cmd.startsWith('ln -sfn ') || cmd.startsWith('test -s ')) return { code: 0, stdout: '', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const io: any = {
    exec,
    fetchCheckRuns: async () => controls.checkRuns,
    now: () => 1_700_000_000_000,
    sleep: async () => {}, // tests never actually wait
    selfPid: () => 4242,
    exists: (p: string) => fsp.access(p).then(() => true, () => false),
    writeExclusive: (p: string, value: unknown) =>
      fsp.writeFile(p, JSON.stringify(value), { flag: 'wx', mode: 0o600 }),
    readFile: async (p: string) => {
      if (p.endsWith('BUILD_ID') && !await fsp.access(p).then(() => true, () => false)) return 'test-build-id\n'
      return fsp.readFile(p, 'utf8')
    },
    readJson: async (p: string) => JSON.parse(await fsp.readFile(p, 'utf8')),
    writeJson: async (p: string, v: unknown) => {
      if (controls.manifestWriteFails && p.endsWith('deploy-manifest.json')) throw new Error('disk full')
      if (controls.manifestWriteFails && p.endsWith('deploy-manifests.jsonl')) throw new Error('disk full')
      await fsp.writeFile(p, JSON.stringify(v, null, 2) + '\n')
    },
    appendJsonl: async (p: string, v: unknown) => {
      if (controls.manifestWriteFails) throw new Error('disk full')
      await fsp.appendFile(p, JSON.stringify(v) + '\n')
    },
    rm: (p: string) => fsp.rm(p, { force: true, recursive: true }),
    mtime: async (p: string) => (await fsp.stat(p)).mtimeMs,
    readdir: (p: string) => fsp.readdir(p),
    currentReleaseDir: async () => `${root}/releases/aaaaaaa`,
    diskFreeMb: async () => 20000,
    releaseSizeMiB: async () => 1105,
    archiveSizeMiB: async () => 3,
    sameFile: async (a: string, b: string) => (await fsp.readFile(a)).equals(await fsp.readFile(b)),
    realpath: async (p: string) => fsp.realpath(p),
    pendingMigrations: async () => 0,
    migrationHead: async () => (controls.destructiveSql ? '20261112_drop_x' : '20261110230000_x'),
    stopApp: async () => calls.push('STOP-APP'),
    restartApp: async (dir: string) => calls.push(`RESTART-APP ${dir}`),
    appDbConnections: async () => 0,
    recordBaseline: async () => calls.push('RECORD-BASELINE'),
    healthProbe: async (probe: { name: string; expectedDir?: string }) => {
      calls.push(`PROBE ${probe.name}`)
      return probe.expectedDir?.endsWith('/aaaaaaa') ? controls.previousHealthOk : controls.healthOk
    },
  }
  return { io, calls, controls }
}

async function refuse(p: Promise<unknown>): Promise<DeployRefused> {
  try {
    await p
    throw new Error('expected refusal, got success')
  } catch (err) {
    if (err instanceof DeployRefused) return err as DeployRefused
    throw err
  }
}

async function exists(p: string): Promise<boolean> {
  return fsp.access(p).then(() => true, () => false)
}

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(tmpdir(), 'release-exec-'))
  await fsp.mkdir(`${root}/releases/aaaaaaa`, { recursive: true })
  await fsp.mkdir(`${root}/shared`, { recursive: true })
  // the current release must carry .env — the prep step copies it into the new dir
  await fsp.writeFile(`${root}/releases/aaaaaaa/.env`, 'DATABASE_URL=postgres://test\n', { mode: 0o600 })
  opts = {
    sha: 'bbbbbbb',
    requiredCheck: 'checks',
    repoDir: '/repo',
    releasesRoot: `${root}/releases`,
    sharedRoot: `${root}/shared`,
    origin: 'http://test',
    keepReleases: 2,
  }
})

afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true })
})

describe('admission gates', () => {
  it('refuses implicit refs (main / HEAD / branch names)', async () => {
    const { io } = makeIo()
    const err = await refuse(preflight({ ...opts, sha: 'main' }, io))
    expect(err.code).toBe('SHA_NOT_EXPLICIT')
    const err2 = await refuse(preflight({ ...opts, sha: 'HEAD' }, io))
    expect(err2.code).toBe('SHA_NOT_EXPLICIT')
  })

  it('refuses when the required check failed, is incomplete, or missing', async () => {
    const s = makeIo()
    s.controls.checkRuns = [{ name: 'checks', status: 'completed', conclusion: 'failure', head_sha: TGT_FULL }]
    expect((await refuse(preflight(opts, s.io))).code).toBe('CI_FAILED')
    const s2 = makeIo()
    s2.controls.checkRuns = [{ name: 'checks', status: 'in_progress', conclusion: '', head_sha: TGT_FULL }]
    expect((await refuse(preflight(opts, s2.io))).code).toBe('CI_INCOMPLETE')
    const s3 = makeIo()
    s3.controls.checkRuns = [{ name: 'lint', status: 'completed', conclusion: 'success', head_sha: TGT_FULL }]
    expect((await refuse(preflight(opts, s3.io))).code).toBe('CI_NO_RESULT')
  })

  it('refuses a green check that belongs to a different SHA', async () => {
    const s = makeIo()
    s.controls.checkRuns = [{ name: 'checks', status: 'completed', conclusion: 'success', head_sha: 'c'.repeat(40) }]
    const err = await refuse(preflight(opts, s.io))
    expect(err.code).toBe('CI_SHA_MISMATCH')
  })

  it('refuses a destructive migration without an explicit maintenance plan', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    const err = await refuse(preflight(opts, s.io))
    expect(err.code).toBe('MIGRATION_NEEDS_MAINTENANCE')
  })

  it('refuses when free disk is below the floor', async () => {
    const s = makeIo()
    s.io.diskFreeMb = async () => 100
    const err = await refuse(preflight(opts, s.io))
    expect(err.code).toBe('DISK_LOW')
  })

  it('refuses when the current release cannot be resolved', async () => {
    const s = makeIo()
    s.io.currentReleaseDir = async () => ''
    const err = await refuse(preflight(opts, s.io))
    expect(err.code).toBe('NO_CURRENT_RELEASE')
  })
})

describe('dry-run / preflight has no production side effects', () => {
  it('never builds, migrates, switches or restarts', async () => {
    const s = makeIo()
    const result = await preflight(opts, s.io)
    expect(result.sha).toBe(TGT_FULL)
    expect(result.plan.migrationCls).toBe('none')
    const dangerous = s.calls.filter((c) => /npm (ci|run build)|prisma migrate deploy|RESTART-APP|STOP-APP|cp -p .*\.env|ln -sfn/.test(c))
    expect(dangerous).toEqual([])
  })
})

describe('release preparation matches the live deployment shape', () => {
  it('stages .env copy, shared uploads symlinks and logs dir before build', async () => {
    const s = makeIo()
    s.io.fetchCheckRuns = async (_sha: string, mode: { retained: boolean }) => {
      expect(mode.retained).toBe(false)
      return GOOD_CHECK.map((check) => ({ ...check, workflowRunId: 123, workflowRunAttempt: 2 }))
    }
    const result = await deploy(opts, s.io)
    expect(result.ok).toBe(true)
    expect(result.manifest).toMatchObject({ workflowRunId: 123, workflowRunAttempt: 2 })
    const prep = s.calls.find((c) => c.startsWith('cp -p ') && c.includes('/.env'))
    expect(prep).toContain(`cp -p ${root}/releases/aaaaaaa/.env ${root}/releases/bbbbbbb/.env`)
    // prep is one chained command; assert on its parts
    expect(s.calls.some((c) => c.includes(`ln -sfn ${root}/shared/uploads`) && c.includes('public/uploads'))).toBe(true)
    expect(s.calls.some((c) => c.includes(`ln -sfn ${root}/shared/private-uploads`) && c.includes('private-uploads'))).toBe(true)
    expect(s.calls.some((c) => c.includes(`mkdir -p ${root}/releases/bbbbbbb/logs`))).toBe(true)
    // the copied .env really landed in the new release dir
    expect(await fsp.readFile(`${root}/releases/bbbbbbb/.env`, 'utf8')).toContain('DATABASE_URL=postgres://test')
  })

  it('a missing .env in the current release aborts before any build', async () => {
    const s = makeIo()
    await fsp.rm(`${root}/releases/aaaaaaa/.env`)
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('RELEASE_PREP_FAILED')
    expect(s.calls.filter((c) => c.includes('npm ci'))).toEqual([])
  })
})

describe('deploy failure containment', () => {
  it('build failure leaves the online version untouched', async () => {
    const s = makeIo()
    s.controls.buildFails = true
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('BUILD_FAILED')
    expect(s.calls).not.toContainEqual(expect.stringMatching(/^RESTART-APP/))
  })

  it('manifest write failure aborts BEFORE the switch', async () => {
    const s = makeIo()
    s.controls.manifestWriteFails = true
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('MANIFEST_WRITE_FAILED')
    expect(s.calls).not.toContainEqual(expect.stringMatching(/^RESTART-APP/))
    // lock released despite abort
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('destructive deploy with maintenance plan runs the window sequence in order and clears the flag on success', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    const result = await deploy({ ...opts, withMaintenance: true }, s.io)
    expect(result.ok).toBe(true)
    const stopIdx = s.calls.findIndex((c) => c === 'STOP-APP')
    const baselineIdx = s.calls.findIndex((c) => c === 'RECORD-BASELINE')
    const migrateIdx = s.calls.findIndex((c) => c.includes('prisma migrate deploy'))
    const switchIdx = s.calls.findIndex((c) => c === `RESTART-APP ${root}/releases/bbbbbbb`)
    const clearIdx = s.calls.findIndex((c) => c === `rm -f ${root}/shared/maintenance.flag`)
    expect(stopIdx).toBeGreaterThan(-1)
    expect(baselineIdx).toBeGreaterThan(stopIdx)
    expect(migrateIdx).toBeGreaterThan(baselineIdx)
    expect(switchIdx).toBeGreaterThan(migrateIdx)
    expect(clearIdx).toBeGreaterThan(switchIdx)
    // success concludes the run: flag gone, journal gone, lock gone
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(false)
    expect(await exists(`${root}/releases/bbbbbbb/.deploy-state.json`)).toBe(false)
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('refuses to migrate when the app still holds DB connections in the window', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.io.appDbConnections = async () => 3
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('WRITE_STOP_FAILED')
    expect(s.calls).not.toContainEqual(expect.stringContaining('prisma migrate deploy'))
  })

  it('a broken write-stop probe never authorizes migration and restores the old release', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.io.appDbConnections = async () => { throw new Error('psql failed') }
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('WRITE_STOP_FAILED')
    expect(s.calls).not.toContainEqual(expect.stringContaining('prisma migrate deploy'))
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(false)
  })

  it('a pre-switch window failure restores the current app and clears the flag', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.io.appDbConnections = async () => 3 // WRITE_STOP_FAILED after stop
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('WRITE_STOP_FAILED')
    // recovery: current app back up (last RESTART-APP targets the OLD dir), flag cleared
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(false)
    expect((err.detail as { maintenanceRecovery?: { appRestarted: boolean } }).maintenanceRecovery?.appRestarted).toBe(true)
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('migration failure inside the window also restores the current app', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_add/migration.sql']
    s.controls.migrateFails = true
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('MIGRATION_FAILED')
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(false)
  })

  it('DESTRUCTIVE migration failure keeps maintenance: no restart, flag stays UP, needs-manual', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.controls.migrateFails = true
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('MIGRATION_FAILED')
    expect(err.message).toContain('destructive-migration guard')
    // the old version must NOT be brought back against a possibly migrated DB
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP'))).toEqual([])
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(true)
    const journal = JSON.parse(await fsp.readFile(`${root}/releases/bbbbbbb/.deploy-state.json`, 'utf8')) as { phases: { phase: string }[] }
    expect(journal.phases.at(-1)?.phase).toBe('needs-manual')
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('manifest write failure AFTER a destructive migration keeps maintenance and leaves the app stopped', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.controls.manifestWriteFails = true
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('MANIFEST_WRITE_FAILED')
    expect(err.message).toContain('destructive-migration guard')
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP'))).toEqual([])
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(true)
    const journal = JSON.parse(await fsp.readFile(`${root}/releases/bbbbbbb/.deploy-state.json`, 'utf8')) as { phases: { phase: string }[] }
    expect(journal.phases.at(-1)?.phase).toBe('needs-manual')
  })

  it('WRITE_STOP failure BEFORE any migration still restores the current app (DB untouched)', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.io.appDbConnections = async () => 3
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('WRITE_STOP_FAILED')
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(false)
  })
})

describe('health-check and rollback decisions', () => {
  it('additive deploy: health failure re-registers the previous release, never the DB', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_add/migration.sql']
    s.controls.healthOk = false
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('HEALTH_FAILED_ROLLED_BACK')
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect(s.calls).not.toContainEqual(expect.stringContaining('pg_restore'))
    // rollback concludes the run too: journal and lock gone
    expect(await exists(`${root}/releases/bbbbbbb/.deploy-state.json`)).toBe(false)
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('maintenance-window additive deploy: health failure ALSO clears the flag', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_add/migration.sql']
    s.controls.healthOk = false
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('HEALTH_FAILED_ROLLED_BACK')
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(false)
  })

  it('destructive deploy: health failure does NOT blind-rollback and KEEPS the flag for manual triage', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_drop/migration.sql']
    s.controls.destructiveSql = true
    s.controls.healthOk = false
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('HEALTH_FAILED_NO_ROLLBACK')
    // new version stays up for manual triage and writes stay closed
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/bbbbbbb`)
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(true)
    const journal = JSON.parse(await fsp.readFile(`${root}/releases/bbbbbbb/.deploy-state.json`, 'utf8')) as { phases: { phase: string }[] }
    expect(journal.phases.at(-1)?.phase).toBe('needs-manual')
  })

  it('does not declare recovery or clear its write-stop flag when the prior app is not healthy', async () => {
    const s = makeIo()
    s.controls.migrationDiff = ['prisma/migrations/20261112_add/migration.sql']
    s.controls.healthOk = false
    s.controls.previousHealthOk = false
    const err = await refuse(deploy({ ...opts, withMaintenance: true }, s.io))
    expect(err.code).toBe('SWITCH_RECOVERY_FAILED')
    expect(await exists(`${root}/shared/maintenance.flag`)).toBe(true)
    expect(await exists(`${root}/releases/aaaaaaa/.env`)).toBe(true)
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('binds the acceptance to the actual running target and checks the prior target after rollback', async () => {
    const s = makeIo()
    const attempts: string[] = []
    const normal = s.io.healthProbe
    s.io.healthProbe = async (probe: { name: string; expectedDir?: string; buildId?: string }) => {
      if (probe.name === 'runtime-identity') {
        attempts.push(`${probe.expectedDir}|${probe.buildId}`)
        return !probe.expectedDir?.endsWith('/bbbbbbb') // wrong live cwd, while all URLs still return 200
      }
      return normal(probe)
    }
    expect((await refuse(deploy(opts, s.io))).code).toBe('HEALTH_FAILED_ROLLED_BACK')
    expect(attempts).toEqual([
      `${root}/releases/bbbbbbb|test-build-id`, `${root}/releases/aaaaaaa|test-build-id`,
    ])
  })

  it('successful deploy writes a manifest with sha, buildId and acceptance', async () => {
    const s = makeIo()
    const result = await deploy(opts, s.io)
    expect(result.ok).toBe(true)
    const manifest = JSON.parse(await fsp.readFile(`${root}/releases/bbbbbbb/deploy-manifest.json`, 'utf8')) as Record<string, unknown>
    expect(manifest['sha']).toBe(TGT_FULL)
    expect(manifest['buildId']).toBe('test-build-id')
    expect(manifest['previousRunning']).toEqual({ dir: `${root}/releases/aaaaaaa`, sha: CUR_FULL })
    expect((manifest['acceptance'] as { ok: boolean }).ok).toBe(true)
    const ledger = await fsp.readFile(`${root}/shared/deploy-manifests.jsonl`, 'utf8')
    expect(ledger.trim().split('\n').length).toBeGreaterThanOrEqual(1)
  })
})

describe('retention and concurrency', () => {
  it('keeps the live release and its predecessor, removes older ones', async () => {
    const s = makeIo()
    // three pre-existing releases: aaaaaaa is current-predecessor, ccccccc/ddddddd are stale
    for (const name of ['ccccccc', 'ddddddd']) {
      await fsp.mkdir(`${root}/releases/${name}`)
      const past = new Date(Date.now() - 10 * 24 * 3600 * 1000)
      await fsp.utimes(`${root}/releases/${name}`, past, past)
    }
    const result = await deploy(opts, s.io)
    expect(result.ok).toBe(true)
    const remaining = (await fsp.readdir(`${root}/releases`)).filter((d) => /^[0-9a-f]{7,40}$/.test(d)).sort()
    expect(remaining).toEqual(['aaaaaaa', 'bbbbbbb'])
  })

  it('admits exactly one simultaneous release on an initially unlocked directory', async () => {
    const s = makeIo()
    const path = `${root}/releases/.deploy-lock`
    const realExists = s.io.exists
    // On the old check-then-write path, make both contenders observe "free".
    // The exclusive create path never consults exists() to claim the lock.
    let readers = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    s.io.exists = async (p: string) => {
      if (p !== path) return realExists(p)
      if (++readers === 2) release()
      await gate
      return false
    }
    const results = await Promise.allSettled([deploy(opts, s.io), deploy(opts, s.io)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'DEPLOY_LOCKED' },
    })
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP'))).toHaveLength(1)
  })

  it('refuses to reclaim an active, stale-looking, or unreadable lock and leaves it intact', async () => {
    const lock = `${root}/releases/.deploy-lock`
    for (const value of [JSON.stringify({ pid: 999, sha: 'b'.repeat(40), ts: 1 }), 'not-json{', '']) {
      await fsp.writeFile(lock, value)
      const s = makeIo()
      expect((await refuse(deploy(opts, s.io))).code).toBe('DEPLOY_LOCKED')
      expect(await fsp.readFile(lock, 'utf8')).toBe(value)
      expect(s.calls.find((c) => /mkdir|npm ci|STOP-APP|RESTART-APP/.test(c))).toBeUndefined()
    }
  })

  it('an interrupted deploy (state journal present) requires explicit --resume', async () => {
    const s = makeIo()
    await fsp.mkdir(`${root}/releases/bbbbbbb`, { recursive: true })
    await fsp.writeFile(`${root}/releases/bbbbbbb/.deploy-state.json`, JSON.stringify({ phases: [{ phase: 'prepared' }] }))
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('DEPLOY_INTERRUPTED')
    // the lock does not leak across the refusal
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)

    const s2 = makeIo()
    const result = await deploy({ ...opts, resume: true }, s2.io)
    expect(result.ok).toBe(true)
  })
})

describe('git runs against the explicit repo dir, never the shell cwd', () => {
  it('every git invocation carries -C repoDir', async () => {
    const s = makeIo()
    await deploy(opts, s.io)
    const gits = s.calls.filter((c) => c.startsWith('git ') || c.includes(' git '))
    expect(gits.length).toBeGreaterThan(0)
    for (const c of gits) expect(c).toMatch(/(^|&&\s*env.*? )?git -C \/repo /)
    expect(s.calls.filter((c) => /^git(?! -C)/.test(c))).toEqual([])
  })
})

describe('pm2 start failure after delete restores the previous release', () => {
  it('switch failure brings the CURRENT app back up and refuses with SWITCH_FAILED', async () => {
    const s = makeIo()
    // delete succeeds (recorded), start of the NEW dir fails, start of the OLD dir works
    let failNext = true
    s.io.restartApp = async (dir: string) => {
      if (failNext && dir.endsWith('bbbbbbb')) {
        failNext = false
        throw new Error('pm2 re-register failed: boom')
      }
      s.calls.push(`RESTART-APP ${dir}`)
    }
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('SWITCH_FAILED')
    const restarts = s.calls.filter((c) => c.startsWith('RESTART-APP'))
    expect(restarts.at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect((err.detail as { recovery?: { previousRestarted: boolean } }).recovery?.previousRestarted).toBe(true)
    expect(await exists(`${root}/releases/.deploy-lock`)).toBe(false)
  })

  it('switch failure with both start attempts failing requires manual intervention', async () => {
    const s = makeIo()
    const attempts: string[] = []
    s.io.restartApp = async (dir: string) => {
      attempts.push(dir)
      throw new Error('pm2 start failed')
    }
    const err = await refuse(deploy(opts, s.io))
    expect(err.code).toBe('SWITCH_FAILED')
    expect(err.message).toContain('manual intervention required')
    expect(err.detail).toMatchObject({
      recovery: { previousRestarted: false, restartError: 'Error: pm2 start failed' },
    })
    expect(attempts).toEqual([`${root}/releases/bbbbbbb`, `${root}/releases/aaaaaaa`])
  })
})

async function retainedFixture() {
  const dir = `${root}/releases/bbbbbbb`
  for (const p of ['.next', 'node_modules/next/dist/bin', 'public']) await fsp.mkdir(`${dir}/${p}`, { recursive: true })
  for (const p of ['uploads', 'private-uploads']) await fsp.mkdir(`${root}/shared/${p}`)
  await fsp.symlink(`${root}/shared/uploads`, `${dir}/public/uploads`)
  await fsp.symlink(`${root}/shared/private-uploads`, `${dir}/private-uploads`)
  await fsp.copyFile(`${root}/releases/aaaaaaa/.env`, `${dir}/.env`)
  await fsp.writeFile(`${dir}/node_modules/next/dist/bin/next`, 'runtime marker')
  await fsp.writeFile(`${dir}/.next/BUILD_ID`, 'retained-build\n')
  const manifest = { schema: 1, sha: TGT_FULL, buildId: 'retained-build', migrationHeadAfter: '20261110230000_x', acceptance: { ok: true } }
  await fsp.writeFile(`${dir}/deploy-manifest.json`, JSON.stringify(manifest))
  return { dir, manifest }
}

describe('operation-specific disk budgets', () => {
  it('admits a new build at 4099 MiB with the observed 1105 MiB tree and 3 MiB archive', async () => {
    const s = makeIo()
    s.io.diskFreeMb = async () => 4099
    const pre = await preflight(opts, s.io)
    expect(pre.mode).toBe('build')
    expect(pre.space).toMatchObject({ measuredRuntimeMiB: 1105, runtimeMiB: 1152, buildMiB: 2304, scratchMiB: 768, reserveMiB: 1024 })
    expect(pre.space.releases.requiredMiB).toBe(4099)
    expect((await deploy(opts, s.io)).ok).toBe(true)
    const build = s.calls.filter((c) => /npm ci|prisma generate|npm run build/.test(c) && c.includes('cd '))
    expect(build).toHaveLength(3)
    expect(build.every((c) => c.includes('.release-build/tmp') && c.includes('.release-build/npm'))).toBe(true)
    expect(await exists(`${root}/releases/bbbbbbb/.release-build`)).toBe(false)
  })

  it('raises the build budget with the measured tree and refuses one MiB below it', async () => {
    const s = makeIo()
    s.io.releaseSizeMiB = async () => 2400
    s.io.archiveSizeMiB = async () => 15
    s.io.diskFreeMb = async () => 6606
    const error = await refuse(deploy(opts, s.io))
    expect(error.code).toBe('DISK_LOW')
    expect(error.detail).toMatchObject({ requiredMiB: 6607, freeMiB: 6606 })
    expect(s.calls.find((c) => /npm ci|STOP-APP|RESTART-APP/.test(c))).toBeUndefined()
  })

  it('checks the shared ledger independently, and refuses invalid measurement', async () => {
    const s = makeIo()
    s.io.diskFreeMb = async (p: string) => p.endsWith('/shared') ? 127 : 5000
    expect((await refuse(preflight(opts, s.io))).detail).toMatchObject({ stage: 'release ledger', requiredMiB: 128 })
    s.io.releaseSizeMiB = async () => 0
    expect((await refuse(preflight(opts, s.io))).code).toBe('DISK_MEASURE_FAILED')
  })

  it('fails before builds or switches if disk fills between admission and npm ci', async () => {
    const s = makeIo()
    s.io.diskFreeMb = async (p: string) => p.endsWith('/bbbbbbb') ? 2000 : 6480
    const error = await refuse(deploy(opts, s.io))
    expect(error.code).toBe('DISK_LOW')
    expect(error.detail).toMatchObject({ stage: 'before npm ci' })
    expect(s.calls.find((c) => /npm ci|STOP-APP|RESTART-APP/.test(c))).toBeUndefined()
    expect(await fsp.readFile(`${root}/releases/aaaaaaa/.env`, 'utf8')).toBe('DATABASE_URL=postgres://test\n')
    expect(await exists(`${root}/releases/bbbbbbb/.release-build`)).toBe(false)
  })
})

describe('verified retained switches', () => {
  it('uses the same CI/PM2/health route without rebuild or artifact mutation; 512 MiB is enough', async () => {
    const { dir, manifest } = await retainedFixture()
    const s = makeIo()
    s.io.diskFreeMb = async () => 512
    s.io.releaseSizeMiB = async () => { throw new Error('must not size a quiet switch as a build') }
    expect((await refuse(preflight(opts, s.io))).code).toBe('RELEASE_ALREADY_EXISTS')
    s.io.fetchCheckRuns = async (_sha: string, mode: { retained: boolean }) => {
      expect(mode.retained).toBe(true)
      return GOOD_CHECK
    }
    const result = await deploy({ ...opts, reuseBuilt: true }, s.io)
    expect(result.manifest).toMatchObject({ mode: 'retained', buildId: 'retained-build', acceptance: { ok: true } })
    expect(s.calls).toContain(`RESTART-APP ${dir}`)
    expect(s.calls.filter((c) => c.startsWith('PROBE '))).toHaveLength(5)
    expect(s.calls.find((c) => /archive |npm ci|npm run build|prisma (generate|migrate deploy)|cp -p/.test(c))).toBeUndefined()
    expect(JSON.parse(await fsp.readFile(`${dir}/deploy-manifest.json`, 'utf8'))).toEqual(manifest)
    expect(await exists(`${root}/releases/aaaaaaa`)).toBe(true)
  })

  it('fails closed on changed environment, database head, or insufficient switch space', async () => {
    const { dir } = await retainedFixture()
    const s = makeIo()
    s.io.diskFreeMb = async () => 511
    const o = { ...opts, reuseBuilt: true }
    expect((await refuse(preflight(o, s.io))).detail).toMatchObject({ stage: 'retained switch', requiredMiB: 512 })
    await fsp.writeFile(`${dir}/.env`, 'not the current environment')
    const wrongEnv = await refuse(preflight(o, s.io))
    expect(wrongEnv.code).toBe('RETAINED_NOT_VERIFIED')
    expect(wrongEnv.message).not.toContain('not the current environment')
    await fsp.copyFile(`${root}/releases/aaaaaaa/.env`, `${dir}/.env`)
    s.io.migrationHead = async () => 'unexpected_head'
    expect((await refuse(preflight(o, s.io))).code).toBe('RETAINED_SCHEMA_MISMATCH')
    s.controls.migrationDiff = ['prisma/migrations/new/migration.sql']
    expect((await refuse(preflight(o, s.io))).code).toBe('RETAINED_SCHEMA_MISMATCH')
    s.controls.migrationDiff = ['prisma/schema.prisma']
    expect((await refuse(preflight(o, s.io))).code).toBe('RETAINED_SCHEMA_MISMATCH')
    s.controls.migrationDiff = []
    s.io.pendingMigrations = async () => null
    expect((await refuse(preflight(o, s.io))).code).toBe('CURRENT_SCHEMA_UNVERIFIED')
  })

  it('rejects wrong CI or a mismatched BUILD_ID and does not rebuild', async () => {
    const { dir } = await retainedFixture()
    const s = makeIo()
    s.controls.checkRuns = []
    const o = { ...opts, reuseBuilt: true }
    expect((await refuse(preflight(o, s.io))).code).toBe('CI_NO_RESULT')
    s.controls.checkRuns = GOOD_CHECK
    await fsp.writeFile(`${dir}/.next/BUILD_ID`, 'different')
    expect((await refuse(preflight(o, s.io))).code).toBe('RETAINED_NOT_VERIFIED')
  })

  it('failed retained health restores previous app, leaves pre-existing maintenance and artifacts unchanged', async () => {
    const { dir, manifest } = await retainedFixture()
    const s = makeIo()
    s.controls.healthOk = false
    await fsp.writeFile(`${root}/shared/maintenance.flag`, 'operator gate')
    expect((await refuse(deploy({ ...opts, reuseBuilt: true }, s.io))).code).toBe('HEALTH_FAILED_ROLLED_BACK')
    expect(s.calls.filter((c) => c.startsWith('RESTART-APP')).at(-1)).toBe(`RESTART-APP ${root}/releases/aaaaaaa`)
    expect(await fsp.readFile(`${root}/shared/maintenance.flag`, 'utf8')).toBe('operator gate')
    expect(JSON.parse(await fsp.readFile(`${dir}/deploy-manifest.json`, 'utf8'))).toEqual(manifest)
  })

  it('refuses to resume over an accepted release and never deletes it', async () => {
    const { dir } = await retainedFixture()
    const s = makeIo()
    await fsp.writeFile(`${dir}/.deploy-state.json`, JSON.stringify({ phases: [{ phase: 'prepared' }] }))
    expect((await refuse(deploy({ ...opts, resume: true }, s.io))).code).toBe('DEPLOY_INTERRUPTED')
    expect(await exists(`${dir}/deploy-manifest.json`)).toBe(true)
  })
})

it('never restarts the old release when switch fails after destructive migration', async () => {
  const s = makeIo()
  s.controls.migrationDiff = ['prisma/migrations/drop/migration.sql']
  s.controls.destructiveSql = true
  const starts: string[] = []
  s.io.restartApp = async (dir: string) => { starts.push(dir); throw new Error('switch failed') }
  expect((await refuse(deploy({ ...opts, withMaintenance: true }, s.io))).code).toBe('SWITCH_FAILED_NO_ROLLBACK')
  expect(starts).toEqual([`${root}/releases/bbbbbbb`])
  expect(await exists(`${root}/shared/maintenance.flag`)).toBe(true)
})

it('CLI recognizes --reuse-built and refuses mixing it with --resume before any live checks', () => {
  const cli = fileURLToPath(new URL('../scripts/release/cli.mjs', import.meta.url))
  const result = spawnSync(process.execPath, [cli, 'preflight', '--sha', TGT_FULL, '--reuse-built', '--resume'], {
    encoding: 'utf8', timeout: 3000,
  })
  expect(result.status).toBe(2)
  expect(result.stderr).toContain('mutually exclusive')
})

it('a journal write running out of space after switch re-registers the previous release', async () => {
  const s = makeIo()
  const writeJson = s.io.writeJson
  s.io.writeJson = async (p: string, v: { phases?: { phase: string }[] }) => {
    if (v.phases?.at(-1)?.phase === 'switched') throw new Error('ENOSPC')
    return writeJson(p, v)
  }
  expect((await refuse(deploy(opts, s.io))).code).toBe('ACCEPTANCE_FAILED_ROLLED_BACK')
  expect(s.calls.filter((c) => c.startsWith('RESTART-APP'))).toEqual([
    `RESTART-APP ${root}/releases/bbbbbbb`, `RESTART-APP ${root}/releases/aaaaaaa`,
  ])
})
