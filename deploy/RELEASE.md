# CAS.cool release runbook

GitHub CI, an annotated Git tag, a GitHub Release, and a running production
release are different things. GitHub does not deploy this site. The operator
deploys one exact commit using the release executor and then verifies the
public site. A GitHub Release page is optional; the tag and the deployment
record are required.

## 1. Prepare and review

1. Start with a clean working tree on the official checkout. Fetch
   `origin/main`, then branch from it. Keep unrelated fixes separate; stage
   named files, read the staged diff and run `git diff --cached --check`.
   Do not include credentials, uploads, generated output or dependencies.
2. Run the [development checks](../DEVELOPMENT.md#checks), including a build
   and the full test suite on a disposable database. Add browser checks of
   the affected flows at desktop and mobile sizes. Push only the task branch
   (e.g. `git push -u origin HEAD`), open a PR into `main`, and review the
   diff and CI. If the release combines multiple PRs, check them together;
   their individual green checks are not a combined release check.
3. Once the owner confirms the release scope and version, use a separate
   release-preparation commit/PR. Update `VERSION`, `src/lib/version.ts`,
   `package.json`, both root version fields in `package-lock.json`, and the
   matching entry in `CHANGELOG.md`. From the release branch,
   `npm version "$RELEASE_VERSION" --no-git-tag-version` updates the npm
   manifests without creating a commit or tag. Check the remaining version
   fields and changelog, then run `node scripts/release/version-check.mjs`.
   This same consistency check runs at the start of CI and does not choose
   or change a version. Document user-visible changes, any schema
   change, the migration rehearsal and the rollback constraints. Do not
   change version files for an ordinary fix or restart.
4. After review and merge, fetch again and pin the exact final `origin/main`
   SHA. Confirm it contains the approved scope and wait for a successful
   CI run triggered by **the push to `main` at that SHA**. The workflow
   [`CI`](../.github/workflows/ci.yml) runs on pull requests and pushes to
   `main`, not on tag pushes. The `checks` job installs locked dependencies,
   generates Prisma, lints, type-checks, migrates an isolated PostgreSQL
   service, builds and runs tests. A PR check or green run on an older commit
   is not a substitute. New-build admission verifies the official `ci.yml`
   main-push run and its exact successful attempt/job through the public
   GitHub Actions API (no deployment token needed). The workflow run ID
   and attempt are included in the release manifest. List the actual
   push run for the pinned commit with:

   ```bash
   gh run list --workflow ci.yml --branch main --event push --commit "$SHA" --limit 5
   ```

## 2. Preflight before tagging or switching

On the approved CAS.cool deployment server, use a Git checkout or clone of the
official repository in a separate operator-owned directory. Do not use the
running build, shared media tree or Nginx document root as the Git checkout.
If a release checkout does not already exist, provision one with approval
(e.g. `git clone --no-checkout https://github.com/samelabs/cas.cool.git
<approved-directory>`); then verify the remote. The commands assume a clean
release checkout and the already approved full SHA:

```bash
git fetch --prune origin
git switch --detach "$SHA"
git merge-base --is-ancestor "$SHA" origin/main
cascool-release preflight --sha "$SHA"
```

Use the dedicated `cascool-release` entry point, not the shared PM2
registry. Its `status` command verifies the isolated supervisor and live app
have a 0/0 raw CORE limit. Preflight checks the exact GitHub `checks` result,
current PM2 release, migrations (including successful Prisma status),
filesystem headroom and applicable artifact evidence without building or
switching. See [space and retained-build admission](SPACE-AND-RETAINED.md)
for the measured build budget and the smaller same-schema retained-build path.
A passing preflight is not proof of schema compatibility or public health.
Verify the previous build and usable backups, any active deployment lock, and
who owns any existing maintenance gate. Do not bypass the budget or delete a
rollback build or shared data to make space.

Review the actual migration SQL; the script's classification is not a schema
review. Where a change breaks the previous version's schema compatibility,
rehearse the change and recovery using a disposable database, agree a
write-stop window and recovery plan, and use `--with-maintenance` on **both**
preflight and deploy. Never use `prisma db push` on production.

## 3. Create and verify the annotated tag

From the development checkout, use the same approved SHA that passed CI and
preflight. This Bash example stops on a duplicate or failed command. Do not
force, move or reuse a published tag.

```bash
set -e
git fetch --prune --tags origin
: "${SHA:?Set the approved full main SHA}"
: "${RELEASE_VERSION:?Set the owner-approved version, without v}"
test "${#SHA}" -eq 40
git merge-base --is-ancestor "$SHA" origin/main
test "$(git show "$SHA:VERSION")" = "$RELEASE_VERSION"
TAG="v$RELEASE_VERSION"
git check-ref-format "refs/tags/$TAG"
if git show-ref --verify --quiet "refs/tags/$TAG"; then
  echo "Local tag already exists; stop and inspect." >&2
  exit 1
fi
REMOTE_TAG="$(git ls-remote --tags origin "refs/tags/$TAG")"
test -z "$REMOTE_TAG"
git tag -a "$TAG" "$SHA" -m "CAS.cool $TAG"
test "$(git rev-parse "$TAG^{commit}")" = "$SHA"
git push origin "refs/tags/$TAG"
REMOTE_TARGET="$(git ls-remote --tags origin "refs/tags/$TAG^{}")"
test "$(printf '%s\n' "$REMOTE_TARGET" | cut -f 1)" = "$SHA"
```

Only the named tag is pushed. The `^{}` reference resolves an annotated tag to
the commit it labels. If a push fails, check the remote first and retry only
the verified local tag if the remote tag truly does not exist. If deployment
has not run or fails, record the tag as **not live**; never rewrite it to hide
that state. If code changes are required, repeat the release process at a new
approved version and SHA.

## 4. Deploy and verify

With the production switch approved, run from the same dedicated server
checkout and recheck against the same full SHA:

```bash
cascool-release preflight --sha "$SHA"
cascool-release deploy --sha "$SHA"
```

The [executor](../scripts/release/executor.mjs) takes an exclusive release
lock, prepares a separate exact-SHA build, reuses the runtime environment and
shared media, runs any required migrations, writes a manifest, and
re-registers only the CAS.cool app. It verifies the running build identity,
homepage, posts API, MCP route and database at the origin. A short cutover is
possible; this is **not** zero-downtime deploy automation. Do not use an
in-place build, `git pull` on live files, or a generic PM2 reload. An
operator-owned edge or reverse-proxy maintenance gate remains in place until
separately cleared. A build healthy behind that gate is not yet public.

Before marking the release live, verify PM2's running directory and its
`deploy-manifest.json` identify the approved SHA and that the site works
through its public hostname. Check the homepage, feed paging, a public post
and its replies, one loaded asset, and the public posts API. For a feed/reply
change, also check saved scroll/return and the signed-in reply interaction on
desktop and mobile with an approved test account. Do writes only where approved
and remove test content. Review 5xx and app restarts during the rollout without
requesting extra traffic. Record the tag, full SHA, CI link, previous SHA,
migration state, probe results and time in the release record. The per-build
manifest holds origin acceptance; it is not proof of external acceptance.

## 5. If something fails

- **Before switching:** inspect the executor output and the target's
  `.deploy-state.json`; verify the existing app and maintenance state. Do not
  retry blindly. The exclusive lock is never auto-reclaimed: after an
  interrupted process, verify the recorded owner is gone, the retained
  journal and the actual running version before an operator clears it. Use
  `--resume` only for verified pre-migration staging or build interruption on
  the same SHA.
- **At cutover or failed origin health:** the executor attempts to bring back
  the previous retained release where safe, and checks its running identity
  and origin health before reporting recovery or clearing a release-owned
  maintenance flag. Verify public routing separately; no database rollback
  is automatic. If the new build started after a destructive migration
  fails the health checks, the executor leaves maintenance enabled for
  operator-led recovery instead of reopening the old app.
- **After cutover (external or business check failure):** record the failure,
  then roll back to the previous full SHA from the manifest after checking
  schema compatibility. For a previously accepted same-schema build, use the
  retained path without rebuilding or applying migrations:

  ```bash
  cascool-release preflight --sha "$PREVIOUS_SHA" --reuse-built
  cascool-release deploy --sha "$PREVIOUS_SHA" --reuse-built
  ```

  If retained admission fails, inspect the missing evidence and do not start
  an unverified artifact manually. A normal rebuild is subject to the usual
  exact-SHA gates and cannot overwrite an existing release directory.
  The verified retained path keeps the existing exact-SHA successful
  `checks` gate and requires the previously accepted manifest, matching
  BUILD_ID, runtime files, shared media and identical database schema/head;
  it never admits a new build based on a generic check result.
  An incompatible or partly applied migration requires the agreed database
  recovery plan; do not reopen writes on an incompatible build. Repeat origin and public checks and record the
  restored SHA and reason. Leave the Git history and published tag intact.
