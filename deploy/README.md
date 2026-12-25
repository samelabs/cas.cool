# Deployment Guide

`cascool` uses a single, standard deployment model:

- **One application directory** on the server (e.g. `/var/www/cascool`). No multi-directory release switching or custom release orchestrator.
- **Native `systemd` service** (`deploy/cascool.service.example`). No PM2 wrapper or duplicate supervisor daemons.
- **Tag-triggered CI/CD** (`.github/workflows/deploy.yml`). Pushing a semantic version tag (`vX.Y.Z`) runs full verification and deploys that exact tag. Rolling back is simply re-running the workflow on a previous tag.

## Files

- `cascool.service.example`: Production `systemd` unit template.
- `nginx.conf.template`: Production Nginx reverse-proxy template with upstream keepalive and static asset serving.

## 1. Initial Server Setup

1. Clone the repository into a single runtime directory and create `.env`:
   ```bash
   git clone https://github.com/samelabs/cas.cool.git /var/www/cascool
   cd /var/www/cascool
   cp .env.example .env
   chmod 600 .env
   ```
   Fill in `DATABASE_URL`, `JWT_SECRET`, `UPLOAD_DIR`, and `PRIVATE_UPLOAD_DIR`.
   Keep runtime media inside the same app directory under `data/` (gitignored, outside `public/`, no symlinks or parallel `*-shared` folders):
   ```bash
   mkdir -p /var/www/cascool/data/uploads /var/www/cascool/data/private-uploads
   chmod 755 /var/www/cascool/data /var/www/cascool/data/uploads
   chmod 700 /var/www/cascool/data/private-uploads
   ```
   Set `UPLOAD_DIR="/var/www/cascool/data/uploads"` and `PRIVATE_UPLOAD_DIR="/var/www/cascool/data/private-uploads"` (see [DEVELOPMENT.md](../DEVELOPMENT.md#media-storage-configuration)).

2. Install dependencies, migrate, and build:
   ```bash
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run build
   ```

3. Install and start the `systemd` unit:
   ```bash
   sudo cp deploy/cascool.service.example /etc/systemd/system/cascool.service
   # Adjust User, WorkingDirectory, EnvironmentFile, and ExecStart if needed.
   sudo systemctl daemon-reload
   sudo systemctl enable --now cascool.service
   sudo systemctl status cascool.service
   ```
   Logs are managed by journald: `journalctl -u cascool -f`.

4. Configure Nginx from `deploy/nginx.conf.template`:
   - Replace `${DOMAIN}`, `${APP_DIR}`, `${UPLOAD_DIR}`, `${SSL_CERT_PATH}`, `${SSL_KEY_PATH}`, `${UPSTREAM_PORT}`.
   - Keep `upstream cascool_web` with `keepalive` so Nginx reuses local connections to Next.js.
   - Ensure `/uploads/` aliases the exact physical directory `UPLOAD_DIR` points to, and never expose `PRIVATE_UPLOAD_DIR`.
   - Preserve `X-Real-IP` and `X-Forwarded-For` so per-IP rate limiting works accurately.
   - Never statically alias `/llms.txt`; it is rendered dynamically from `SiteConfig`.
   - For public sites under heavy crawler load, enable the optional Nginx `proxy_cache` for anonymous GET requests (bypassing when `feed_session` cookie is present) and `limit_req`.

## 2. Tag-Triggered Automated Deployment

Pushing a version tag (`vX.Y.Z`) triggers `.github/workflows/deploy.yml`:

1. **Verify job**: confirms the tag matches `VERSION` / `package.json` / `src/lib/version.ts` / `CHANGELOG.md`, then runs `lint`, `typecheck`, `prisma migrate deploy`, `build`, and `npm test` against PostgreSQL 16.
2. **Deploy job**: connects over SSH to the target host and runs in `${DEPLOY_DIR}`:
   ```bash
   git fetch --tags --prune origin
   git checkout --force "$TAG"
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run build
   sudo systemctl restart "$DEPLOY_SERVICE"
   ```
   Then verifies `http://127.0.0.1:${DEPLOY_PORT}/` responds with HTTP `200`.

### Required GitHub Actions Secrets (for auto-deploy)

| Secret | Description |
|---|---|
| `DEPLOY_HOST` | Server hostname or IP |
| `DEPLOY_USER` | SSH user (e.g. `ubuntu`) |
| `DEPLOY_SSH_KEY` | Private SSH key authorized on the server |
| `DEPLOY_DIR` | Single app directory on server (e.g. `/var/www/cas.cool`) |

Optional repository variables (`Settings → Variables → Actions`):
- `DEPLOY_PORT` (default `22` for SSH)
- `DEPLOY_SERVICE` (default `cascool`)
- `DEPLOY_APP_PORT` (default `3000`)

Grant the deploy user passwordless restart permission for that single unit only:
```sudoers
ubuntu ALL=(root) NOPASSWD: /usr/bin/systemctl restart cascool, /usr/bin/systemctl is-active cascool
```

If `DEPLOY_HOST` is not configured (for example on a community fork), the `verify` job still runs and `deploy` is cleanly skipped.

## 3. Releasing & Rolling Back

**Release a new version:**
1. Update `VERSION`, `src/lib/version.ts`, `package.json`, `package-lock.json`, and `CHANGELOG.md`, then run `node scripts/release/version-check.mjs`.
2. Merge into `main`, then create and push an annotated tag:
   ```bash
   git tag -a v1.2.5 -m "CAS.cool v1.2.5"
   git push origin v1.2.5
   ```

**Roll back to a previous version:**
Trigger the **Deploy** workflow manually via GitHub Actions (`workflow_dispatch`) and enter the previous tag (e.g. `v1.2.4`), after confirming database schema compatibility.
