/**
 * Release executor — the gated pipeline behind cas.cool's existing
 * release-directory deployment (git-archive build or verified retained build →
 * PM2 re-register). This module is pure orchestration: every side effect
 * (shell, HTTP, filesystem, GitHub API, clock) arrives through an injected
 * `io` object so tests can drive it against temp directories and scripted
 * commands without touching production.
 *
 * Hard rules encoded here (batch B contract):
 *  - an explicit git SHA is required; symbolic refs ("main", "HEAD") are
 *    rejected so a deploy can never silently mean "latest main"
 *  - the target SHA must carry a COMPLETED + SUCCESS result for the exact
 *    check name, and every considered check run must match that same SHA
 *  - preflight/dry-run never invokes build, install, migration or service
 *    commands — the code path simply does not contain them
 *  - a failed health check re-registers the previous release for backward-compatible
 *    deploys, but NEVER blind-rolls-back code after a destructive migration
 *  - the machine-readable manifest is written BEFORE the switch; a manifest
 *    write failure aborts the deploy with the online version untouched
 */

export class DeployRefused extends Error {
  /**
   * @param {string} code machine-readable refusal code
   * @param {string} message human explanation
   * @param {unknown} [detail] structured evidence
   */
  constructor(code, message, detail) {
    super(`${code}: ${message}`)
    this.code = code
    this.detail = detail
  }
}

const SHA_RE = /^[0-9a-f]{7,40}$/
const DESTRUCTIVE_SQL = [
  /\bDROP\s+TABLE\b/i,
  /\bDROP\s+COLUMN\b/i,
  /\bTRUNCATE\b/i,
  /\bALTER\s+COLUMN\b[^;]*\bTYPE\b/i,
  /\bDROP\s+INDEX\b/i,
  /\bCREATE\s+OR\s+REPLACE\b[^;]*\bRETURNS\b[^;]*\bAS\b\s*\$/i,
]

/** Migration risk classes, ordered by required ceremony. */
export const MIGRATION_CLASS = {
  NONE: 'none',
  ADDITIVE: 'additive',
  DESTRUCTIVE: 'destructive',
}

/**
 * @param {string} raw ref-like argument as given by the operator
 * @param {import('./io-types.ts').Io} io
 * @returns {Promise<string>} full 40-char sha
 */
export async function resolveSha(raw, io, repoDir = '.') {
  if (!SHA_RE.test(raw)) {
    throw new DeployRefused(
      'SHA_NOT_EXPLICIT',
      `refusing implicit ref "${raw}" — pass an explicit commit SHA (7-40 hex)`,
    )
  }
  const r = await io.exec(`git -C ${repoDir} rev-parse --verify ${raw}^{commit}`)
  if (r.code !== 0) {
    throw new DeployRefused('SHA_UNKNOWN', `commit ${raw} not found in local git`, r.stderr)
  }
  const full = r.stdout.trim()
  if (full.length !== 40) {
    throw new DeployRefused('SHA_AMBIGUOUS', `resolved "${raw}" to non-commit object ${full}`)
  }
  return full
}

/**
 * CI admission gate. Every considered check run must belong to the exact
 * target SHA; a green run from any other SHA is not accepted as substitute.
 * @param {string} fullSha
 * @param {string} requiredCheck exact GitHub check name
 */
export async function ciGate(fullSha, requiredCheck, io, { retained = false } = {}) {
  const runs = await io.fetchCheckRuns(fullSha, { retained })
  const matching = runs.filter((run) => run.name === requiredCheck)
  if (matching.length === 0) {
    throw new DeployRefused('CI_NO_RESULT', `no check named "${requiredCheck}" for ${fullSha.slice(0, 8)}`, {
      available: runs.map((run) => run.name),
    })
  }
  for (const run of matching) {
    if (run.head_sha !== fullSha) {
      throw new DeployRefused('CI_SHA_MISMATCH', `check "${requiredCheck}" reports head ${run.head_sha}, not ${fullSha}`, run)
    }
    if (run.status !== 'completed') {
      throw new DeployRefused('CI_INCOMPLETE', `check "${requiredCheck}" is ${run.status} (must be completed)`, run)
    }
    if (run.conclusion !== 'success') {
      throw new DeployRefused('CI_FAILED', `check "${requiredCheck}" concluded "${run.conclusion}"`, run)
    }
  }
  return {
    check: requiredCheck,
    runs: matching.length,
    sha: fullSha,
    ...(matching[0].workflowRunId ? {
      workflowRunId: matching[0].workflowRunId,
      workflowRunAttempt: matching[0].workflowRunAttempt,
    } : {}),
  }
}

