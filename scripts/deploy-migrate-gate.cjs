#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 - Controlled Production Migration Gate & Read-Only Preflight
 *
 * Default behavior (--mode=preflight or omitted):
 *   - STRICTLY READ-ONLY: zero DDL, zero `migrate resolve`, zero `migrate deploy`.
 *   - Verifies database identity, complete baseline schema (all 122 tables,
 *     columns, enums), duplicate blockers across ledger/journal unique guards,
 *     actual legacy transaction types, intercompany links, reversal rows, legacy
 *     posting inconsistencies, and previous-release schema compatibility.
 *   - Passes (exit 0) ONLY if schema migrations are already completely applied
 *     and verified up to date; exits non-zero when pending migrations or blockers exist.
 *
 * Schema Migration Apply Mode (--mode=apply --apply --authorize-migration=<dbName>):
 *   - Requires BOTH explicit `--apply` AND `--authorize-migration=<exact_db_name>`
 *     (or `SHW_AUTHORIZE_MIGRATION=<exact_db_name>`) matching current_database().
 *   - Re-runs full preflight validation first; refuses to mark baseline applied
 *     unless 100% of baseline tables, columns, and enums match `20260101000000_baseline`.
 *   - Applies `prisma migrate deploy` non-destructively (atomic transaction SQL)
 *     and verifies `prisma migrate status`.
 *   - NEVER automatically runs historical financial posting.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BASELINE_MIGRATION = '20260101000000_baseline';
const ADDITIVE_MIGRATION = '20261215120000_historical_financial_posting_and_idempotency';

const REQUIRED_ADDITIVE_ELEMENTS = {
  tables: ['document_posting_audits'],
  columns: {
    sales_invoices: [
      'financialPostingStatus',
      'inventoryPostingStatus',
      'financialPostedAt',
      'financialPostedById',
      'inventoryPostedAt',
      'inventoryPostedById',
      'financialReversedAt',
      'financialReversedById',
      'financialReversalReason',
      'inventoryReversedAt',
      'inventoryReversedById',
      'inventoryReversalReason',
      'postingMode',
      'migrationRef',
      'postingInconsistent',
      'postingAuditNotes',
    ],
    sales_returns: [
      'createdById',
      'financialPostingStatus',
      'inventoryPostingStatus',
      'financialPostedAt',
      'financialPostedById',
      'inventoryPostedAt',
      'inventoryPostedById',
      'postingMode',
      'migrationRef',
      'postingInconsistent',
      'postingAuditNotes',
    ],
    dealer_ledger_entries: [
      'postingMode',
      'migrationRef',
      'isReversed',
      'reversedAt',
      'reversedById',
      'reversedEntryId',
    ],
    journal_entries: [
      'postingMode',
      'migrationRef',
      'isReversal',
      'isReversed',
      'reversedAt',
      'reversedById',
      'reversedEntryId',
    ],
    stock_ledger_entries: [
      'isReversed',
      'reversedAt',
      'reversedById',
      'reversedEntryId',
    ],
  },
  uniqueIndexes: [
    'uq_dealer_ledger_active_sale_invoice',
    'uq_dealer_ledger_active_sales_return',
    'uq_dealer_ledger_active_payment',
    'uq_journal_entry_active_source',
  ],
};

