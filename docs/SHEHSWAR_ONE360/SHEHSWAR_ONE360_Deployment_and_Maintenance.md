# SHEHSWAR ONE360 — Server, Deployment & Maintenance Guide

> **Reference Commit:** `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7` (branch `main`)  
> **Production Environment:** Windows Server (`C:\ShehswarServer`) · PostgreSQL (`shehswar_one360`) · Redis · PM2 · Cloudflare Tunnel · GitHub · **Controller V3 Immutable Releases**  
> **Security Notice:** All credentials, tokens, and connection strings shown below are placeholders. Never commit real production secrets to Git or documentation.

---

## Table of Contents

1. [Production Server Architecture](#1-production-server-architecture)
   - [1.1 Physical & Network Topology](#11-physical--network-topology)
   - [1.2 Windows Server Directory Layout (`C:\ShehswarServer`)](#12-windows-server-directory-layout-cshehswarserver)
   - [1.3 Immutable Releases & Controller V3 Model](#13-immutable-releases--controller-v3-model)
2. [Runtime Services & Process Configuration](#2-runtime-services--process-configuration)
   - [2.1 PostgreSQL Database (`shehswar_one360`)](#21-postgresql-database-shehswar_one360)
   - [2.2 Redis](#22-redis)
   - [2.3 PM2 Process Management (`ecosystem.config.js`)](#23-pm2-process-management-ecosystemconfigjs)
   - [2.4 Cloudflare Tunnel (`cloudflared` Windows Service)](#24-cloudflare-tunnel-cloudflared-windows-service)
3. [Environment Variables Reference](#3-environment-variables-reference)
4. [Controller V3 Deployment & Migration Workflow](#4-controller-v3-deployment--migration-workflow)
   - [4.1 Critical Production Deployment Safety Rules](#41-critical-production-deployment-safety-rules)
   - [4.2 Automatic Scheduled Deployment (`scheduled-deploy.bat` / `shehswar-deploy.ps1`)](#42-automatic-scheduled-deployment-scheduled-deploybat--shehswar-deployps1)
   - [4.3 Controlled Manual Release & Migration Procedure (Controller V3 Compatible)](#43-controlled-manual-release--migration-procedure-controller-v3-compatible)
   - [4.4 Controlled Migration Gate (`scripts/deploy-migrate-gate.cjs`)](#44-controlled-migration-gate-scriptsdeploy-migrate-gatecjs)
   - [4.5 Targeted Mobile Role Permission Sync (`scripts/audit-mobile-role-permissions.cjs`)](#45-targeted-mobile-role-permission-sync-scriptsaudit-mobile-role-permissionscjs)
   - [4.6 Historical Financial Posting Policy (Strictly Manual)](#46-historical-financial-posting-policy-strictly-manual)
5. [Backup & Restoration Procedures](#5-backup--restoration-procedures)
   - [5.1 Automated Daily Backup (`scripts/backup-db.bat`)](#51-automated-daily-backup-scriptsbackup-dbbat)
   - [5.2 Manual Pre-Deployment Full Snapshot (DB + Attachments)](#52-manual-pre-deployment-full-snapshot-db--attachments)
   - [5.3 Database & Attachment Restoration](#53-database--attachment-restoration)
6. [Controlled Rollback & Schema Compatibility](#6-controlled-rollback--schema-compatibility)
   - [6.1 Application Release Rollback (Controller V3)](#61-application-release-rollback-controller-v3)
   - [6.2 Schema Migration Rollback Limitations](#62-schema-migration-rollback-limitations)
7. [Windows Server Hardening & 24/7 Uptime Settings](#7-windows-server-hardening--247-uptime-settings)
8. [Post-Deployment Verification Checklist](#8-post-deployment-verification-checklist)
9. [Troubleshooting Runbook](#9-troubleshooting-runbook)

---

## 1. Production Server Architecture

### 1.1 Physical & Network Topology

```mermaid
flowchart TB
    Users["Desktop Staff & Field Mobile Devices (Worldwide HTTPS)"] --> Edge["Cloudflare Zero Trust Edge (SSL / DDoS Protection)"]
    Edge -->|"Outbound Encrypted Tunnel (No Router Port Forwarding / Bypasses CGNAT)"| Tunnel["cloudflared Windows Service"]

    subgraph WinServer["Windows Production Server (C:/ShehswarServer)"]
        Tunnel --> Web["PM2: shehswar-web (Next.js :3000)"]
        Web -->|"Internal Proxy /api/v1/*"| Api["PM2: shehswar-api (NestJS :4000)"]
        Api --> PG["PostgreSQL Service (:5432 - shehswar_one360)"]
        Api --> Redis["Redis (:6379)"]
        Api --> Attach["Persistent Storage (C:/ShehswarServer/storage/attachments)"]

        GitHub["GitHub main Branch"] -. "Fetch & Stage" .-> CtrlV3["Controller V3 (shehswar-deploy.ps1 / scheduled-deploy.bat)"]
        CtrlV3 --> Releases["Immutable Releases (deployment/releases/<release-id>)"]
        CtrlV3 --> ActivePtr["Pointer: deployment/active-release.txt"]
        ActivePtr -. "Defines Active Release cwd" .-> Web
        ActivePtr -. "Defines Active Release cwd" .-> Api
        TaskSched["Windows Task Scheduler"] --> Backup["scripts/backup-db.bat -> Backups (.sql + attachments)"]
    end
```

### 1.2 Windows Server Directory Layout (`C:\ShehswarServer`)

Do **not** hardcode any release folder path in scripts, backups, or operational runbooks—release folder names rotate on every deployment.

| Path | Purpose | Persistence Across Releases |
| :--- | :--- | :--- |
| `C:\ShehswarServer\deployment\releases\<release-id>\` | Immutable built release snapshot (source, `node_modules`, Prisma client, `apps/api/dist`, `apps/web/.next`) | **Immutable / Rotated** per deployment |
| `C:\ShehswarServer\deployment\active-release.txt` | Single-line text file containing the absolute path of the currently active release directory | **Updated atomically** on release activation |
| `C:\ShehswarServer\scripts\` | Host automation scripts (`shehswar-deploy.ps1`, `scheduled-deploy.bat`, operational helpers) | **Persistent** |
| `C:\ShehswarServer\storage\attachments\` | Persistent uploaded PR photos, deposit slips, and supporting PDFs (`AttachmentsService` default on Windows) | **Persistent** (strictly outside release folders) |
| `C:\ShehswarServer\backups\` (or `<repo>\backups\`) | Timestamped PostgreSQL `.sql` dumps and mirrored `attachments_<timestamp>` folders | **Persistent** |

### 1.3 Immutable Releases & Controller V3 Model

Under **Controller V3**:
1. Each deployment from GitHub `main` clones/builds into a **brand-new immutable directory** under `C:\ShehswarServer\deployment\releases\<release-id>`.
2. The currently live release remains untouched while dependencies install, Prisma client builds, and NestJS/Next.js compile.
3. Database schema migrations are validated and executed **from the new staged release directory** before switching live traffic.
4. Controller V3 activates the new release by updating `C:\ShehswarServer\deployment\active-release.txt` and re-registering PM2 processes against the **new release's working directory**—then verifies HTTP health before marking deployment successful.

---

## 2. Runtime Services & Process Configuration

### 2.1 PostgreSQL Database (`shehswar_one360`)
- Runs as a native Windows Service (e.g., `postgresql-x64-16` on `localhost:5432`).
- Production database name: **`shehswar_one360`**.
- Schema migrations are tracked in `_prisma_migrations` (`4` migrations as of commit `6a84fa1c`).
- All development and testing happen locally on separate developer machines; production DB commands are executed locally on the Windows server via **Administrator CMD / PowerShell**.

### 2.2 Redis
- Configured on `localhost:6379` (`REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`) for caching and background queue support.

### 2.3 PM2 Process Management (`ecosystem.config.js`)

Defined verbatim in `ecosystem.config.js`:

| PM2 App Name | Working Directory (`cwd`) | Entry Script / Args | Instances | Memory Restart | Port |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `shehswar-api` | `./apps/api` (relative to active release) | `dist/main.js` | `1` | `1G` | `4000` |
| `shehswar-web` | `./apps/web` (relative to active release) | `node_modules/next/dist/bin/next` (`start -p 3000`) | `1` | `1G` | `3000` |

- Auto-start on Windows boot is configured via `pm2-windows-startup` (`pm2-startup install` + `pm2 save`).

### 2.4 Cloudflare Tunnel (`cloudflared` Windows Service)
- Installed as a native Windows service (`cloudflared.exe service install <CLOUDFLARE_TUNNEL_TOKEN>`), starting automatically prior to Windows user login.
- Routes public HTTPS traffic (e.g., `https://erp.<client-domain>`) directly to `http://localhost:3000` without static IP or router port forwarding.
- Next.js (`:3000`) internally proxies `/api/v1/*` requests to `http://localhost:4000`, so only port `3000` needs to be exposed to the Cloudflare Tunnel (and optionally LAN via Windows Firewall).

---

## 3. Environment Variables Reference

Validated at API startup by Zod (`packages/config/src/env.schema.ts`) and read by `AttachmentsService` and Next.js:

| Variable | Required | Default / Example Placeholder | Purpose |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | `production` | Runtime mode (`development`, `staging`, `production`, `test`) |
| `PORT` | Yes | `4000` | NestJS API listening port |
| `APP_NAME` | No | `shehswar-one360` | Service identifier for structured logs |
| `DATABASE_URL` | **Yes** | `postgresql://<db_user>:<db_pass>@localhost:5432/shehswar_one360?schema=public` | PostgreSQL connection URI |
| `DATABASE_POOL_MIN` / `MAX` | No | `2` / `10` | Connection pool bounds |
| `REDIS_HOST` / `REDIS_PORT` | No | `localhost` / `6379` | Redis cache endpoint |
| `REDIS_PASSWORD` / `REDIS_DB` | No | `""` / `0` | Redis auth & database index |
| `JWT_ACCESS_SECRET` | **Yes** | `<min-32-char-secret>` | Access JWT HMAC signing secret |
| `JWT_ACCESS_EXPIRATION` | No | `30d` | Access token TTL |
| `JWT_REFRESH_SECRET` | **Yes** | `<min-32-char-secret>` | Refresh JWT HMAC signing secret |
| `JWT_REFRESH_EXPIRATION` | No | `30d` | Refresh token TTL |
| `PASSWORD_SALT_ROUNDS` | No | `12` | `bcryptjs` hash cost factor |
| `SHEHSWAR_STORAGE_DIR` | Recommended | `C:\ShehswarServer\storage\attachments` | Persistent attachment root outside rotating release folders (auto-defaults to `C:\ShehswarServer\storage\attachments` on Windows when `C:\ShehswarServer` exists) |
| `STORAGE_PROVIDER` | No | `local` (`local`, `s3`, `r2`, `minio`) | Platform storage abstraction provider |
| `STORAGE_LOCAL_ROOT` | No | `./uploads` | Fallback local storage path for platform storage service |
| `CORS_ORIGIN` | Yes | `https://erp.<client-domain>` or `*` | Allowed browser origins |
| `LOG_LEVEL` / `ENABLE_PRETTY_LOG` | No | `info` / `false` (prod) | Pino logging verbosity |
| `NEXT_PUBLIC_API_URL` | Yes (Web) | `http://localhost:4000` | Client/SSR API target |
| `BACKEND_API_URL` | Yes (Web) | `http://localhost:4000` | Next.js internal server-side proxy target |

---

## 4. Controller V3 Deployment & Migration Workflow

### 4.1 Critical Production Deployment Safety Rules

> [!CAUTION]
> **Rule 1 — Never Run Incoming Migrations From an Old Active Release:**  
> Incoming SQL migrations (such as `20261218120000_unified_mobile_workflow_approvals_attachments`) exist **only inside the new incoming release directory**, not inside the previously active release directory. Always run migration preflight and `prisma migrate deploy` from the **new staged release directory**.
>
> **Rule 2 — Never Use `pm2 reload all` as a Substitute for Release Activation:**  
> Because Controller V3 deploys into immutable versioned folders (`C:\ShehswarServer\deployment\releases\<release-id>`), `pm2 reload all` only restarts processes in the **old** release's `cwd`. You **must** activate the new release via Controller V3 (`shehswar-deploy.ps1` / updating `active-release.txt` and starting PM2 from the new release's `ecosystem.config.js`) so PM2 switches `cwd` to the new release.
>
> **Rule 3 — Never Use `prisma db push` on Production:**  
> Always use `npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma`. Never run `prisma db push` or `prisma migrate reset` on `shehswar_one360`.
>
> **Rule 4 — Historical Financial Posting Never Executes Automatically:**  
> Deployment scripts must **never** invoke `scripts/shehswar-agv-historical-financial-posting.cjs` automatically.

### 4.2 Automatic Scheduled Deployment (`scheduled-deploy.bat` / `shehswar-deploy.ps1`)

- Windows Task Scheduler invokes `C:\ShehswarServer\scripts\scheduled-deploy.bat` → `C:\ShehswarServer\scripts\shehswar-deploy.ps1` (Controller V3).
- Controller V3 checks GitHub `main` for a new commit, stages and builds a new immutable directory under `C:\ShehswarServer\deployment\releases\<release-id>`, runs migration checks, and activates the new release by updating `active-release.txt` and switching PM2 to the new release directory.
- **Schema-Bearing Releases:** When a release includes new Prisma migrations (such as commit `6a84fa1c`), operators must follow the **Controlled Manual Release & Migration Procedure** below (backup first, run preflight & authorized migration from the new staged release, run targeted role audit, then let Controller V3 activate the release).

### 4.3 Controlled Manual Release & Migration Procedure (Controller V3 Compatible)

Run all steps on the Windows production server in **Administrator PowerShell / CMD**:

#### Step 1 — Inspect Current Active Release (Read-Only)
```powershell
$OldRelease = (Get-Content "C:\ShehswarServer\deployment\active-release.txt" -Raw).Trim()
Write-Host "Current Active Release: $OldRelease"
pm2 status
```

#### Step 2 — Take a Verified Pre-Deployment Backup (PostgreSQL + Attachments)
```powershell
# Run backup from the current release's backup script or direct pg_dump + robocopy
$Stamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
New-Item -ItemType Directory -Force -Path "C:\ShehswarServer\backups" | Out-Null
& "C:\Program Files\PostgreSQL\16\bin\pg_dump.exe" -U postgres -d shehswar_one360 -F c -f "C:\ShehswarServer\backups\pre_deploy_$Stamp.dump"
if ($LASTEXITCODE -ne 0) { throw "Database backup failed! Abort deployment." }

if (Test-Path "C:\ShehswarServer\storage\attachments") {
  robocopy "C:\ShehswarServer\storage\attachments" "C:\ShehswarServer\backups\attachments_$Stamp" /E /R:2 /W:2 /NFL /NDL /NJH /NJS
}
```

#### Step 3 — Stage the New Release via Controller V3 (Before Switching Traffic)
Push the approved commit to GitHub `main` (only when authorized) and run Controller V3 staging/deployment — **or** inspect the newly staged release directory under `C:\ShehswarServer\deployment\releases\`:

```powershell
# Example: identify the newly staged release folder containing commit 6a84fa1c
$NewRelease = (Get-ChildItem "C:\ShehswarServer\deployment\releases" -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
Write-Host "Staged Incoming Release: $NewRelease"
git -C $NewRelease rev-parse HEAD
```

#### Step 4 — Run Read-Only Preflight & Apply Incoming Migrations From `$NewRelease`
*(Always execute from `$NewRelease`, NEVER from `$OldRelease`!)*

```powershell
Push-Location $NewRelease

# 4a. Check Prisma migration status (read-only)
npx prisma migrate status --schema=packages/database/prisma/schema.prisma

# 4b. Run Read-Only Migration Safety Gate Preflight
node scripts\deploy-migrate-gate.cjs --mode=preflight

# 4c. Apply non-destructive additive migrations explicitly authorized for shehswar_one360
npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Prisma migrate deploy failed! Do NOT activate release." }

# 4d. Confirm clean migration status
npx prisma migrate status --schema=packages/database/prisma/schema.prisma

Pop-Location
```

#### Step 5 — Run Targeted Mobile Role Permission Audit & Sync (From `$NewRelease`)
```powershell
Push-Location $NewRelease

# 5a. Read-only audit first (inspect missing/excessive permissions on ROLE_SALES_OFFICER & ROLE_BUSINESS_MANAGER)
node scripts\audit-mobile-role-permissions.cjs

# 5b. Apply targeted sync ONLY after reviewing audit output
node scripts\audit-mobile-role-permissions.cjs --apply --authorize-permissions=shehswar_one360

Pop-Location
```

#### Step 6 — Activate the New Release via Controller V3
Run the Controller V3 deployment/activation script (`C:\ShehswarServer\scripts\shehswar-deploy.ps1`) so it:
1. Updates `C:\ShehswarServer\deployment\active-release.txt` to `$NewRelease`.
2. Stops/replaces PM2 processes using `$NewRelease\ecosystem.config.js` (binding `shehswar-api` and `shehswar-web` `cwd` to `$NewRelease` — **not** `pm2 reload all`).
3. Persists PM2 state (`pm2 save`) and confirms HTTP health on `:4000` and `:3000`.

```powershell
# Trigger Controller V3 activation (follow server-installed script parameters)
powershell -ExecutionPolicy Bypass -File "C:\ShehswarServer\scripts\shehswar-deploy.ps1"

# Verify active release pointer and PM2 working directories match $NewRelease
Get-Content "C:\ShehswarServer\deployment\active-release.txt"
pm2 show shehswar-api | Select-String "exec cwd|status|restarts"
pm2 show shehswar-web | Select-String "exec cwd|status|restarts"
```

### 4.4 Controlled Migration Gate (`scripts/deploy-migrate-gate.cjs`)

- **Default Mode (`--mode=preflight`):** Strictly read-only. Verifies database identity (`current_database()`), complete 122-table baseline schema match, absence of duplicate active ledger/journal blockers, legacy posting consistency, and exits `0` only when migrations are up to date.
- **Explicit Apply Mode (`--mode=apply --apply --authorize-migration=shehswar_one360`):** Requires both `--apply` and exact database-name authorization matching `current_database()`. Re-runs full preflight first, refuses to mark baseline applied on incomplete schemas, applies `prisma migrate deploy`, and never triggers historical financial posting.

### 4.5 Targeted Mobile Role Permission Sync (`scripts/audit-mobile-role-permissions.cjs`)

- Touches **exclusively** `ROLE_SALES_OFFICER` and `ROLE_BUSINESS_MANAGER`.
- Never modifies `ROLE_SUPER_ADMIN`, `ROLE_COMPANY_ADMIN`, `ROLE_ACCOUNTANT`, `ROLE_WAREHOUSE_MASTER`, `ROLE_AREA_MANAGER`, or custom production roles.
- Requires `--apply --authorize-permissions=shehswar_one360` matching `current_database()` to write changes inside a Prisma transaction.

### 4.6 Historical Financial Posting Policy (Strictly Manual)

- `scripts/shehswar-agv-historical-financial-posting.cjs` is **never** executed by Controller V3, `build-production.bat`, `start-production.bat`, or `deploy-migrate-gate.cjs`.
- Production Agriventure Pakistan historical documents (163 invoices, 1 sales return, PKR 22,777,768 net receivable movement) are already financially posted (`financialPostingStatus = POSTED`, `inventoryPostingStatus = PENDING`). Do **not** re-run historical posting against already-posted records.

---

## 5. Backup & Restoration Procedures

### 5.1 Automated Daily Backup (`scripts/backup-db.bat`)

`scripts/backup-db.bat` performs two backups on every run:
1. **PostgreSQL SQL Dump:** Runs `pg_dump` (detecting Docker `shehswar_postgres` or local `C:\Program Files\PostgreSQL\16\bin\pg_dump.exe`) to `backups\shehswar_backup_<TIMESTAMP>.sql`.
2. **Persistent Attachments Mirror:** Runs `robocopy` from `C:\ShehswarServer\storage\attachments` (fallback `apps\api\storage\attachments`) to `backups\attachments_<TIMESTAMP>\`.

Configure via **Windows Task Scheduler** → Daily at `23:00` (11:00 PM) running as Administrator with highest privileges.

### 5.2 Manual Pre-Deployment Full Snapshot (DB + Attachments)

Use the compressed custom-format `pg_dump -F c` command in [Step 2 above](#step-2--take-a-verified-pre-deployment-backup-postgresql--attachments) before every schema migration or release promotion, and verify the resulting `.dump` file size is non-zero before proceeding.

### 5.3 Database & Attachment Restoration

> [!WARNING]
> Always stop `shehswar-api` (`pm2 stop shehswar-api`) before restoring the database so no open connections block `pg_restore` or write partial records mid-restore.

```powershell
# 1. Stop API to release active DB connections
pm2 stop shehswar-api

# 2a. Restore from custom-format dump (.dump)
& "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" -U postgres -d shehswar_one360 --clean --if-exists "C:\ShehswarServer\backups\pre_deploy_<STAMP>.dump"

# 2b. OR restore from plain SQL backup (.sql) into a freshly recreated DB
# & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -d shehswar_one360 -f "C:\ShehswarServer\backups\shehswar_backup_<STAMP>.sql"

# 3. Restore attachments if required
robocopy "C:\ShehswarServer\backups\attachments_<STAMP>" "C:\ShehswarServer\storage\attachments" /E /R:2 /W:2

# 4. Start API and verify health
pm2 start shehswar-api
```

---

## 6. Controlled Rollback & Schema Compatibility

### 6.1 Application Release Rollback (Controller V3)

Because every release directory under `C:\ShehswarServer\deployment\releases\` is immutable:
1. Identify the last known good release path `$PrevRelease` under `C:\ShehswarServer\deployment\releases\`.
2. Update `C:\ShehswarServer\deployment\active-release.txt` to `$PrevRelease`.
3. Re-register PM2 processes from `$PrevRelease\ecosystem.config.js` (`pm2 delete shehswar-api shehswar-web`; `Push-Location $PrevRelease; pm2 start ecosystem.config.js; pm2 save; Pop-Location`) — or invoke Controller V3's rollback handler if configured.
4. Confirm `pm2 show shehswar-api` and `pm2 show shehswar-web` report `exec cwd` inside `$PrevRelease`.

### 6.2 Schema Migration Rollback Limitations

- **Backward Compatibility of Additive Migrations:** Migrations `20261215120000`, `20261217150000`, and `20261218120000` are strictly **additive** (new nullable/defaulted columns and new tables only). Therefore, rolling back application binaries to the immediately preceding release works **without** needing to undo the database schema.
- **Full Database Downgrade:** Prisma does not execute automatic down-migrations. If a full database rollback is ever required, restore the pre-deployment `.dump` snapshot captured in Step 2 (note: any business transactions entered *after* the backup timestamp would be lost, so only restore DB backups during a maintenance freeze).

---

## 7. Windows Server Hardening & 24/7 Uptime Settings

1. **Disable Sleep & Hibernate:** Windows Settings → Power & Sleep → Sleep = **Never**.
2. **BIOS AC Power Recovery:** Enable **Restore on AC Power Loss → Power On** so the server boots automatically after generator/UPS recovery.
3. **Native Services:** Verify `postgresql-x64-16`, `cloudflared`, and PM2 Windows startup (`pm2-startup install` + `pm2 save`) are all set to Automatic startup.
4. **Windows Defender Firewall (LAN Access Only):** Allow inbound TCP `3000` only if local office LAN machines access the server directly (`http://<server-lan-ip>:3000`); keep PostgreSQL (`5432`) and Redis (`6379`) bound to localhost / blocked from public internet.
5. **Storage Permissions:** Ensure the Windows account running PM2 (`shehswar-api`) has Read/Write/Modify NTFS permissions on `C:\ShehswarServer\storage\attachments`.

---

## 8. Post-Deployment Verification Checklist

Execute immediately after Controller V3 activates the release:

- [ ] `Get-Content C:\ShehswarServer\deployment\active-release.txt` points to the new release directory.
- [ ] `pm2 show shehswar-api` and `pm2 show shehswar-web` both report `status: online` and `exec cwd` inside the new release directory.
- [ ] `npx prisma migrate status --schema=packages/database/prisma/schema.prisma` (run from the new release directory) reports **Database schema is up to date!**
- [ ] Local health endpoints respond `200 OK`: `http://localhost:4000/api/v1/health` and `http://localhost:3000/login`.
- [ ] Public Cloudflare Tunnel URL (`https://erp.<domain>`) loads over HTTPS cleanly.
- [ ] Desktop ERP (`/`): Admin login succeeds (no HTTP 431 error), company switcher works, company logo renders on PDFs, historical Agriventure ledger totals remain intact (PKR 22,777,768 net historical receivable movement preserved).
- [ ] Mobile Workspace (`/mobile`):
  - Sales Officer login opens `/mobile`, fuzzy dealer search works, Scheme → Rate List pricing resolves, PR submits cleanly with AND without an uploaded photo.
  - Regional Manager login opens `/mobile`, approves Stage-1 SO → `PENDING_ADMIN_APPROVAL`, approves Regional Employee Expense, views all 38 Area Accounts reports + exports PDF/Excel, and cannot mutate financial records (`403`).
- [ ] Upload a test PR image and verify the file persists inside `C:\ShehswarServer\storage\attachments\<companyId>\`.

---

## 9. Troubleshooting Runbook

| Symptom | Root Cause | Resolution |
| :--- | :--- | :--- |
| **New features missing after deployment even though build succeeded** | `pm2 reload all` was run instead of Controller V3 release activation; PM2 `cwd` still points to old release | Check `pm2 show shehswar-api` (`exec cwd`) vs `active-release.txt`. Re-activate via Controller V3 so PM2 starts from the new release's `ecosystem.config.js` and `pm2 save`. |
| **`prisma migrate status` shows no pending migrations before deploy** | Command was accidentally executed inside the *old* active release folder | Always `Push-Location $NewRelease` before running `prisma migrate status`, `deploy-migrate-gate.cjs`, or `prisma migrate deploy`. |
| **Migration fails with `BLOCKING IDEMPOTENCY ERROR`** | Pre-existing duplicate active rows in `dealer_ledger_entries` or `journal_entries` | The migration rolled back atomically without data loss. Run `deploy-migrate-gate.cjs --mode=preflight` to list exact duplicate keys, reconcile them manually with Finance, then retry `prisma migrate deploy`. |
| **HTTP `431 Request Header Fields Too Large` on Admin login** | Stale legacy bloated JWT cached in browser `localStorage` from an older release | Clear site storage / log out and sign in again; commit `6a84fa1c` issues compact JWTs and resolves permissions fresh from PostgreSQL. |
| **API returns `403 Forbidden` for RM/SO on expected action** | Stale production role permissions in `role_permissions` | Run `node scripts\audit-mobile-role-permissions.cjs` (from active release) to audit, then apply with `--apply --authorize-permissions=shehswar_one360`. |
| **Uploaded PR photo returns `404 Attachment file is missing from storage`** | `SHEHSWAR_STORAGE_DIR` pointed inside an old deleted release folder | Set `SHEHSWAR_STORAGE_DIR=C:\ShehswarServer\storage\attachments`, verify directory exists with NTFS write permissions, and copy any orphaned files from backup. |
| **Public domain shows Cloudflare `502 Bad Gateway`** | `shehswar-web` (`:3000`) stopped or `cloudflared` service restarted | Run `pm2 status` and `Get-Service cloudflared`; inspect `pm2 logs shehswar-web --lines 100`. |
| **`pg_dump` fails in `backup-db.bat`** | PostgreSQL installed in a version path other than `16` or `PGPASSWORD` not configured in `.pgpass` | Verify PostgreSQL binary path (`C:\Program Files\PostgreSQL\<ver>\bin\pg_dump.exe`) and configure `%APPDATA%\postgresql\pgpass.conf` for unattended scheduled backups. |