/**
 * Classify migration risk between the currently running SHA and the target.
 * @returns {Promise<{cls: string, added: string[], destructive: string[]}>}
 */
export async function classifyMigrations(currentSha, targetSha, io, repoDir = '.') {
  if (!currentSha) return { cls: MIGRATION_CLASS.NONE, added: [], destructive: [], schemaChanged: false }
  const r = await io.exec(`git -C ${repoDir} diff --name-only ${currentSha} ${targetSha} -- prisma/migrations prisma/schema.prisma prisma.config.ts`)
  if (r.code !== 0) {
    throw new DeployRefused('MIGRATION_DIFF_FAILED', 'git diff of migration dirs failed', r.stderr)
  }
  const changed = r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
  const added = changed.filter((l) => l.endsWith('migration.sql'))
  const schemaChanged = changed.length > added.length
  if (added.length === 0) return { cls: MIGRATION_CLASS.NONE, added, destructive: [], schemaChanged }
  const destructive = []
  for (const file of added) {
    const show = await io.exec(`git -C ${repoDir} show ${targetSha}:${file}`)
    if (show.code !== 0) {
      throw new DeployRefused('MIGRATION_READ_FAILED', `cannot read ${file}@${targetSha.slice(0, 8)}`, show.stderr)
    }
    if (DESTRUCTIVE_SQL.some((re) => re.test(show.stdout))) destructive.push(file)
  }
  return { cls: destructive.length > 0 ? MIGRATION_CLASS.DESTRUCTIVE : MIGRATION_CLASS.ADDITIVE, added, destructive, schemaChanged }
}

/**
 * Pure decision step — no io. Determines whether a controlled maintenance
 * window (write-stop + baseline) is required before the switch.
 */
export function planDeploy({ migrationCls, maintenanceRequested }) {
  const needsWindow = migrationCls === MIGRATION_CLASS.DESTRUCTIVE || maintenanceRequested === true
  if (migrationCls === MIGRATION_CLASS.DESTRUCTIVE && maintenanceRequested !== true) {
    throw new DeployRefused(
      'MIGRATION_NEEDS_MAINTENANCE',
      'destructive migration detected — refusing to deploy without an explicit maintenance plan (--with-maintenance + write-stop baseline)',
      {},
    )
  }
  return { migrationCls, needsWindow }
}

// 1,152 MiB rounds up the observed ~1.1 GiB production runtime tree. Treat a
// larger current tree as the new baseline, never as free space to reclaim.
// Budget two trees' worth for the candidate and install/build working files,
// then 768 MiB for cold package downloads + temp and 1 GiB of host headroom.
const MIN_RUNTIME_MIB = 1152
const COLD_SCRATCH_MIB = 768
const BUILD_RESERVE_MIB = 1024
const RETAINED_RESERVE_MIB = 512
const LEDGER_RESERVE_MIB = 128

async function diskGate({ where, requiredMiB, stage }, io) {
  const freeMiB = await io.diskFreeMb(where)
  if (!Number.isSafeInteger(freeMiB) || freeMiB < 0) {
    throw new DeployRefused('DISK_MEASURE_FAILED', `could not measure usable space on ${where}`)
  }
  if (freeMiB < requiredMiB) {
    throw new DeployRefused('DISK_LOW', `${stage}: ${freeMiB} MiB free, need ${requiredMiB} MiB on ${where}`, {
      stage, where, freeMiB, requiredMiB, missingMiB: requiredMiB - freeMiB,
    })
  }
  return { where, freeMiB, requiredMiB }
}