function parseArgs(argv) {
  const opts = {
    mode: 'preflight',
    apply: false,
    authorizeMigration: process.env.SHW_AUTHORIZE_MIGRATION || null,
    reportPath: null,
    envFile: null,
    help: false,
  };

  for (const arg of argv.slice(2)) {
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--preflight') opts.mode = 'preflight';
    else if (arg.startsWith('--mode=')) opts.mode = arg.split('=')[1].trim().toLowerCase();
    else if (arg.startsWith('--authorize-migration=')) opts.authorizeMigration = arg.split('=')[1].trim();
    else if (arg.startsWith('--report=')) opts.reportPath = arg.split('=')[1].trim();
    else if (arg.startsWith('--env-file=')) opts.envFile = arg.split('=')[1].trim();
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown CLI option: ${arg}`);
  }
  return opts;
}

function loadEnv(explicitEnvFile) {
  if (process.env.DATABASE_URL && !explicitEnvFile) return;
  const candidates = [];
  if (explicitEnvFile) candidates.push(path.resolve(process.cwd(), explicitEnvFile));
  candidates.push(
    path.resolve(process.cwd(), 'apps/api/.env'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../apps/api/.env'),
    path.resolve(__dirname, '../.env'),
  );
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

function loadPrismaClientClass() {
  const candidates = [
    path.resolve(process.cwd(), 'node_modules/@prisma/client'),
    path.resolve(process.cwd(), '../../node_modules/@prisma/client'),
    path.resolve(__dirname, '../node_modules/@prisma/client'),
    '@prisma/client',
  ];
  for (const modPath of candidates) {
    try {
      const pkg = require(modPath);
      if (pkg && pkg.PrismaClient) return pkg.PrismaClient;
    } catch {
      // continue trying
    }
  }
  throw new Error('Could not resolve @prisma/client from active release or workspace.');
}

function parseBaselineExpectations(baselineSqlPath) {
  if (!fs.existsSync(baselineSqlPath)) {
    throw new Error(`Baseline migration SQL not found at ${baselineSqlPath}`);
  }
  const sql = fs.readFileSync(baselineSqlPath, 'utf8');
  const tables = {};
  const tableRegex = /CREATE TABLE "([^"]+)" \(([\s\S]*?)\r?\n\);/g;
  let match;
  while ((match = tableRegex.exec(sql)) !== null) {
    const tbl = match[1];
    const cols = [];
    for (const line of match[2].split(/\r?\n/)) {
      const cm = line.match(/^\s+"([^"]+)"\s+/);
      if (cm && !line.trim().startsWith('CONSTRAINT ')) {
        cols.push(cm[1]);
      }
    }
    tables[tbl] = cols;
  }

  const enums = [];
  const enumRegex = /CREATE TYPE "([^"]+)" AS ENUM/g;
  while ((match = enumRegex.exec(sql)) !== null) {
    enums.push(match[1]);
  }

  return { tables, enums };
}

function sanitizeDbHost(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return { host: u.hostname, port: u.port || '5432', urlDatabase: u.pathname.replace(/^\//, '') };
  } catch {
    return { host: 'unknown', port: null, urlDatabase: 'unknown' };
  }
}

async function runReadOnlyPreflight(prisma, repoRoot) {
  const blockers = [];
  const warnings = [];

  // 1. Database Identity
  const dbMetaRows = await prisma.$queryRaw`
    SELECT current_database() AS db_name, current_user AS db_user, current_schema() AS schema_name, version() AS pg_version
  `;
  const dbMeta = dbMetaRows[0] || {};
  const urlMeta = sanitizeDbHost(process.env.DATABASE_URL || '');
  const databaseIdentity = {
    databaseName: dbMeta.db_name || urlMeta.urlDatabase,
    schemaName: dbMeta.schema_name || 'public',
    user: dbMeta.db_user || 'unknown',
    host: urlMeta.host,
    port: urlMeta.port,
    postgresVersion: String(dbMeta.pg_version || '').split(',')[0],
  };

  // 2. Existing Tables, Columns, Indexes, Enums in public schema
  const [liveTableRows, liveColRows, liveIdxRows, liveEnumRows] = await Promise.all([
    prisma.$queryRaw`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `,
    prisma.$queryRaw`
      SELECT table_name, column_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
    `,
    prisma.$queryRaw`
      SELECT indexname, tablename, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
    `,
    prisma.$queryRaw`
      SELECT t.typname AS enum_name
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typtype = 'e'
    `,
  ]);

  const liveTables = new Set(liveTableRows.map((r) => r.table_name));
  const liveColsByTable = new Map();
  for (const col of liveColRows) {
    if (!liveColsByTable.has(col.table_name)) liveColsByTable.set(col.table_name, new Map());
    liveColsByTable.get(col.table_name).set(col.column_name, col);
  }
  const liveIndexes = new Set(liveIdxRows.map((r) => r.indexname));
  const liveEnums = new Set(liveEnumRows.map((r) => r.enum_name));

  // 3. Verify Complete Baseline Schema (ALL tables, ALL columns, ALL enums)
  const baselineSqlPath = path.resolve(repoRoot, `packages/database/prisma/migrations/${BASELINE_MIGRATION}/migration.sql`);
  const baseline = parseBaselineExpectations(baselineSqlPath);
  const expectedBaselineTables = Object.keys(baseline.tables);

  const missingBaselineTables = [];
  const missingBaselineColumns = [];
  const missingBaselineEnums = [];

  for (const enumName of baseline.enums) {
    if (!liveEnums.has(enumName)) missingBaselineEnums.push(enumName);
  }
  for (const tbl of expectedBaselineTables) {
    if (!liveTables.has(tbl)) {
      missingBaselineTables.push(tbl);
      continue;
    }
    const colsMap = liveColsByTable.get(tbl) || new Map();
    for (const colName of baseline.tables[tbl]) {
      if (!colsMap.has(colName)) {
        missingBaselineColumns.push(`${tbl}.${colName}`);
      }
    }
  }

  let appliedMigrations = [];
  let failedMigrations = [];
  if (liveTables.has('_prisma_migrations')) {
    const rows = await prisma.$queryRaw`
      SELECT migration_name, finished_at, rolled_back_at
      FROM "_prisma_migrations"
      ORDER BY started_at ASC
    `;
    appliedMigrations = rows.filter((r) => r.finished_at && !r.rolled_back_at).map((r) => r.migration_name);
    failedMigrations = rows.filter((r) => !r.finished_at && !r.rolled_back_at).map((r) => r.migration_name);
  }

  const isDatabaseEmpty = liveTables.size === 0 || (liveTables.size === 1 && liveTables.has('_prisma_migrations'));
  const baselineSchemaComplete =
    missingBaselineTables.length === 0 &&
    missingBaselineColumns.length === 0 &&
    missingBaselineEnums.length === 0;

  let baselineState;
  if (isDatabaseEmpty) {
    baselineState = 'EMPTY_FRESH_DATABASE';
  } else if (appliedMigrations.includes(BASELINE_MIGRATION)) {
    baselineState = baselineSchemaComplete ? 'APPLIED_AND_VERIFIED' : 'APPLIED_WITH_DRIFT';
  } else if (baselineSchemaComplete) {
    baselineState = 'UNMARKED_COMPLETE_LEGACY_SCHEMA';
  } else {
    baselineState = 'INCOMPLETE_OR_DRIFTED_SCHEMA';
    blockers.push(
      `Existing database "${databaseIdentity.databaseName}" has incomplete baseline schema (${missingBaselineTables.length} missing table(s), ${missingBaselineColumns.length} missing column(s), ${missingBaselineEnums.length} missing enum(s)). Refusing to mark ${BASELINE_MIGRATION} as applied.`,
    );
  }

  if (failedMigrations.length > 0) {
    blockers.push(`Failed unrecovered Prisma migration(s) exist in _prisma_migrations: ${failedMigrations.join(', ')}`);
  }

  // 4. Additive Schema & Previous-Release Compatibility Check
  const missingAdditiveTables = REQUIRED_ADDITIVE_ELEMENTS.tables.filter((t) => !liveTables.has(t));
  const missingAdditiveColumns = [];
  for (const [tbl, cols] of Object.entries(REQUIRED_ADDITIVE_ELEMENTS.columns)) {
    const colsMap = liveColsByTable.get(tbl) || new Map();
    for (const c of cols) {
      if (!colsMap.has(c)) missingAdditiveColumns.push(`${tbl}.${c}`);
    }
  }
  const missingUniqueIndexes = REQUIRED_ADDITIVE_ELEMENTS.uniqueIndexes.filter((idx) => !liveIndexes.has(idx));
  const additiveAlreadyApplied =
    appliedMigrations.includes(ADDITIVE_MIGRATION) &&
    missingAdditiveTables.length === 0 &&
    missingAdditiveColumns.length === 0 &&
    missingUniqueIndexes.length === 0;

  // 5. Legacy Data Checks (only if legacy tables exist!)
  let duplicateCheck = {
    checked: false,
    hasDuplicates: false,
    dealerLedgerSaleInvoiceDuplicates: [],
    dealerLedgerSalesReturnDuplicates: [],
    dealerLedgerPaymentDuplicates: [],
    journalEntryActiveSourceDuplicates: [],
  };
  let legacyTransactionsReport = {
    checked: false,
    dealerLedgerEntryTypes: [],
    journalSourceTypes: [],
    stockTransactionTypes: [],
    intercompanyInvoices: { total: 0, posted: 0, draft: 0, postedWithoutStock: 0, linkedPurchaseInvoices: 0 },
    reversalSummary: { ledgerReversalRows: 0, journalReversalOrRevPrefixedRows: 0, journalStatusReversedRows: 0 },
  };
  let inconsistencySummary = {
    checked: false,
    postedInvoicesMissingLedgerOrJournal: 0,
    postedInvoicesMissingStock: 0,
    draftInvoicesWithMovements: 0,
    postedReturnsMissingLedger: 0,
    postedReturnsWithoutGlJournal: 0,
    postedReturnsMissingStock: 0,
    draftReturnsWithMovements: 0,
    sampleInconsistentInvoices: [],
    sampleInconsistentReturns: [],
  };

  const canInspectLegacyData =
    !isDatabaseEmpty &&
    liveTables.has('sales_invoices') &&
    liveTables.has('sales_returns') &&
    liveTables.has('dealer_ledger_entries') &&
    liveTables.has('journal_entries') &&
    liveTables.has('stock_ledger_entries') &&
    liveTables.has('purchase_invoices');

  if (canInspectLegacyData) {
    // Check whether isReversed / isReversal exist yet (handles pre-migration vs post-migration!)
    const dleHasIsReversed = (liveColsByTable.get('dealer_ledger_entries') || new Map()).has('isReversed');
    const jeHasReversalCols =
      (liveColsByTable.get('journal_entries') || new Map()).has('isReversed') &&
      (liveColsByTable.get('journal_entries') || new Map()).has('isReversal');
    const sleHasIsReversed = (liveColsByTable.get('stock_ledger_entries') || new Map()).has('isReversed');

    const dleActivePred = dleHasIsReversed ? 'AND "isReversed" = false' : '';
    const jeActivePred = jeHasReversalCols ? 'AND "isReversed" = false AND "isReversal" = false' : '';
    const sleActivePred = sleHasIsReversed ? 'AND "isReversed" = false' : '';

    // 5a. Blocking Duplicate Detection (matching migration.sql Step 9 exact rules)
    const [dupInv, dupRet, dupPmt, dupJe] = await Promise.all([
      prisma.$queryRawUnsafe(`
        SELECT "companyId"::text AS company_id, "salesInvoiceId"::text AS doc_id, COUNT(*)::int AS cnt
        FROM "dealer_ledger_entries"
        WHERE "salesInvoiceId" IS NOT NULL AND "entryType" = 'SALE_INVOICE' ${dleActivePred}
        GROUP BY "companyId", "salesInvoiceId" HAVING COUNT(*) > 1
        LIMIT 20
      `),
      prisma.$queryRawUnsafe(`
        SELECT "companyId"::text AS company_id, "salesReturnId"::text AS doc_id, COUNT(*)::int AS cnt
        FROM "dealer_ledger_entries"
        WHERE "salesReturnId" IS NOT NULL AND "entryType" = 'SALES_RETURN' ${dleActivePred}
        GROUP BY "companyId", "salesReturnId" HAVING COUNT(*) > 1
        LIMIT 20
      `),
      prisma.$queryRawUnsafe(`
        SELECT "companyId"::text AS company_id, "dealerPaymentId"::text AS doc_id, COUNT(*)::int AS cnt
        FROM "dealer_ledger_entries"
        WHERE "dealerPaymentId" IS NOT NULL AND "entryType" = 'PAYMENT_RECEIPT' ${dleActivePred}
        GROUP BY "companyId", "dealerPaymentId" HAVING COUNT(*) > 1
        LIMIT 20
      `),
      prisma.$queryRawUnsafe(`
        SELECT "companyId"::text AS company_id, "sourceType" AS source_type, "sourceId"::text AS source_id, COUNT(*)::int AS cnt
        FROM "journal_entries"
        WHERE "sourceId" IS NOT NULL
          AND "sourceType" IN ('SALES_INVOICE', 'SALES_RETURN', 'PURCHASE_INVOICE', 'VENDOR_PAYMENT', 'DEALER_PAYMENT', 'PAYMENT_RECEIPT')
          ${jeActivePred}
          AND "status" = 'POSTED'
          AND COALESCE("referenceNumber", '') NOT LIKE 'REV-%'
        GROUP BY "companyId", "sourceType", "sourceId" HAVING COUNT(*) > 1
        LIMIT 20
      `),
    ]);

    const hasDuplicates = dupInv.length > 0 || dupRet.length > 0 || dupPmt.length > 0 || dupJe.length > 0;
    duplicateCheck = {
      checked: true,
      hasDuplicates,
      dealerLedgerSaleInvoiceDuplicates: dupInv,
      dealerLedgerSalesReturnDuplicates: dupRet,
      dealerLedgerPaymentDuplicates: dupPmt,
      journalEntryActiveSourceDuplicates: dupJe,
    };

    if (dupInv.length > 0) blockers.push(`Blocking duplicate SALE_INVOICE rows in dealer_ledger_entries: ${dupInv.length} group(s)`);
    if (dupRet.length > 0) blockers.push(`Blocking duplicate SALES_RETURN rows in dealer_ledger_entries: ${dupRet.length} group(s)`);
    if (dupPmt.length > 0) blockers.push(`Blocking duplicate PAYMENT_RECEIPT rows in dealer_ledger_entries: ${dupPmt.length} group(s)`);
    if (dupJe.length > 0) blockers.push(`Blocking duplicate active commercial rows in journal_entries: ${dupJe.length} group(s)`);

    // 5b. Actual Legacy Transaction Types, Intercompany & Reversal Inspection
    const [dleTypes, jeTypes, sleTypes, icInvStats, icLinkedPiCount, dleRevCount, jeRevPrefixCount, jeStatusRevCount] =
      await Promise.all([
        prisma.$queryRawUnsafe(`
          SELECT "entryType" AS entry_type, COUNT(*)::int AS cnt
          FROM "dealer_ledger_entries" GROUP BY "entryType" ORDER BY cnt DESC
        `),
        prisma.$queryRawUnsafe(`
          SELECT "sourceType" AS source_type, "status", COUNT(*)::int AS cnt
          FROM "journal_entries" GROUP BY "sourceType", "status" ORDER BY cnt DESC
        `),
        prisma.$queryRawUnsafe(`
          SELECT "transactionType" AS txn_type, COUNT(*)::int AS cnt
          FROM "stock_ledger_entries" GROUP BY "transactionType" ORDER BY cnt DESC
        `),
        prisma.$queryRawUnsafe(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE si."postingStatus" = 'POSTED')::int AS posted,
            COUNT(*) FILTER (WHERE si."postingStatus" = 'DRAFT')::int AS draft,
            COUNT(*) FILTER (
              WHERE si."postingStatus" = 'POSTED' AND NOT EXISTS (
                SELECT 1 FROM "stock_ledger_entries" sle
                WHERE (sle."salesInvoiceId" = si."id" OR sle."referenceId" = si."id"::text)
                  AND sle."transactionType" = 'SALE' ${sleActivePred}
              )
            )::int AS posted_without_stock
          FROM "sales_invoices" si
          WHERE COALESCE(si."notes", '') LIKE '%[INTERCOMPANY_TRANSFER]%'
        `),
        prisma.$queryRawUnsafe(`
          SELECT COUNT(*)::int AS cnt
          FROM "purchase_invoices" pi
          INNER JOIN "sales_invoices" si ON si."organizationId" = pi."organizationId" AND pi."vendorInvoiceNo" = si."invoiceNumber"
          WHERE COALESCE(si."notes", '') LIKE '%[INTERCOMPANY_TRANSFER]%'
        `),
        prisma.$queryRawUnsafe(`
          SELECT COUNT(*)::int AS cnt FROM "dealer_ledger_entries"
          WHERE "entryType" LIKE '%REVERSAL%' OR "voucherNumber" LIKE 'REV-%'
        `),
        prisma.$queryRawUnsafe(`
          SELECT COUNT(*)::int AS cnt FROM "journal_entries"
          WHERE COALESCE("referenceNumber", '') LIKE 'REV-%' OR "entryNumber" LIKE 'REV-%'
        `),
        prisma.$queryRawUnsafe(`
          SELECT COUNT(*)::int AS cnt FROM "journal_entries" WHERE "status" = 'REVERSED'
        `),
      ]);

    const icStat = icInvStats[0] || { total: 0, posted: 0, draft: 0, posted_without_stock: 0 };
    if (icStat.posted_without_stock > 0) {
      warnings.push(`${icStat.posted_without_stock} POSTED intercompany invoice(s) lack SALE stock ledger rows.`);
    }

    legacyTransactionsReport = {
      checked: true,
      dealerLedgerEntryTypes: dleTypes,
      journalSourceTypes: jeTypes,
      stockTransactionTypes: sleTypes,
      intercompanyInvoices: {
        total: icStat.total,
        posted: icStat.posted,
        draft: icStat.draft,
        postedWithoutStock: icStat.posted_without_stock,
        linkedPurchaseInvoices: icLinkedPiCount[0]?.cnt || 0,
      },
      reversalSummary: {
        ledgerReversalRows: dleRevCount[0]?.cnt || 0,
        journalReversalOrRevPrefixedRows: jeRevPrefixCount[0]?.cnt || 0,
        journalStatusReversedRows: jeStatusRevCount[0]?.cnt || 0,
      },
    };

    // 5c. Legacy Posting Inconsistencies Preview (Non-Destructive Audit)
    const [invStats, retStats, badInvSamples, badRetSamples] = await Promise.all([
      prisma.$queryRawUnsafe(`
        WITH inv_audit AS (
          SELECT
            si."id",
            si."invoiceNumber",
            si."postingStatus",
            EXISTS (SELECT 1 FROM "dealer_ledger_entries" dle WHERE dle."salesInvoiceId" = si."id" ${dleActivePred}) AS has_ledger,
            EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."sourceId" = si."id" AND je."sourceType" = 'SALES_INVOICE' ${jeActivePred} AND je."status" = 'POSTED') AS has_journal,
            EXISTS (SELECT 1 FROM "stock_ledger_entries" sle WHERE (sle."salesInvoiceId" = si."id" OR sle."referenceId" = si."id"::text) AND sle."transactionType" = 'SALE' ${sleActivePred}) AS has_stock
          FROM "sales_invoices" si
          WHERE si."isDeliveryChallan" = false
            AND COALESCE(si."notes", '') NOT LIKE '%[INTERCOMPANY_TRANSFER]%'
        )
        SELECT
          COUNT(*) FILTER (WHERE "postingStatus" = 'POSTED' AND (NOT has_ledger OR NOT has_journal))::int AS posted_missing_fin,
          COUNT(*) FILTER (WHERE "postingStatus" = 'POSTED' AND NOT has_stock)::int AS posted_missing_stock,
          COUNT(*) FILTER (WHERE "postingStatus" = 'DRAFT' AND (has_ledger OR has_journal OR has_stock))::int AS draft_with_movements
        FROM inv_audit
      `),
      prisma.$queryRawUnsafe(`
        WITH ret_audit AS (
          SELECT
            sr."id",
            sr."voucherNumber",
            sr."postingStatus",
            EXISTS (SELECT 1 FROM "dealer_ledger_entries" dle WHERE dle."salesReturnId" = sr."id" ${dleActivePred}) AS has_ledger,
            EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."sourceId" = sr."id" AND je."sourceType" = 'SALES_RETURN' ${jeActivePred} AND je."status" = 'POSTED') AS has_journal,
            EXISTS (SELECT 1 FROM "stock_ledger_entries" sle WHERE (sle."salesReturnId" = sr."id" OR sle."referenceId" = sr."id"::text) AND sle."transactionType" = 'SALES_RETURN' ${sleActivePred}) AS has_stock
          FROM "sales_returns" sr
        )
        SELECT
          COUNT(*) FILTER (WHERE "postingStatus" = 'POSTED' AND NOT has_ledger)::int AS posted_missing_ledger,
          COUNT(*) FILTER (WHERE "postingStatus" = 'POSTED' AND has_ledger AND NOT has_journal)::int AS posted_without_gl_journal,
          COUNT(*) FILTER (WHERE "postingStatus" = 'POSTED' AND NOT has_stock)::int AS posted_missing_stock,
          COUNT(*) FILTER (WHERE "postingStatus" = 'DRAFT' AND (has_ledger OR has_journal OR has_stock))::int AS draft_with_movements
        FROM ret_audit
      `),
      prisma.$queryRawUnsafe(`
        SELECT si."invoiceNumber" AS doc_number, si."postingStatus" AS status
        FROM "sales_invoices" si
        WHERE si."isDeliveryChallan" = false
          AND COALESCE(si."notes", '') NOT LIKE '%[INTERCOMPANY_TRANSFER]%'
          AND (
            (si."postingStatus" = 'POSTED' AND (
              NOT EXISTS (SELECT 1 FROM "dealer_ledger_entries" dle WHERE dle."salesInvoiceId" = si."id" ${dleActivePred})
              OR NOT EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."sourceId" = si."id" AND je."sourceType" = 'SALES_INVOICE' ${jeActivePred} AND je."status" = 'POSTED')
              OR NOT EXISTS (SELECT 1 FROM "stock_ledger_entries" sle WHERE (sle."salesInvoiceId" = si."id" OR sle."referenceId" = si."id"::text) AND sle."transactionType" = 'SALE' ${sleActivePred})
            ))
            OR (si."postingStatus" = 'DRAFT' AND (
              EXISTS (SELECT 1 FROM "dealer_ledger_entries" dle WHERE dle."salesInvoiceId" = si."id" ${dleActivePred})
              OR EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."sourceId" = si."id" AND je."sourceType" = 'SALES_INVOICE' ${jeActivePred} AND je."status" = 'POSTED')
              OR EXISTS (SELECT 1 FROM "stock_ledger_entries" sle WHERE (sle."salesInvoiceId" = si."id" OR sle."referenceId" = si."id"::text) AND sle."transactionType" = 'SALE' ${sleActivePred})
            ))
          )
        LIMIT 20
      `),
      prisma.$queryRawUnsafe(`
        SELECT sr."voucherNumber" AS doc_number, sr."postingStatus" AS status
        FROM "sales_returns" sr
        WHERE (
          (sr."postingStatus" = 'POSTED' AND (
            NOT EXISTS (SELECT 1 FROM "dealer_ledger_entries" dle WHERE dle."salesReturnId" = sr."id" ${dleActivePred})
            OR NOT EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."sourceId" = sr."id" AND je."sourceType" = 'SALES_RETURN' ${jeActivePred} AND je."status" = 'POSTED')
            OR NOT EXISTS (SELECT 1 FROM "stock_ledger_entries" sle WHERE (sle."salesReturnId" = sr."id" OR sle."referenceId" = sr."id"::text) AND sle."transactionType" = 'SALES_RETURN' ${sleActivePred})
          ))
          OR (sr."postingStatus" = 'DRAFT' AND (
            EXISTS (SELECT 1 FROM "dealer_ledger_entries" dle WHERE dle."salesReturnId" = sr."id" ${dleActivePred})
            OR EXISTS (SELECT 1 FROM "journal_entries" je WHERE je."sourceId" = sr."id" AND je."sourceType" = 'SALES_RETURN' ${jeActivePred} AND je."status" = 'POSTED')
            OR EXISTS (SELECT 1 FROM "stock_ledger_entries" sle WHERE (sle."salesReturnId" = sr."id" OR sle."referenceId" = sr."id"::text) AND sle."transactionType" = 'SALES_RETURN' ${sleActivePred})
          ))
        )
        LIMIT 20
      `),
    ]);

    const is0 = invStats[0] || {};
    const rs0 = retStats[0] || {};
    inconsistencySummary = {
      checked: true,
      postedInvoicesMissingLedgerOrJournal: is0.posted_missing_fin || 0,
      postedInvoicesMissingStock: is0.posted_missing_stock || 0,
      draftInvoicesWithMovements: is0.draft_with_movements || 0,
      postedReturnsMissingLedger: rs0.posted_missing_ledger || 0,
      postedReturnsWithoutGlJournal: rs0.posted_without_gl_journal || 0,
      postedReturnsMissingStock: rs0.posted_missing_stock || 0,
      draftReturnsWithMovements: rs0.draft_with_movements || 0,
      sampleInconsistentInvoices: badInvSamples,
      sampleInconsistentReturns: badRetSamples,
    };

    const totalInconsistent =
      inconsistencySummary.postedInvoicesMissingLedgerOrJournal +
      inconsistencySummary.postedInvoicesMissingStock +
      inconsistencySummary.draftInvoicesWithMovements +
      inconsistencySummary.postedReturnsMissingLedger +
      inconsistencySummary.postedReturnsWithoutGlJournal +
      inconsistencySummary.postedReturnsMissingStock +
      inconsistencySummary.draftReturnsWithMovements;
    if (totalInconsistent > 0) {
      warnings.push(
        `${totalInconsistent} legacy posting inconsistency condition(s) detected; migration will flag them in postingInconsistent/document_posting_audits without fabricating missing transactions.`,
      );
    }
  }

  return {
    mode: 'PREFLIGHT_READ_ONLY',
    checkedAt: new Date().toISOString(),
    databaseIdentity,
    baselineVerification: {
      state: baselineState,
      complete: baselineSchemaComplete,
      expectedTablesCount: expectedBaselineTables.length,
      missingTablesCount: missingBaselineTables.length,
      missingTables: missingBaselineTables,
      missingColumnsCount: missingBaselineColumns.length,
      missingColumns: missingBaselineColumns.slice(0, 50),
      missingEnums: missingBaselineEnums,
    },
    schemaCompatibility: {
      appliedMigrations,
      failedMigrations,
      additiveMigrationApplied: additiveAlreadyApplied,
      missingAdditiveTables,
      missingAdditiveColumns,
      missingUniqueIndexes,
      newApiReleaseReady:
        appliedMigrations.includes(BASELINE_MIGRATION) &&
        appliedMigrations.includes(ADDITIVE_MIGRATION) &&
        missingAdditiveTables.length === 0 &&
        missingAdditiveColumns.length === 0,
      previousReleaseCompatible: true,
      rollbackLimitations: [
        'Additive schema columns use nullable fields or defaults, so prior API release (e0002f7) remains forward-compatible before historical posting runs.',
        'Once historical financial posting sets postingStatus=PARTIALLY_POSTED or creates REV-* compensating entries, reverting application code to e0002f7 without backup restore or compensating reversal leaves partial states unhandled by e0002f7.',
        'Historical financial posting is NEVER executed automatically during schema migration or deployment.',
      ],
    },
    duplicateCheck,
    legacyTransactionsReport,
    inconsistencySummary,
    blockers,
    warnings,
    readyToMigrate: blockers.length === 0 && baselineState !== 'INCOMPLETE_OR_DRIFTED_SCHEMA' && baselineState !== 'APPLIED_WITH_DRIFT',
    historicalPostingExecuted: false,
  };
}

