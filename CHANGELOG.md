# Changelog

All notable changes to CAS.cool are documented here.
The open-source release is v1.0.0. Change notes are added for versioned
releases; see [deploy/README.md](deploy/README.md) for tag-triggered
deployment and rollback.

## [1.2.7] — 2026-12-25

- Standardized single-directory runtime media layout (`data/uploads` and
  `data/private-uploads`, gitignored and served directly by Nginx without
  symlinks or parallel shared folders).
- Improved client-side user-journey performance and polish: lazy-loaded
  `ImageModal` and memoized content tokenization in `PostDetailClient`,
  surfaced ancestor-load errors via toast, added `prefetch={false}` and lazy
  image loading to profile media grids, fixed invisible white-on-white hover
  states in Explore, Notifications, and Messages, added an in-flight guard to
  notification pagination, and tightened touch targets.
- Converged GitHub documentation (`README.md`, `AGENTS.md`, `DEVELOPMENT.md`,
  `deploy/README.md`) to concise, English-only technical copy without emojis.

## [1.2.6] — 2026-12-25

- Restored the unified emerald brand theme (`#10b981`) and airy text/glass
  hierarchy across primary buttons, the mobile bottom navigation bar, and the
  floating compose button, resolving the dual-green drift introduced in v1.2.4.
- Fixed mobile left drawer and modal focus behavior: dialogs now focus their
  own container (`tabIndex=-1`) instead of auto-focusing the close button on
  tap, eliminating unwanted browser-default blue focus rings while preserving
  keyboard focus containment and Escape/Tab navigation. Added global
  `:focus-visible` brand focus rules.
- Polished frontend motion and style consistency: added smooth GPU slide-in/out
  and swipe-left-to-close on `MobileMenuDrawer`, unified modal/backdrop
  animations and z-index tokens (`ImageModal`, `ShareButton`, `ReportDialog`,
  `Toast`, `MobileReplyBar`), standardized sticky headers and flat header
  controls, prevented scroll jumps on modal close (`preventScroll`), and added
  consistent tactile press feedback across interactive controls.

## [1.2.5] — 2026-12-25

- Standardized open-source deployment around a single application directory,
  native `systemd` (`deploy/cascool.service.example`), an upstream-keepalive
  Nginx template (`deploy/nginx.conf.template`), and tag-triggered GitHub
  Actions deployment (`.github/workflows/deploy.yml`). Removed private host
  configs, PM2 wrappers, and the legacy multi-directory release orchestrator.
- Hardened server runtime stability: added explicit PostgreSQL pool timeouts
  on the main pool, increased the isolated anonymous `/p/[code]` read pool
  default from 4 to 8 (configurable via `PUBLIC_POST_POOL_MAX`), reduced
  in-memory sitemap L1 cache from 48 MiB to 16 MiB, bounded the in-memory
  rate-limit bucket map (`MAX_BUCKETS`), and explicitly set `0644`/`0600`
  permissions on stored public/private uploads.
- Redesigned mobile pull-to-refresh on the home timeline: replaced the static
  floating spinner with a rubber-band GPU `translate3d` pull gesture, recessed
  progress tray with armed/release feedback, docked refresh state, smooth
  spring-back, and a subtle top bar for non-gesture refreshes (maintaining
  zero layout shift).

## [1.2.4] — 2026-12-23

- Home opens on For you, balancing recent posts, engagement and different
  authors. A temporary page failure retries the same continuation without
  discarding posts already loaded. Latest stays chronological and Following stays available to members.
  Tapping Home again refreshes the feed; cancelling a pull leaves it in place.
- Explore makes authorized search available while posts load. Chemical topics
  reflect recent discussion, looking back 7 days, then 30, before showing
  clearly labelled all-time Popular topics when no recent topics are available.
- Mobile publish and reply controls stay within reach while editing. Floating
  controls share a readable glass treatment. Cancelling returns to the feed;
  returning from a post preserves the recommendation list and scroll position.
- Long names fit the feed and profile. Saved profile details update across the
  site without overwriting unrelated images; an invalid website is flagged
  before saving. Browser, app and social preview marks use the same flask.
- REST and MCP still default to Latest. For you clients should pass the
  returned continuation unchanged, even after a short page. Older chronological
  continuations are accepted. After rolling back to 1.2.3, restart a For you
  request from page one instead of reusing a 1.2.4 continuation.
- No schema migration, dependency change or media move. The previous 1.2.3
  build remains the same-schema rollback target after retained-artifact checks.

## [1.2.3] — 2026-12-21