async function inspectRetained(dir, sha, currentDir, sharedRoot, io) {
  // An interrupted attempt or a manually copied release isn't a verified
  // artifact. The original successful manifest stays unchanged on reuse.
  try {
    const manifest = await io.readJson(`${dir}/deploy-manifest.json`)
    const buildId = (await io.readFile(`${dir}/.next/BUILD_ID`)).trim()
    if (manifest.schema !== 1 || manifest.sha !== sha || !buildId ||
        manifest.buildId !== buildId || manifest.acceptance?.ok !== true ||
        !await io.exists(`${dir}/node_modules/next/dist/bin/next`) ||
        !await io.sameFile(`${dir}/.env`, `${currentDir}/.env`) ||
        await io.realpath(`${dir}/public/uploads`) !== await io.realpath(`${sharedRoot}/uploads`) ||
        await io.realpath(`${dir}/private-uploads`) !== await io.realpath(`${sharedRoot}/private-uploads`)) {
      throw new Error('retained artifacts or runtime configuration do not match')
    }
    return { buildId, migrationHead: manifest.migrationHeadAfter }
  } catch {
    throw new DeployRefused('RETAINED_NOT_VERIFIED', 'retained release must have a matching successful SHA/BUILD_ID manifest, runtime dependencies, current .env and shared media links; it was not modified')
  }
}

async function spacePlan(opts, io, { currentDir, fullSha, retained }) {
  let measuredRuntimeMiB = null
  let runtimeMiB = 0
  let archiveMiB = 0
  if (!retained) {
    try {
      measuredRuntimeMiB = await io.releaseSizeMiB(currentDir)
      archiveMiB = await io.archiveSizeMiB(opts.repoDir ?? '.', fullSha)
    } catch {
      throw new DeployRefused('DISK_MEASURE_FAILED', 'unable to size the current release or measure the target archive; no guessed budget was used')
    }
    if (![measuredRuntimeMiB, archiveMiB].every((v) => Number.isSafeInteger(v) && v > 0)) {
      throw new DeployRefused('DISK_MEASURE_FAILED', 'invalid current-release or archive size; no guessed budget was used')
    }
    runtimeMiB = Math.max(measuredRuntimeMiB, MIN_RUNTIME_MIB)
  }
  const reserveMiB = retained ? RETAINED_RESERVE_MIB : BUILD_RESERVE_MIB
  const scratchMiB = retained ? 0 : COLD_SCRATCH_MIB
  const buildMiB = runtimeMiB * 2
  const requiredMiB = archiveMiB + buildMiB + scratchMiB + reserveMiB
  const releases = await diskGate({ where: opts.releasesRoot, requiredMiB, stage: retained ? 'retained switch' : 'new build' }, io)
  const shared = await diskGate({ where: opts.sharedRoot, requiredMiB: LEDGER_RESERVE_MIB, stage: 'release ledger' }, io)
  return { measuredRuntimeMiB, runtimeMiB, archiveMiB, buildMiB, scratchMiB, reserveMiB, releases, shared }
}

/**
 * Read-preflight: explicit SHA + CI gate + current production state.
 * Guaranteed side-effect free beyond read-only probes (git rev-parse, df,
 * readlink, read-only prisma migrate status on the CURRENT release).
 */
