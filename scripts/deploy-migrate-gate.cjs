#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 - Controlled Production Migration Gate
 *
 * Ensures required PostgreSQL schema migrations are applied and verified BEFORE
 * starting or activating a new backend API release.
 *
 * Safety guarantees:
 *   - Non-destructive: uses `prisma migrate deploy` (never reset / --accept-data-loss).
 *   - Handles one-time baselining safely when an existing production database already
 *     contains baseline tables (e.g. "sales_invoices") without "_prisma_migrations".
 *   - Aborts release activation (non-zero exit) if any migration or verification fails.
 *   - NEVER automatically runs historical financial posting.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BASELINE_MIGRATION = '20260101000000_baseline';

function loadEnv() {
  if (process.env.DATABASE_URL) return;
  const candidates = [
    path.resolve(process.cwd(), 'apps/api/.env'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../apps/api/.env'),
    path.resolve(__dirname, '../.env'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const eq = t.indexOf('=');
        if (eq === -1) continue;
        const k = t.slice(0, eq).trim();
        let v = t.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1);
        }
        if (!(k in process.env)) process.env[k] = v;
      }
      return;
    }
  }
}

async function ensureBaselineIfExistingSchema(prismaSchemaPath) {
  let PrismaClient;
  try {
    ({ PrismaClient } = require(path.resolve(process.cwd(), 'node_modules/@prisma/client')));
  } catch {
    ({ PrismaClient } = require('@prisma/client'));
  }
  const prisma = new PrismaClient();
  try {
    const existingTables = await prisma.$queryRaw`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('sales_invoices', '_prisma_migrations')
    `;
    const tableSet = new Set(existingTables.map((r) => r.table_name));
    if (tableSet.has('sales_invoices')) {
      let hasBaseline = false;
      if (tableSet.has('_prisma_migrations')) {
        const applied = await prisma.$queryRaw`
          SELECT migration_name FROM "_prisma_migrations" WHERE migration_name = ${BASELINE_MIGRATION} AND finished_at IS NOT NULL
        `;
        hasBaseline = applied.length > 0;
      }
      if (!hasBaseline) {
        console.log(`[Migration Gate] Existing database schema detected without baseline marker. Resolving ${BASELINE_MIGRATION}...`);
        execSync(`npx prisma migrate resolve --applied "${BASELINE_MIGRATION}" --schema="${prismaSchemaPath}"`, {
          stdio: 'inherit',
        });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  loadEnv();
  const repoRoot = path.resolve(__dirname, '..');
  const schemaPath = path.resolve(repoRoot, 'packages/database/prisma/schema.prisma');

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured. Refusing to activate API.');
  }

  console.log('[Migration Gate] Checking existing schema baseline state...');
  await ensureBaselineIfExistingSchema(schemaPath);

  console.log('[Migration Gate] Applying pending non-destructive Prisma migrations...');
  execSync(`npx prisma migrate deploy --schema="${schemaPath}"`, {
    stdio: 'inherit',
  });

  console.log('[Migration Gate] Verifying database schema migration status...');
  execSync(`npx prisma migrate status --schema="${schemaPath}"`, {
    stdio: 'inherit',
  });

  console.log('[Migration Gate] Schema verified. API release is cleared for startup.');
}

main().catch((err) => {
  console.error('[Migration Gate FAILED]', err && err.message ? err.message : err);
  console.error('[Migration Gate] Aborting release activation to prevent incompatible API code from starting.');
  process.exit(1);
});