- On mobile, the feed shows a floating publish button and a full-screen
  composer. Cancelling returns to the same scroll position; desktop keeps
  the inline composer. Thread replies show their direct recipient and a
  visible input. Browser and installed app icons share one flask drawing.
- Profile, discovery and CAS pages start with ten posts and continue on
  demand; the home timeline retains its original size and ranking. Public
  links avoid speculative login and detail requests. Archived feed cards
  reuse calendar formatters on the server. A shared render time keeps the
  feed from rebuilding if a minute or date boundary changes before the
  browser becomes interactive. See [paired measurements](docs/FEED-PERF.md).
- CAS discussions include tagged replies; the existing CAS root-post API
  filter is unchanged. Search shows real follow state, separates posts from
  optional suggestions, and keeps personalized responses private.
- Login returns to the intended page, missing quote targets cannot produce
  standalone posts, and private messages and admin queues can be paged.
- New builds require the successful main-push CI run for their exact SHA.
  CI checks version consistency; a failed writer probe cannot authorize a
  migration. No new database migration, schema change or media move. The
  previous accepted build remains eligible for same-schema rollback after
  its normal retained-artifact checks.

## [1.2.2] — 2026-12-20

- Sign-out post details avoid viewer-only queries. Anonymous detail renders
  share a bounded database pool and cancel expired work without changing
  the published post, ancestor, or reply contracts.
- The home feed preserves loaded pages and scroll position when returning
  from a thread. Failed pagination can retry without losing visible posts.
- Desktop and mobile use the same reply handling: drafts survive submission
  errors, duplicate clicks do not send again, and the target stays visible.
- The release runbook uses exact-SHA CI, an exclusive release lock and
  operation-specific disk admission. A switch or rollback is accepted only
  once the expected running build is healthy. No new database migrations.

## [1.2.1] — 2026-10-31

- Removed the "Who to Follow" recommendation block from the right panel.
  Explore people search, profiles, follow/unfollow and relationship counts
  are unchanged.
- Post sitemap shards (`/p/sitemap/<n>.xml`) are now generated once and
  reused origin-side for one hour across a bounded in-memory tier plus a
  regenerable on-disk tier that together hold the full shard working set:
  same-shard requests no longer re-run the full count + 50,000-row query +
  ~7.5 MB XML assembly per request, concurrent cold requests share one
  generation, parallel generation across shards is bounded, and memory
  stays capped. Cache hits never wait on the live-post count (refreshed in
  the background at most once per 5 s, with failure backoff), and count
  failures never discard valid cached shards. Responses carry an `Age`
  header so downstream caches keep the remaining freshness instead of a
  fresh full hour. Freshness, shard boundaries, URL coverage and the
  404/empty-urlset edge-case behavior are unchanged.
- The home page brand bar now complements the sidebar wordmark: the full
  brand text is visible at every width (sidebar text ≥1280px, top bar below
  that; previously 768–1279px showed neither).
- Version fields synchronized at 1.2.1 (package.json, lockfile, VERSION,
  src/lib/version.ts).

## [1.2.0] — 2026-10-29

- MCP server at `/mcp` (Streamable HTTP, JSON-RPC 2.0, official SDK
  transport): 12 agent tools — 7 read (`get_capabilities`, `list_posts`,
  `get_post`, `get_post_discussion`, `search_posts`, `get_chemical`,
  `get_profile`) and 5 write (`create_post`, `edit_post`, `delete_post`,
  `set_interaction`, `set_follow`) — registered per caller in
  `tools/list` according to server-side capability.
- API keys are unified identity credentials across REST and MCP. The
  `ApiKey.access` column is retired: capabilities derive dynamically from
  account standing (active + current verification → write; unverified or
  restricted → read-only; suspended → 401). Invalid Bearer credentials
  never fall back to a session cookie.
- Concurrency hardening in the shared service layer (applies to REST and
  MCP alike): the follow service locks both User rows in one canonical
  order (fixes P2034 deadlocks on mutual follow/unfollow); the chemical
  product write layer canonicalizes CAS ordering and takes per-CAS
  advisory admission locks before row locks (fixes opposed-order deadlocks
  and lost-create P2002 races on fresh CAS numbers across create, edit
  and delete).
- Pagination contracts closed: ancestor continuation is only via the
  HMAC-signed, target-bound opaque `nextAncestorCursor` (bare IDs and
  foreign tokens rejected on both REST and MCP, root posts included);
  `GET /api/notifications` validates its cursor and answers a standard
  400 for malformed input instead of 500.
- Side-effect outbox with SKIP LOCKED claims and persistent notification
  delivery records (dedupe by `eventKey`); executable report-resolution
  SQL.