export async function preflight(opts, io) {
  if (opts.resume && opts.reuseBuilt) {
    throw new DeployRefused('RELEASE_MODE_CONFLICT', 'resume and reuse-built are mutually exclusive')
  }
  const repoDir = opts.repoDir ?? '.'
  const fullSha = await resolveSha(opts.sha, io, repoDir)
  const ci = await ciGate(fullSha, opts.requiredCheck, io, { retained: opts.reuseBuilt === true })
  const currentDir = await io.currentReleaseDir()
  if (!currentDir) {
    throw new DeployRefused('NO_CURRENT_RELEASE', 'cannot resolve the currently running release directory (PM2 cwd) — refusing to deploy blind')
  }
  const currentShort = currentDir.split('/').pop()
  const currentSha = await resolveSha(currentShort, io, repoDir)
  const dir = `${opts.releasesRoot}/${fullSha.slice(0, 7)}`
  if (currentSha === fullSha || currentDir === dir) {
    throw new DeployRefused('ALREADY_RUNNING', 'target is already running or has the same release directory; refusing to replace it in place')
  }
  const migrations = await classifyMigrations(currentSha, fullSha, io, repoDir)
  const plan = planDeploy({ migrationCls: migrations.cls, maintenanceRequested: opts.withMaintenance })
  if (opts.reuseBuilt && (migrations.cls !== MIGRATION_CLASS.NONE || migrations.schemaChanged)) {
    throw new DeployRefused('RETAINED_SCHEMA_MISMATCH', 'retained switch requires identical schema, config and migration tree; it does not run database migrations')
  }
  const journal = `${dir}/.deploy-state.json`
  if (await io.exists(journal)) {
    const state = await io.readJson(journal)
    const last = state.phases?.at(-1)?.phase
    if (!opts.resume || opts.reuseBuilt || !['staging', 'prepared', 'built'].includes(last) ||
        await io.exists(`${dir}/deploy-manifest.json`)) {
      throw new DeployRefused('DEPLOY_INTERRUPTED', `state journal exists at ${journal} — inspect it before continuing`, state)
    }
  } else if (!opts.reuseBuilt && await io.exists(dir)) {
    throw new DeployRefused('RELEASE_ALREADY_EXISTS', 'target directory already exists; an approved retained switch may reuse it, but a build must not overwrite it')
  }
  const retained = opts.reuseBuilt ? await inspectRetained(dir, fullSha, currentDir, opts.sharedRoot, io) : null
  const pending = await io.pendingMigrations(currentDir)
  if (pending !== 0) {
    throw new DeployRefused('CURRENT_SCHEMA_UNVERIFIED', 'the current release could not verify its database migration state; check Prisma migrate status before retrying')
  }
  if (retained) {
    const head = await io.migrationHead(opts.sharedRoot)
    if (!head || retained.migrationHead !== head) {
      throw new DeployRefused('RETAINED_SCHEMA_MISMATCH', 'retained release does not match the applied database migration head')
    }
  }
  const space = await spacePlan(opts, io, { currentDir, fullSha, retained })
  return {
    sha: fullSha,
    ci,
    dir,
    mode: retained ? 'retained' : 'build',
    retained,
    current: { dir: currentDir, sha: currentSha },
    migrations,
    plan,
    space,
    diskFreeMb: space.releases.freeMiB,
    pendingMigrationsOnCurrent: pending,
  }
}

/**
 * Full deploy. Order of operations is the contract; each phase marks the
 * state journal so an interrupted run is visible and never silently resumed.
 * @param {object} opts see preflight + { keepReleases?: number, resume?: boolean }
 */
