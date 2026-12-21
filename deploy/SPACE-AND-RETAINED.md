# CAS.cool: release space and retained-build switches

Use the server's dedicated `cascool-release` entry point, from an approved
official source checkout and with an exact checked SHA. It checks the CAS-only
PM2 supervisor and its `CORE=0/0` inheritance before passing commands through
to the checked-out release executor. Do not invoke production PM2 directly or
use the shared PM2 registry. Neither a successful preflight nor a release tag
authorizes the production switch.

| Operation | Commands | Filesystem check |
| --- | --- | --- |
| Configuration inspection or a syntax-only change | `cascool-release status` for supervisor identity; `node --check scripts/release/cli.mjs` and `node --check scripts/release/executor.mjs` locally | No build or release space check; these commands do not deploy |
| Build a new exact SHA | `cascool-release preflight --sha "$SHA"`, then the approved `cascool-release deploy --sha "$SHA"` | Measured build budget below |
| Switch to a verified retained build | `cascool-release preflight --sha "$SHA" --reuse-built`, then the approved `cascool-release deploy --sha "$SHA" --reuse-built` | 512 MiB free on the release filesystem; no install, archive extraction, build, migration or retention purge |

Both release operations also require 128 MiB free on the shared-generation
ledger filesystem, even when it is a different mount. The checks use space
available to ordinary users and are repeated after obtaining the release lock.
There is no operator flag for waiving the budget.

## New build: plan the peak, not the final directory size

```text
archive size rounded up to MiB
+ 2 × max(1,152 MiB, allocated size of current release)
+ 768 MiB of cold npm download and build temp allowance
+ 1,024 MiB left free for the host
```

The reference is measured with `du -skx` (physical KiB, one filesystem, shared
media symlinks not followed). The target archive is sized by streaming it
without writing a file. The 1,152 MiB floor rounds up the two retained server
artifact measurements (1,046 and 1,105 MiB); the 768 MiB allowance covers a
~558 MiB local npm cache observation plus temp margin, not credit for a warm
cache. One reference-sized allowance covers the new tree and the second covers
overlapping install/build outputs. For the observed 1,105 MiB tree with a
3 MiB archive, this is **4,099 MiB**, not 8,000 MiB. A 2,400 MiB tree with a
15 MiB archive requires **6,607 MiB**. These are conservative operational
estimates, not filesystem quotas or a measured peak for every future release.

Read `space` in the preflight JSON for the size inputs and per-filesystem
free/required values. `DISK_LOW` identifies the stage and shortfall. The executor
rechecks before package installation, before Prisma/Next compilation, and before
the switch or database migration. npm downloads and temp files are directed
to candidate-local scratch on the measured filesystem and discarded after
the build attempt. Never delete the live build, sole recovery build, shared
media, backups, or logs to pass the budget. Review database/WAL capacity and
the migration separately; a passing build budget does not prove a schema
migration has enough database storage.

## Retained artifact admission and recovery

The retained release may only replace a different running SHA. It must have a
successful manifest for that exact SHA, the same nonempty Next BUILD_ID, its
installed Next runtime, an unchanged runtime environment and the correct
public/private shared media links. The current database must pass installed
Prisma migration status; the migration tree and applied head must match.
No legacy directory or unchecked build is promoted just because it is present.
If credentials, settings, schema or artifact evidence differ, stop and verify
them; do not overwrite the retained build to make admission pass.

Both modes pin the exact SHA. A new build requires the successful push to
`main` in the repository's `ci.yml` workflow and its current successful
`checks` job. Retained rollback preserves its pre-existing exact-SHA
check-run and artifact acceptance requirements. Both use the same PM2
re-registration and direct origin homepage, posts API, MCP, database and
BUILD_ID probes. The reused
build's original manifest is kept; the switch and its result are entered in
the existing shared deployment ledger. The executor does not clear an
operator's pre-existing maintenance flag. Check public routing separately;
a healthy loopback probe can coexist with an operator maintenance response.

On low space before switching the current build and configuration are kept.
For an interrupted new build, inspect the state journal first. Resume is
limited to pre-migration staging/build attempts and never overwrites a
manifested release. After a compatible switch or probe failure, recheck the
restored process and all public surfaces; no database rollback is automatic.
After a destructive migration has been attempted, the previous app is not
restarted blindly. Keep maintenance in place for operator-led recovery.