- Ancestor chain pagination through soft-deleted boundary posts with
  independent ancestor/reply cursors; web post detail loads earlier
  context without losing scroll position.
- Dependency and toolchain: `@hono/node-server` 2.1.5, `brace-expansion`
  1.1.21/5.0.12, `browserslist` 4.29.5, `js-yaml` 4.3.2 (full
  `npm audit` and `npm audit --omit=dev` both report 0); Node engines
  narrowed to `^22.12.0 || ^24.0.0 || >=26.0.0` — the exact intersection
  with the ranges Prisma 7 and Vitest 5 actually support (Node 23 and 25
  are excluded).
- Quality gates: rate-limit tests rewritten as bounded true bursts with
  exact token-bucket math pinned by controlled-clock unit tests; the
  50k-sitemap boundary test carries an explicit per-test budget and
  verified fixture cleanup; migration test startup surfaces the schema
  engine's own diagnostics.

## [1.1.7] — 2026-08-29

- Fix: mobile menu drawer collapsed to header height — the sticky header's
  `backdrop-blur` makes it the containing block for fixed descendants, so the
  in-header overlay anchored to 53px instead of the viewport. The drawer now
  renders through a body-level portal; the layout spec (inset anchoring, no
  viewport units) is unchanged.
- i18n dictionary closed out: 160 dead keys removed (never wired — API routes
  return error copy inline, so `errors.*` duplicates were dead weight);
  3 hardcoded UI strings wired to existing keys (Who to Follow / Find more
  people / Legal name). Verified zero missing / zero dead keys by AST scan.
- README fix: `GET /api/posts` and `GET /api/posts/:code` are public
  (anonymous-IP rate-limited), not Bearer-only — matches actual behavior.
- Version bookkeeping: package.json resynced to the VERSION file (1.1.6 had
  shipped with package.json still at 1.1.5).

## [1.1.6] — 2026-08-29

- Layout system normalization: viewport-length units no longer pin any
  container height on mobile — chat pages anchor to the viewport
  (`fixed inset-0`) instead of measuring `100dvh`/`calc(100dvh - Npx)`;
  sidebars and the mobile drawer use boundary/anchored sizing
  (the drawer regression this introduced — fixed in 1.1.7 — was the
  overlay collapsing to header height on mobile)
- Message polling endpoint (`GET /api/messages/[id]`) for live incoming
  messages without websockets; read-gated (restricted accounts keep
  inbox access), soft-delete state races closed with optimistic locking
- Cursor-paginated post search (`GET /api/search`) with strict
  cursor whitelisting for the raw-SQL keyset predicate
- Security hardening: JSON-LD `<`/U+2028 escaping (stored XSS in
  post pages), per-IP anonymous rate-limit buckets (XFF last hop),
  GIF upload size cap, admin verification review pagination pushed
  down to the DB
- Orphaned-upload cleanup: replaced avatars/banners and images removed
  by post edits/deletes are deleted only when no row references them
- Unified modal a11y hook (focus trap, scroll lock, focus restore)
  shared by image viewer, share overlay, and report dialog
- README fix: direct messages are not end-to-end encrypted — claim removed

## [1.1.5] — 2026-08-04

- Disable Link prefetch across all layout components (Sidebar, MobileNav, MobileMenuDrawer, PageHeader, RightPanel) — reduces RSC prefetch requests by 60% on page refresh
- Enable SWR revalidation on InfinitePostList — profile, bookmarks, explore, and CAS pages now refresh their first page on revisit instead of being stuck on the SSR snapshot
- Remove dead `services/public-api/` build scripts from package.json
- Clean up `.env.example` — remove unused `PUBLIC_API_*` variables
- Update nginx reference config — remove legacy `/api/v1` proxy and Server Actions comments
- System font stack (removes 214 KB Google Fonts download)

## [1.1.4] — 2026-08-01

- Fix image upload: Server Action body size limit was 1MB (Next.js default), blocking uploads >1MB
- Fix layout shift: scrollbar-gutter: stable on main column

## [1.1.3] — 2026-08-01

- Fix layout shift: persistent header on all pages (desktop + mobile)
- Fix inconsistent content padding (px-6 → px-4 unified)
- Optimize About page copy: focus on features, mark as open-source

## [1.1.2] — 2026-08-01

- Add version display in footer (links to GitHub)
- Fix horizontal overflow breaking sticky headers
- Fix post detail z-index stacking issue

## [1.1.1] — 2026-08-01

- Fix: 404 pages no longer redirect to random posts
- Remove deprecated /[username] short-link route
- Clean up orphan redirect chain for removed URLs