export async function deploy(opts, io) {
  const lockPath = `${opts.releasesRoot}/.deploy-lock`
  // Read-only admission first. Repeat while locked: another deploy may have
  // changed the live SHA, target directory or free space in the meantime.
  const admitted = await preflight(opts, io)
  await acquireLock(lockPath, admitted.sha, io)
  let pre
  let journal
  const flag = `${opts.sharedRoot}/maintenance.flag`
  let ownsFlag = false
  let windowOpened = false
  let switched = false
  let restoreAttempted = false
  let destructiveMigrationAttempted = false
  const clearOwnedFlag = async () => {
    if (!ownsFlag) return false
    const result = await io.exec(`rm -f ${flag}`)
    if (result.code !== 0) throw new Error('could not clear release-owned maintenance flag')
    ownsFlag = false
    return true
  }
  const restorePrevious = async () => {
    restoreAttempted = true
    const dir = pre.current.dir
    const buildId = (await io.readFile(`${dir}/.next/BUILD_ID`)).trim()
    if (!buildId) throw new Error('previous release build marker is missing')
    await io.restartApp(dir)
    const recovery = await healthChecks(opts, io, dir, buildId)
    if (!recovery.ok) {
      throw new Error(`previous release checks failed: ${recovery.results.filter((r) => !r.ok).map((r) => r.probe).join(', ')}`)
    }
    // Reopen writes only after the old release is verifiably back.
    return clearOwnedFlag()
  }
  try {
    pre = await preflight(opts, io)
    const { dir, retained, space } = pre
    const short = pre.sha.slice(0, 7)
    journal = `${dir}/.deploy-state.json`
    let buildId = retained?.buildId
    if (!retained) {
      if (await io.exists(journal)) {
        // preflight validated explicit resume and ruled out manual-triage state.
        // Never count on workspace removal when measuring the budget.
        await io.rm(dir)
      }
      const mk = await io.exec(`mkdir -p ${dir}`)
      if (mk.code !== 0) throw new DeployRefused('RELEASE_PREP_FAILED', 'could not create candidate directory', mk.stderr)
      await phase(journal, 'staging', io)
      const archive = await io.exec(`set -o pipefail; git -C ${opts.repoDir ?? '.'} archive ${pre.sha} | tar -x -C ${dir}`)
      if (archive.code !== 0) throw new DeployRefused('RELEASE_PREP_FAILED', 'could not extract the exact candidate SHA', archive.stderr)
      const prep = await io.exec(
        `cp -p ${pre.current.dir}/.env ${dir}/.env && ` +
          `ln -sfn ${opts.sharedRoot}/uploads ${dir}/public/uploads && ` +
          `ln -sfn ${opts.sharedRoot}/private-uploads ${dir}/private-uploads && ` +
          `mkdir -p ${dir}/logs`,
      )
      if (prep.code !== 0) {
        throw new DeployRefused('RELEASE_PREP_FAILED', 'could not stage runtime files (.env copy / shared uploads symlinks / logs dir) — online version untouched', prep.stderr)
      }
      await phase(journal, 'prepared', io)
      const scratch = `${dir}/.release-build`
      const env = `TMPDIR=${scratch}/tmp npm_config_cache=${scratch}/npm XDG_CACHE_HOME=${scratch}/xdg`
      try {
        const work = await io.exec(`mkdir -p ${scratch}/tmp ${scratch}/npm`)
        if (work.code !== 0) throw new DeployRefused('BUILD_FAILED', 'could not create build scratch on the release filesystem', work.stderr)
        await diskGate({ where: dir, requiredMiB: space.buildMiB + space.scratchMiB + space.reserveMiB, stage: 'before npm ci' }, io)
        const build = await io.exec(`cd ${dir} && ${env} npm ci --no-audit --no-fund`, { timeoutMs: 600_000 })
        if (build.code !== 0) throw new DeployRefused('BUILD_FAILED', 'npm ci failed in release dir (online version untouched)', build.stderr)
        await diskGate({ where: dir, requiredMiB: space.runtimeMiB + space.reserveMiB, stage: 'before Prisma generation and Next build' }, io)
        const gen = await io.exec(`cd ${dir} && ${env} npx prisma generate`, { timeoutMs: 120_000 })
        if (gen.code !== 0) throw new DeployRefused('BUILD_FAILED', 'prisma generate failed (online version untouched)', gen.stderr)
        const b = await io.exec(`cd ${dir} && ${env} npm run build`, { envFile: `${dir}/.env`, timeoutMs: 900_000 })
        if (b.code !== 0) throw new DeployRefused('BUILD_FAILED', 'npm run build failed (online version untouched)', b.stderr)
        buildId = (await io.readFile(`${dir}/.next/BUILD_ID`)).trim()
        if (!buildId) throw new DeployRefused('BUILD_FAILED', 'candidate BUILD_ID is empty')
        await phase(journal, 'built', io)
      } finally {
        await io.rm(scratch)
      }
    }
    await diskGate({ where: dir, requiredMiB: space.reserveMiB, stage: 'before switch or migration' }, io)
    await diskGate({ where: opts.sharedRoot, requiredMiB: LEDGER_RESERVE_MIB, stage: 'before writing the release ledger' }, io)

    // 3) migration phase — class decides ceremony
    const migrationHeadBefore = await io.migrationHead(opts.sharedRoot)
    if (retained && migrationHeadBefore !== retained.migrationHead) {
      throw new DeployRefused('RETAINED_SCHEMA_MISMATCH', 'database migration head changed before the retained switch')
    }
    if (pre.plan.needsWindow) {
      if (!await io.exists(flag)) {
        const result = await io.exec(`touch ${flag}`)
        if (result.code !== 0) throw new DeployRefused('MAINTENANCE_FLAG_FAILED', 'could not establish the release maintenance window', result.stderr)
        ownsFlag = true
      }
      // the flag is UP from here on: if anything below fails (even pm2 stop
      // itself), the catch arm must clear it and bring the current app back
      windowOpened = true
      await io.stopApp()
      const readConnections = async () => {
        try {
          const count = await io.appDbConnections()
          if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid connection count')
          return count
        } catch {
          throw new DeployRefused('WRITE_STOP_FAILED', 'could not verify the database connection count after stopping the app — not migrating', {})
        }
      }
      let conns = await readConnections()
      for (let i = 0; conns !== 0 && i < 5; i++) {
        await io.sleep(1000) // the stopped app needs a moment to close its sockets
        conns = await readConnections()
      }
      if (conns !== 0) {
        throw new DeployRefused('WRITE_STOP_FAILED', `app still holds ${conns} DB connections after stop — not migrating`, { conns })
      }
      await io.recordBaseline(opts.sharedRoot)
    }
    if (pre.migrations.cls !== MIGRATION_CLASS.NONE) {
      if (pre.migrations.cls === MIGRATION_CLASS.DESTRUCTIVE) destructiveMigrationAttempted = true
      const m = await io.exec(`cd ${dir} && npx prisma migrate deploy`, { envFile: `${dir}/.env`, timeoutMs: 600_000 })
      if (m.code !== 0) {
        throw new DeployRefused('MIGRATION_FAILED', 'prisma migrate deploy failed — database left in migrated-or-partial state; DESTRUCTIVE: writes stay closed and the app stays stopped for manual triage (the old version must not reopen writes against a possibly incompatible schema)', m.stderr)
      }
    }
    const migrationHeadAfter = await io.migrationHead(opts.sharedRoot)
    await phase(journal, 'migrated', io)

    // 4) manifest BEFORE the switch — write failure must abort early
    const manifest = {
      schema: 1,
      sha: pre.sha,
      shortSha: short,
      buildId,
      mode: pre.mode,
      recordedAt: new Date(io.now()).toISOString(),
      ...(retained ? {} : { builtAt: new Date(io.now()).toISOString() }),
      migrationHeadBefore,
      migrationHeadAfter,
      migrationClass: pre.migrations.cls,
      migrations: pre.migrations.added,
      previousRunning: { dir: pre.current.dir, sha: pre.current.sha },
      requiredCheck: pre.ci.check,
      ...(pre.ci.workflowRunId ? { workflowRunId: pre.ci.workflowRunId, workflowRunAttempt: pre.ci.workflowRunAttempt } : {}),
      acceptance: null, // filled after health checks
    }
    try {
      if (!retained) await io.writeJson(`${dir}/deploy-manifest.json`, manifest)
      await io.appendJsonl(`${opts.sharedRoot}/deploy-manifests.jsonl`, manifest)
    } catch (err) {
      throw new DeployRefused('MANIFEST_WRITE_FAILED', 'could not persist deploy manifest — aborting BEFORE switch', String(err))
    }
    await phase(journal, 'manifested', io)

    // 5) switch = PM2 re-register on the new release dir. Production has NO
    // symlink that selects the live app: PM2 cwd identifies it. Re-registering
    // the app against the new release dir is the existing switch mechanism.
    // pm2 delete runs before pm2 start: if start fails, the app slot is
    // EMPTY — bring the CURRENT release back up before refusing.
    try {
      await io.restartApp(dir)
    } catch (switchErr) {
      if (destructiveMigrationAttempted) {
        throw new DeployRefused('SWITCH_FAILED_NO_ROLLBACK', 'could not start the new app after a destructive migration; the old app will not be restarted', String(switchErr))
      }
      const switchRecovery = { previousRestarted: false }
      try {
        await restorePrevious()
        switchRecovery.previousRestarted = true
      } catch (e) {
        switchRecovery.restartError = String(e)
      }
      throw new DeployRefused(
        'SWITCH_FAILED',
        switchRecovery.previousRestarted
          ? 'pm2 re-register of the new release failed — the PREVIOUS release was brought back up; the previous release passed origin checks'
          : 'pm2 re-register of the new release failed AND the previous release could not be verified — manual intervention required',
        { switchError: String(switchErr), recovery: switchRecovery },
      )
    }
    switched = true
    // Disk can still disappear during cutover. A failure to record/verify
    // the newly started app is a switch failure, not a successful deployment.
    let acceptance
    const persistAcceptance = async () => {
      if (retained) await io.appendJsonl(`${opts.sharedRoot}/deploy-manifests.jsonl`, manifest)
      else await io.writeJson(`${dir}/deploy-manifest.json`, manifest)
    }
    try {
      await phase(journal, 'switched', io)
      acceptance = await healthChecks(opts, io, dir, buildId)
      manifest.acceptance = acceptance
      if (!acceptance.ok) throw new Error('origin health checks failed')
      await persistAcceptance()
      await phase(journal, 'verified', io)
    } catch (err) {
      if (destructiveMigrationAttempted) {
        if (acceptance && !retained) await persistAcceptance().catch(() => {})
        await phase(journal, 'needs-manual', io).catch(() => {})
        throw new DeployRefused(
          acceptance?.ok === false ? 'HEALTH_FAILED_NO_ROLLBACK' : 'ACCEPTANCE_FAILED_NO_ROLLBACK',
          'could not verify the new app after a destructive migration; maintenance stays up for manual triage',
          { acceptance, error: String(err) },
        )
      }
      try {
        await restorePrevious()
      } catch (recoveryErr) {
        await phase(journal, 'needs-manual', io).catch(() => {})
        throw new DeployRefused('SWITCH_RECOVERY_FAILED', 'verification failed and the previous release could not be confirmed restarted — inspect the service and maintenance state', {
          error: String(err), recoveryError: String(recoveryErr),
        })
      }
      // Free-space errors must not prevent recovering the prior app.
      if (acceptance?.ok === false) await persistAcceptance().catch(() => {})
      await io.rm(journal).catch(() => {})
      throw new DeployRefused(
        acceptance?.ok === false ? 'HEALTH_FAILED_ROLLED_BACK' : 'ACCEPTANCE_FAILED_ROLLED_BACK',
        'verification failed — previous release verified healthy at the origin (no DB rollback attempted)',
        { acceptance, error: String(err) },
      )
    }

    // 7) retention — always keep the live dir plus keepReleases-1 predecessors,
    //    then conclude: clear the maintenance flag, journal and lock
    if (!retained) await retention(opts, pre, io)
    await clearOwnedFlag()
    await io.rm(journal)
    await io.rm(lockPath)
    return { ok: true, manifest, preflight: pre }
  } catch (err) {
    if (windowOpened && !switched && destructiveMigrationAttempted) {
      // A DESTRUCTIVE migration was attempted and the run failed before the
      // switch (migration error, manifest write failure, ...): the database
      // may be migrated or partially migrated. The old version must NOT
      // reopen writes. Maintenance flag stays UP, app stays STOPPED, human
      // triage required.
      await phase(journal, 'needs-manual', io).catch(() => {})
      await io.rm(lockPath).catch(() => {})
      if (err instanceof DeployRefused) {
        err.message += ' | destructive-migration guard: maintenance flag left UP and app left STOPPED — manual triage required'
      }
      throw err
    }
    if (windowOpened && !switched && !restoreAttempted) {
      // ANY failure between flag+stop and the switch (DeployRefused or a raw
      // io error like a broken baseline query) must undo the half-open
      // window: writes back on, current app back up.
      const recovery = { flagCleared: false, appRestarted: false }
      try {
        recovery.flagCleared = await restorePrevious()
        recovery.appRestarted = true
      } catch (e) {
        recovery.restartError = String(e)
      }
      if (err && typeof err === 'object' && 'detail' in err && err.detail && typeof err.detail === 'object') {
        err.detail.maintenanceRecovery = recovery
      } else if (err instanceof Error) {
        err.message += ` | maintenance-recovery=${JSON.stringify(recovery)}`
      }
    }
    await io.rm(lockPath).catch(() => {})
    throw err
  }
}