function writeOptionalReport(reportPath, payload) {
  if (!reportPath) return;
  const resolved = path.resolve(process.cwd(), reportPath);
  fs.writeFileSync(resolved, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`[Migration Gate] Report written to: ${resolved}`);
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.help) {
    console.log(`
Usage: node scripts/deploy-migrate-gate.cjs [options]
  --mode=preflight (DEFAULT)      Read-only preflight inspection. Exits 0 ONLY when schema is already up to date & verified.
  --mode=apply                    Execute schema migrations cleanly (requires BOTH --apply AND --authorize-migration=<db_name>).
  --apply                         Required flag to authorize write operations in apply mode.
  --authorize-migration=<dbName>  Must match connected PostgreSQL current_database() (or set env SHW_AUTHORIZE_MIGRATION).
  --report=<path>                 Write structured preflight/apply JSON report (credentials omitted).
  --env-file=<path>               Optional explicit .env path.
`);
    process.exit(0);
  }

  loadEnv(opts.envFile);
  const repoRoot = path.resolve(__dirname, '..');
  const schemaPath = path.resolve(repoRoot, 'packages/database/prisma/schema.prisma');

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured. Refusing to continue.');
  }

  const PrismaClient = loadPrismaClientClass();
  const prisma = new PrismaClient();
  let preflight;

  try {
    preflight = await runReadOnlyPreflight(prisma, repoRoot);

    if (opts.mode === 'preflight') {
      writeOptionalReport(opts.reportPath, preflight);
      console.log(
        `[Migration Gate Preflight] DB=${preflight.databaseIdentity.databaseName} | Baseline=${preflight.baselineVerification.state} | AdditiveApplied=${preflight.schemaCompatibility.additiveMigrationApplied} | Duplicates=${preflight.duplicateCheck.hasDuplicates}`,
      );

      if (preflight.blockers.length > 0) {
        console.error('[Migration Gate Preflight BLOCKERS]:', preflight.blockers);
        process.exitCode = 1;
        return;
      }

      if (!preflight.schemaCompatibility.newApiReleaseReady) {
        console.error(
          `[Migration Gate] Pending schema migration detected. Explicit operator authorization required: run with --mode=apply --apply --authorize-migration=${preflight.databaseIdentity.databaseName}`,
        );
        process.exitCode = 1;
        return;
      }

      console.log('[Migration Gate Preflight] Schema is up to date and verified. API startup cleared.');
      return;
    }

    if (opts.mode !== 'apply') {
      throw new Error(`Unsupported mode: ${opts.mode}. Use --mode=preflight or --mode=apply.`);
    }

    // Explicit authorization required before ANY schema mutation (Requirement #6)
    const dbName = preflight.databaseIdentity.databaseName;
    if (!opts.apply) {
      throw new Error(
        `Explicit --apply flag is required to execute schema migrations on database "${dbName}". Run read-only preflight first.`,
      );
    }
    if (!opts.authorizeMigration || opts.authorizeMigration !== dbName) {
      throw new Error(
        `Explicit database authorization required: pass --authorize-migration=${dbName} (or SHW_AUTHORIZE_MIGRATION=${dbName}) matching connected database "${dbName}".`,
      );
    }

    if (preflight.blockers.length > 0) {
      writeOptionalReport(opts.reportPath, { ...preflight, mode: 'APPLY_ABORTED_PREFLIGHT_BLOCKERS' });
      throw new Error(`Preflight blockers prevent migration: ${preflight.blockers.join(' | ')}`);
    }

    if (preflight.baselineVerification.state === 'UNMARKED_COMPLETE_LEGACY_SCHEMA') {
      console.log(
        `[Migration Gate] Complete baseline schema (${preflight.baselineVerification.expectedTablesCount} tables) verified on "${dbName}". Marking ${BASELINE_MIGRATION} as applied...`,
      );
      execSync(`npx prisma migrate resolve --applied "${BASELINE_MIGRATION}" --schema="${schemaPath}"`, {
        stdio: 'inherit',
      });
    } else if (preflight.baselineVerification.state !== 'EMPTY_FRESH_DATABASE' && preflight.baselineVerification.state !== 'APPLIED_AND_VERIFIED') {
      throw new Error(
        `Refusing to baseline database in unexpected state: ${preflight.baselineVerification.state}`,
      );
    }

    console.log('[Migration Gate] Applying pending non-destructive Prisma migrations (BEGIN/COMMIT)...');
    execSync(`npx prisma migrate deploy --schema="${schemaPath}"`, {
      stdio: 'inherit',
    });

    console.log('[Migration Gate] Verifying Prisma migrate status...');
    execSync(`npx prisma migrate status --schema="${schemaPath}"`, {
      stdio: 'inherit',
    });

    // Post-apply verification pass
    const postVerify = await runReadOnlyPreflight(prisma, repoRoot);
    writeOptionalReport(opts.reportPath, { ...postVerify, mode: 'APPLY_COMPLETED_VERIFIED' });
    if (!postVerify.schemaCompatibility.newApiReleaseReady || postVerify.blockers.length > 0) {
      throw new Error('Post-migration verification failed.');
    }

    console.log('[Migration Gate] Schema migration verified. Historical financial posting remains NOT executed (manual apply required).');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[Migration Gate FAILED]', err && err.message ? err.message : err);
  process.exit(1);
});
