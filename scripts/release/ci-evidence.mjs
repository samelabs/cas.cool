// Only a successful push to main from this repository's CI workflow is
// release evidence. Commit check-runs alone do not identify that event.
const REPO = 'https://api.github.com/repos/samelabs/cas.cool'
const API = `${REPO}/actions`

async function readJson(url, request) {
  const res = await request(url, {
    headers: {
      'User-Agent': 'cascool-release-executor',
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`GitHub CI evidence request failed (HTTP ${res.status})`)
  return res.json()
}

export async function fetchMainPushChecks(sha, request = fetch) {
  const query = new URLSearchParams({
    branch: 'main', event: 'push', head_sha: sha, per_page: '1',
  })
  const data = await readJson(`${API}/workflows/ci.yml/runs?${query}`, request)
  const run = data.workflow_runs?.[0]
  if (!run) return []
  if (run.head_sha !== sha || run.head_branch !== 'main' || run.event !== 'push' ||
      !['.github/workflows/ci.yml', '.github/workflows/ci.yml@main', '.github/workflows/ci.yml@refs/heads/main'].includes(run.path) ||
      !Number.isSafeInteger(run.id) || run.id <= 0 ||
      !Number.isSafeInteger(run.run_attempt) || run.run_attempt <= 0) {
    throw new Error('GitHub CI workflow run does not match the requested main push')
  }
  if (run.status !== 'completed' || run.conclusion !== 'success') {
    throw new Error(`GitHub CI main push run ${run.id} attempt ${run.run_attempt}: ${run.status}/${run.conclusion ?? 'pending'}`)
  }
  // Query the exact attempt, never a previous green attempt or unrelated check.
  const jobs = await readJson(`${API}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`, request)
  if (!Array.isArray(jobs.jobs) || jobs.total_count !== jobs.jobs.length) {
    throw new Error('GitHub CI jobs response is incomplete')
  }
  if (jobs.jobs.some((job) => job.run_id !== run.id)) {
    throw new Error('GitHub CI jobs do not belong to the selected workflow run')
  }
  return jobs.jobs.map((job) => ({
    ...job, workflowRunId: run.id, workflowRunAttempt: run.run_attempt,
  }))
}

// Retained builds were admitted by the previous executor and have independent
// acceptance evidence. Preserve their original exact-SHA check on rollback;
// this path must never be used to build or admit a new artifact.
export async function fetchRetainedChecks(sha, request = fetch) {
  const data = await readJson(`${REPO}/commits/${sha}/check-runs`, request)
  if (!Array.isArray(data.check_runs)) throw new Error('GitHub retained check-runs response is incomplete')
  return data.check_runs
}

// An unavailable or malformed database probe is not evidence of zero writers.
export function readConnectionCount(result) {
  const raw = result.stdout.trim()
  if (result.code !== 0 || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error('could not verify the database connection count')
  }
  return Number(raw)
}