async function healthChecks(opts, io, dir, buildId) {
  const results = []
  // pm2 start returns long before next.js boots: HTTP probes must retry
  // within a bounded readiness window, or every healthy deploy would be
  // falsely rolled back.
  const probeWithRetry = async (probe, attempts = 15) => {
    for (let i = 0; i < attempts; i++) {
      try {
        if (await io.healthProbe(probe)) return true
      } catch { /* connection refused while booting — retry */ }
      await io.sleep(2000)
    }
    return false
  }
  const probes = [
    { name: 'home', kind: 'GET', url: `${opts.origin}/`, retry: true },
    { name: 'api', kind: 'GET', url: `${opts.origin}/api/posts?take=1`, retry: true },
    { name: 'mcp-initialize', kind: 'MCP', url: `${opts.origin}/mcp`, retry: true },
    { name: 'db', kind: 'DB', url: 'SELECT 1' },
    { name: 'runtime-identity', kind: 'RUNNING_BUILD', url: dir, buildId },
  ].map((probe) => ({ ...probe, expectedDir: dir }))
  for (const probe of probes) {
    try {
      const ok = probe.retry ? await probeWithRetry(probe) : await io.healthProbe(probe)
      results.push({ probe: probe.name, ok })
    } catch (err) {
      results.push({ probe: probe.name, ok: false, error: String(err) })
    }
  }
  return { ok: results.every((r) => r.ok), results, at: new Date(io.now()).toISOString() }
}

async function retention(opts, pre, io) {
  const keep = opts.keepReleases ?? 2
  const entries = await io.readdir(opts.releasesRoot)
  const candidates = entries.filter((e) => /^[0-9a-f]{7,40}$/.test(e))
  // compare on directory NAMES end to end — never mix paths and names in the keep set
  const mandatory = new Set([pre.sha.slice(0, 7), pre.current.dir.split('/').pop()])
  const withTime = []
  for (const name of candidates) {
    withTime.push({ name, mtime: await io.mtime(`${opts.releasesRoot}/${name}`) })
  }
  withTime.sort((a, b) => b.mtime - a.mtime)
  const keepSet = new Set(mandatory)
  for (const entry of withTime) {
    if (keepSet.size >= keep) break
    keepSet.add(entry.name)
  }
  const doomed = candidates.filter((name) => !keepSet.has(name))
  for (const name of doomed) {
    await io.exec(`rm -rf ${opts.releasesRoot}/${name}`)
  }
  return { kept: [...keepSet], removed: doomed }
}

async function acquireLock(lockPath, sha, io) {
  try {
    // One atomic filesystem claim. A different process could be between
    // creating the lock and writing its metadata: never reclaim it on sight.
    await io.writeExclusive(lockPath, { pid: io.selfPid(), sha, ts: io.now() })
  } catch (err) {
    if (err?.code !== 'EEXIST') {
      throw new DeployRefused('DEPLOY_LOCK_ERROR', 'cannot record exclusive deploy ownership; inspect the lock and disk before retrying', String(err))
    }
    const lock = await io.readJson(lockPath).catch(() => null)
    throw new DeployRefused(
      'DEPLOY_LOCKED',
      'another release may own the deployment lock; do not reclaim it until the process, journal and live version have been verified',
      lock && typeof lock === 'object' ? { pid: lock.pid, sha: lock.sha, ts: lock.ts } : undefined,
    )
  }
}

async function phase(journal, name, io) {
  const state = (await io.exists(journal)) ? await io.readJson(journal) : { phases: [] }
  state.phases.push({ phase: name, at: new Date(io.now()).toISOString() })
  await io.writeJson(journal, state)
}
