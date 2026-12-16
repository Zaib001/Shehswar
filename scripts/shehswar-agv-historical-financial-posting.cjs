#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 ERP - Historical Financial Posting & Verification CLI
 * Script: shehswar-agv-historical-financial-posting.cjs
 *
 * Scoped by default to Agriventure Pakistan historical imported DRAFT documents
 * (Sales Invoices + Sales Returns), while parameterized via CLI/manifest for
 * future group companies (Nectar, Concept AG, etc.).
 *
 * Supports:
 *   --mode=audit     (DEFAULT, read-only inspection + optional --write-manifest=...)
 *   --mode=init-coa  (read-only dry run by default; pass --apply to create missing approved COA accounts)
 *   --mode=preview   (ACID transactional preview that rolls back cleanly; writes JSON report)
 *   --mode=apply     (requires --apply AND --manifest=<verified-manifest.json>; atomic commit)
 *   --mode=verify    (read-only post-execution integrity, ledger, GL, duplicate & inventory check)
 *
 * Strictly forbids altering warehouse stock, product batches, stock ledger, or COGS.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------------------------------------------------------------------------
// Constants & Default Agriventure Targets (Production Preservation Baseline)
// ---------------------------------------------------------------------------
const DEFAULT_ORG_ID = '66857117-1a92-46b3-bc30-2056da2b4661';
const DEFAULT_COMPANY_ID = '01a23059-0d78-7185-888d-b26fa6c97820';
const DEFAULT_REPORT_FILE = 'shehswar-agv-historical-financial-posting-result.json';

const AGRIVENTURE_EXPECTED = {
  salesInvoicesCount: 163,
  salesReturnsCount: 1,
  totalDocumentsCount: 164,
  salesInvoiceLinesCount: 399,
  salesReturnLinesCount: 8,
  totalSalesQuantity: '18707.0000',
  totalReturnQuantity: '318.0000',
  totalSalesAmount: '22913580.00',
  totalReturnAmount: '135812.00',
  netReceivableMovement: '22777768.00',
};

const CODE_ALIASES = {
  '1000': '101000',
  '1010': '102000',
  '1100': '103000',
  '1200': '104000',
  '2000': '201000',
  '2100': '202000',
  '3000': '301000',
  '4000': '401000',
  '4020': '402000',
  '4030': '403000',
  '4100': '403000',
  '5000': '501000',
  '6000': '601000',
  '6090': '609000',
};

const APPROVED_COA_BLUEPRINT = [
  { code: '101000', name: 'Cash on Hand', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
  { code: '102000', name: 'Operating Bank Account', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
  { code: '103000', name: 'Accounts Receivable (Trade Debtors)', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
  { code: '103500', name: 'Collection Clearing (Unallocated PR)', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
  { code: '104000', name: 'Finished Goods Inventory', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
  { code: '105000', name: 'Raw & Packing Materials Inventory', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
  { code: '201000', name: 'Accounts Payable (Trade Creditors)', type: 'LIABILITY', category: 'CURRENT_LIABILITY', isSystem: true },
  { code: '202000', name: 'Sales Tax Payable (STRN)', type: 'LIABILITY', category: 'CURRENT_LIABILITY', isSystem: true },
  { code: '203000', name: 'Salaries & Wages Payable', type: 'LIABILITY', category: 'CURRENT_LIABILITY', isSystem: true },
  { code: '301000', name: 'Share Capital / Owner Equity', type: 'EQUITY', category: 'EQUITY', isSystem: true },
  { code: '302000', name: 'Retained Earnings', type: 'EQUITY', category: 'EQUITY', isSystem: true },
  { code: '401000', name: 'Sales Revenue - Commercial Goods', type: 'REVENUE', category: 'OPERATING_REVENUE', isSystem: true },
  { code: '402000', name: 'Sales Discounts & Trade Rebates', type: 'REVENUE', category: 'OPERATING_REVENUE', isSystem: true },
  { code: '403000', name: 'Sales Returns & Allowances', type: 'REVENUE', category: 'CONTRA_REVENUE', isSystem: true },
  { code: '501000', name: 'Cost of Goods Sold (COGS)', type: 'EXPENSE', category: 'COGS', isSystem: true },
  { code: '601000', name: 'General & Administrative Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '602000', name: 'Selling & Distribution Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '603000', name: 'Marketing & Field Schemes Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '604000', name: 'Freight & Transportation Charges', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '605000', name: 'Utilities & Communication Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '606000', name: 'Vehicle & Fuel Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '607000', name: 'Salaries & Staff Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  { code: '609000', name: 'Miscellaneous & Other Operating Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
];

// ---------------------------------------------------------------------------
// Exact Fixed-Point BigInt Decimal Arithmetic (4 decimals internally -> 10000n)
// Zero JavaScript floating-point arithmetic anywhere in financial sums.
// ---------------------------------------------------------------------------
function toScaled4(val) {
  if (val === null || val === undefined || val === '') return 0n;
  const s = String(val).trim();
  const neg = s.startsWith('-');
  const clean = (neg ? s.slice(1) : s).replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(clean)) {
    throw new Error(`Invalid numeric value: "${val}"`);
  }
  const [intPart, fracRaw = ''] = clean.split('.');
  const fracPadded = (fracRaw + '00000').slice(0, 5);
  let scaled = BigInt(intPart) * 10000n + BigInt(fracPadded.slice(0, 4));
  // Round half up on 5th digit
  if (Number(fracPadded[4]) >= 5) scaled += 1n;
  return neg ? -scaled : scaled;
}

function scaled4To2(scaled4) {
  const neg = scaled4 < 0n;
  const abs = neg ? -scaled4 : scaled4;
  const rem = abs % 100n;
  let cents = abs / 100n;
  if (rem >= 50n) cents += 1n;
  return neg ? -cents : cents;
}

function formatCents2(cents) {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = abs / 100n;
  const frac = String(abs % 100n).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

function formatScaled4(scaled4) {
  const neg = scaled4 < 0n;
  const abs = neg ? -scaled4 : scaled4;
  const whole = abs / 10000n;
  const frac = String(abs % 10000n).padStart(4, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

function formatScaled4As2(scaled4) {
  return formatCents2(scaled4To2(scaled4));
}

// ---------------------------------------------------------------------------
// Environment, Argument & Prisma Client Resolution
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    mode: 'audit',
    organizationId: DEFAULT_ORG_ID,
    companyId: DEFAULT_COMPANY_ID,
    migrationRef: null,
    manifestPath: null,
    writeManifestPath: null,
    reportPath: DEFAULT_REPORT_FILE,
    envFile: null,
    apply: false,
    skipExpectedCheck: false,
    actorId: 'SYSTEM_HISTORICAL_MIGRATION',
  };

  for (const arg of argv.slice(2)) {
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--skip-expected-check') opts.skipExpectedCheck = true;
    else if (arg.startsWith('--mode=')) opts.mode = arg.split('=')[1].trim().toLowerCase();
    else if (arg.startsWith('--organization-id=')) opts.organizationId = arg.split('=')[1].trim();
    else if (arg.startsWith('--company-id=')) opts.companyId = arg.split('=')[1].trim();
    else if (arg.startsWith('--migration-ref=')) opts.migrationRef = arg.split('=')[1].trim();
    else if (arg.startsWith('--manifest=')) opts.manifestPath = arg.split('=')[1].trim();
    else if (arg.startsWith('--write-manifest=')) opts.writeManifestPath = arg.split('=')[1].trim();
    else if (arg.startsWith('--report=')) opts.reportPath = arg.split('=')[1].trim();
    else if (arg.startsWith('--env-file=')) opts.envFile = arg.split('=')[1].trim();
    else if (arg.startsWith('--actor-id=')) opts.actorId = arg.split('=')[1].trim();
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown CLI option: ${arg}`);
  }
  return opts;
}

function loadEnvIfNeeded(explicitEnvFile) {
  if (process.env.DATABASE_URL && !explicitEnvFile) return null;

  const candidates = [];
  if (explicitEnvFile) candidates.push(path.resolve(process.cwd(), explicitEnvFile));
  candidates.push(path.resolve(process.cwd(), '.env'));
  candidates.push(path.resolve(process.cwd(), 'apps/api/.env'));
  candidates.push(path.resolve(__dirname, '../apps/api/.env'));
  candidates.push(path.resolve(__dirname, '../.env'));

  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
      return file;
    }
  }
  return null;
}

function loadPrismaNamespace() {
  const candidates = [
    path.resolve(process.cwd(), 'node_modules/@prisma/client'),
    path.resolve(process.cwd(), '../../node_modules/@prisma/client'),
    path.resolve(__dirname, '../node_modules/@prisma/client'),
    '@prisma/client',
  ];
  for (const modPath of candidates) {
    try {
      return require(modPath);
    } catch {
      // continue trying
    }
  }
  throw new Error('Could not resolve @prisma/client from active release or workspace node_modules.');
}

function sanitizeDbIdentity(rawUrl) {
  if (!rawUrl) return { databaseName: 'unknown', host: 'unknown', port: null };
  try {
    const u = new URL(rawUrl);
    return {
      databaseName: u.pathname.replace(/^\//, ''),
      host: u.hostname,
      port: u.port || '5432',
    };
  } catch {
    return { databaseName: 'unknown', host: 'unknown', port: null };
  }
}

class PreviewRollbackSignal extends Error {
  constructor(payload) {
    super('PREVIEW_ROLLBACK_SIGNAL');
    this.payload = payload;
  }
}

function computeManifestDigest(docPayload) {
  const canonical = JSON.stringify({
    organizationId: docPayload.organizationId,
    companyId: docPayload.companyId,
    invoices: (docPayload.invoices || []).map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      invoiceDate: i.invoiceDate,
      netAmount: i.netAmount,
      dealerId: i.dealerId,
    })),
    returns: (docPayload.returns || []).map((r) => ({
      id: r.id,
      voucherNumber: r.voucherNumber,
      returnDate: r.returnDate,
      netAmount: r.netAmount,
      dealerId: r.dealerId,
    })),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

// ---------------------------------------------------------------------------
// Core Auditing, COA, Inventory & Financial Helpers
// ---------------------------------------------------------------------------
async function fetchInventorySnapshot(client) {
  const [byCompanyStock, totalBatches, totalLedgerCount, companyNames] = await Promise.all([
    client.warehouseStock.groupBy({
      by: ['companyId'],
      where: { itemType: 'FINISHED_PRODUCT' },
      _sum: { quantityOnHand: true },
      _count: { id: true },
    }),
    client.productBatch.aggregate({
      _sum: { availableQuantity: true },
      _count: { id: true },
    }),
    client.stockLedgerEntry.count({
      where: { isReversed: false },
    }),
    client.company.findMany({
      select: { id: true, name: true, code: true },
    }),
  ]);

  const nameMap = new Map(companyNames.map((c) => [c.id, `${c.name} (${c.code})`]));
  let totalGroupScaled = 0n;
  const companyBreakdown = byCompanyStock.map((row) => {
    const qtyScaled = toScaled4(row._sum.quantityOnHand || 0);
    totalGroupScaled += qtyScaled;
    return {
      companyId: row.companyId,
      companyLabel: nameMap.get(row.companyId) || row.companyId,
      warehouseStockRows: row._count.id,
      finishedProductQuantity: formatScaled4(qtyScaled),
    };
  });

  return {
    companyBreakdown: companyBreakdown.sort((a, b) => a.companyLabel.localeCompare(b.companyLabel)),
    totalFinishedProductQuantity: formatScaled4(totalGroupScaled),
    totalBatchRows: totalBatches._count.id,
    totalBatchAvailableQuantity: formatScaled4(toScaled4(totalBatches._sum.availableQuantity || 0)),
    activeStockLedgerEntryCount: totalLedgerCount,
  };
}

async function resolveConfiguredAccount(client, organizationId, companyId, codeOrAlias) {
  const canonical = CODE_ALIASES[codeOrAlias] || codeOrAlias;
  const candidates = await client.account.findMany({
    where: {
      organizationId,
      isActive: true,
      OR: [
        { accountCode: codeOrAlias },
        { accountCode: canonical },
        { accountCode: { endsWith: `-${canonical}` } },
        { accountCode: { endsWith: `-${codeOrAlias}` } },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });

  if (!candidates || candidates.length === 0) return null;
  if (companyId) {
    const exactCompany = candidates.find(
      (c) => c.companyId === companyId && (c.accountCode === codeOrAlias || c.accountCode === canonical || c.accountCode.endsWith(`-${canonical}`)),
    );
    if (exactCompany) return exactCompany;
  }
  const orgShared = candidates.find((c) => !c.companyId && (c.accountCode === canonical || c.accountCode === codeOrAlias));
  return orgShared || candidates[0];
}

async function auditChartOfAccounts(client, organizationId, companyId, requiredCodes = ['103000', '401000', '202000', '403000']) {
  const resolvedAccounts = {};
  const missingCodes = [];
  const blockers = [];

  for (const code of requiredCodes) {
    const canonical = CODE_ALIASES[code] || code;
    const acct = await resolveConfiguredAccount(client, organizationId, companyId, code);
    if (acct) {
      resolvedAccounts[code] = {
        id: acct.id,
        accountCode: acct.accountCode,
        accountName: acct.accountName,
        accountType: acct.accountType,
        companyId: acct.companyId,
      };
    } else {
      missingCodes.push(canonical);
      const def = APPROVED_COA_BLUEPRINT.find((d) => d.code === canonical);
      blockers.push(`Missing configured COA account ${canonical} (${def ? def.name : code}) in org ${organizationId}`);
    }
  }

  return {
    configured: missingCodes.length === 0,
    requiredCodes,
    missingCodes: Array.from(new Set(missingCodes)),
    blockers,
    resolvedAccounts,
  };
}

async function inspectDuplicates(client, companyId) {
  const [dupLedgerInv, dupLedgerRet, dupJournals] = await Promise.all([
    client.$queryRaw`
      SELECT "salesInvoiceId" AS doc_id, COUNT(*)::int AS cnt
      FROM "dealer_ledger_entries"
      WHERE "companyId" = ${companyId}::uuid AND "salesInvoiceId" IS NOT NULL AND "entryType" = 'SALE_INVOICE' AND "isReversed" = false
      GROUP BY "salesInvoiceId" HAVING COUNT(*) > 1
    `,
    client.$queryRaw`
      SELECT "salesReturnId" AS doc_id, COUNT(*)::int AS cnt
      FROM "dealer_ledger_entries"
      WHERE "companyId" = ${companyId}::uuid AND "salesReturnId" IS NOT NULL AND "entryType" = 'SALES_RETURN' AND "isReversed" = false
      GROUP BY "salesReturnId" HAVING COUNT(*) > 1
    `,
    client.$queryRaw`
      SELECT "sourceType" AS source_type, "sourceId" AS source_id, COUNT(*)::int AS cnt
      FROM "journal_entries"
      WHERE "companyId" = ${companyId}::uuid
        AND "sourceId" IS NOT NULL
        AND "sourceType" IN ('SALES_INVOICE', 'SALES_RETURN', 'PURCHASE_INVOICE', 'VENDOR_PAYMENT', 'DEALER_PAYMENT', 'PAYMENT_RECEIPT')
        AND "isReversed" = false
        AND "isReversal" = false
        AND "status" = 'POSTED'
        AND COALESCE("referenceNumber", '') NOT LIKE 'REV-%'
      GROUP BY "sourceType", "sourceId" HAVING COUNT(*) > 1
    `,
  ]);

  return {
    hasDuplicates: dupLedgerInv.length > 0 || dupLedgerRet.length > 0 || dupJournals.length > 0,
    duplicateSalesInvoiceLedgerGroups: dupLedgerInv,
    duplicateSalesReturnLedgerGroups: dupLedgerRet,
    duplicateActiveJournalGroups: dupJournals,
  };
}

async function discoverHistoricalScope(client, organizationId, companyId, manifestDocFilter = null) {
  const invWhere = {
    organizationId,
    companyId,
    isDeliveryChallan: false,
    OR: [
      { notes: null },
      { NOT: { notes: { contains: '[INTERCOMPANY_TRANSFER]' } } },
    ],
  };
  const retWhere = {
    organizationId,
    companyId,
  };

  if (manifestDocFilter) {
    invWhere.id = { in: manifestDocFilter.invoiceIds };
    retWhere.id = { in: manifestDocFilter.returnIds };
  } else {
    // Scoped to DRAFT documents not yet financially posted (never blindly grabbing non-draft / unrelated items)
    invWhere.postingStatus = 'DRAFT';
    invWhere.financialPostingStatus = 'PENDING';
    retWhere.postingStatus = 'DRAFT';
    retWhere.financialPostingStatus = 'PENDING';
  }

  const [invoices, returns] = await Promise.all([
    client.salesInvoice.findMany({
      where: invWhere,
      include: {
        dealer: { select: { id: true, code: true, name: true, businessName: true, currentBalance: true } },
        items: true,
        dealerLedgerEntries: { where: { isReversed: false } },
      },
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
    }),
    client.salesReturn.findMany({
      where: retWhere,
      include: {
        dealer: { select: { id: true, code: true, name: true, businessName: true, currentBalance: true } },
        items: true,
        dealerLedgerEntries: { where: { isReversed: false } },
      },
      orderBy: [{ returnDate: 'asc' }, { voucherNumber: 'asc' }],
    }),
  ]);

  let invLinesCount = 0;
  let invQtyScaled = 0n;
  let invAmountCents = 0n;
  const validationErrors = [];

  for (const inv of invoices) {
    invLinesCount += inv.items.length;
    let itemsSumCents = 0n;
    for (const it of inv.items) {
      invQtyScaled += toScaled4(it.quantity || 0);
      itemsSumCents += scaled4To2(toScaled4(it.netAmount || 0));
    }
    const netCents = scaled4To2(toScaled4(inv.netAmount || 0));
    const discCents = scaled4To2(toScaled4(inv.discountAmount || 0));
    const taxCents = scaled4To2(toScaled4(inv.taxAmount || 0));
    invAmountCents += netCents;
    if (netCents <= 0n) {
      validationErrors.push(`Invoice ${inv.invoiceNumber} (${inv.id}) has non-positive netAmount.`);
    }
    if (inv.items.length > 0) {
      const diffDirect = netCents > itemsSumCents ? netCents - itemsSumCents : itemsSumCents - netCents;
      const adj = itemsSumCents - discCents + taxCents;
      const diffAdj = netCents > adj ? netCents - adj : adj - netCents;
      if (diffDirect > 100n && diffAdj > 100n) {
        validationErrors.push(
          `Invoice ${inv.invoiceNumber} amount mismatch: netAmount=${formatCents2(netCents)}, itemsSum=${formatCents2(itemsSumCents)}.`,
        );
      }
    }
    if (!inv.invoiceDate || isNaN(new Date(inv.invoiceDate).getTime())) {
      validationErrors.push(`Invoice ${inv.invoiceNumber} (${inv.id}) has missing/invalid invoiceDate.`);
    }
  }

  let retLinesCount = 0;
  let retQtyScaled = 0n;
  let retAmountCents = 0n;

  for (const ret of returns) {
    retLinesCount += ret.items.length;
    for (const it of ret.items) {
      retQtyScaled += toScaled4(it.quantity || 0);
    }
    const netCents = scaled4To2(toScaled4(ret.netAmount || 0));
    retAmountCents += netCents;
    if (netCents <= 0n) {
      validationErrors.push(`SalesReturn ${ret.voucherNumber} (${ret.id}) has non-positive netAmount.`);
    }
    if (!ret.returnDate || isNaN(new Date(ret.returnDate).getTime())) {
      validationErrors.push(`SalesReturn ${ret.voucherNumber} (${ret.id}) has missing/invalid returnDate.`);
    }
  }

  return {
    invoices,
    returns,
    validationErrors,
    aggregates: {
      salesInvoicesCount: invoices.length,
      salesReturnsCount: returns.length,
      totalDocumentsCount: invoices.length + returns.length,
      salesInvoiceLinesCount: invLinesCount,
      salesReturnLinesCount: retLinesCount,
      totalSalesQuantity: formatScaled4(invQtyScaled),
      totalReturnQuantity: formatScaled4(retQtyScaled),
      totalSalesAmount: formatCents2(invAmountCents),
      totalReturnAmount: formatCents2(retAmountCents),
      netReceivableMovement: formatCents2(invAmountCents - retAmountCents),
    },
  };
}

function validateAgainstAgriventureExpectations(aggregates, companyId, skipExpectedCheck) {
  if (skipExpectedCheck || companyId !== DEFAULT_COMPANY_ID) {
    return { checked: false, matchesExpected: true, mismatches: [] };
  }
  const mismatches = [];
  for (const [k, expectedVal] of Object.entries(AGRIVENTURE_EXPECTED)) {
    const actualVal = aggregates[k];
    if (String(actualVal) !== String(expectedVal)) {
      mismatches.push(`Mismatch on ${k}: expected=${expectedVal}, actual=${actualVal}`);
    }
  }
  return {
    checked: true,
    matchesExpected: mismatches.length === 0,
    mismatches,
  };
}

async function recalculateDealersInTx(tx, PrismaNS, companyId, dealerIds) {
  const dealerReconciliations = [];

  for (const dealerId of dealerIds) {
    const rows = await tx.$queryRaw`
      SELECT "id", "code", "name", "currentBalance"
      FROM "dealers"
      WHERE "id" = ${dealerId}::uuid
      FOR UPDATE
    `;
    if (!rows || rows.length === 0) {
      throw new Error(`Dealer ${dealerId} not found during reconciliation`);
    }
    const dealerRow = rows[0];
    const previousBalanceCents = scaled4To2(toScaled4(dealerRow.currentBalance || 0));

    const entries = await tx.dealerLedgerEntry.findMany({
      where: { dealerId, companyId },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    let runningCents = 0n;
    let openingAndAdjustmentCents = 0n;
    let existingPaymentsCents = 0n;
    let totalSalesDebitsCents = 0n;
    let totalReturnCreditsCents = 0n;
    let historicalSalesCents = 0n;
    let historicalReturnsCents = 0n;

    for (const e of entries) {
      const dr = scaled4To2(toScaled4(e.debit || 0));
      const cr = scaled4To2(toScaled4(e.credit || 0));
      runningCents = runningCents + dr - cr;

      const et = String(e.entryType || '').toUpperCase();
      if (et === 'OPENING_BALANCE' || et === 'ADJUSTMENT' || et === 'CREDIT_NOTE' || et === 'DEBIT_NOTE') {
        openingAndAdjustmentCents += dr - cr;
      } else if (et === 'PAYMENT_RECEIPT' || et === 'PR_ALLOCATION' || et === 'PROVISIONAL_RECEIPT') {
        existingPaymentsCents += cr - dr;
      } else if (et === 'SALE_INVOICE' || et === 'SALES_INVOICE') {
        totalSalesDebitsCents += dr;
        if (e.postingMode === 'HISTORICAL') historicalSalesCents += dr;
      } else if (et === 'SALES_RETURN') {
        totalReturnCreditsCents += cr;
        if (e.postingMode === 'HISTORICAL') historicalReturnsCents += cr;
      }

      const storedBalCents = scaled4To2(toScaled4(e.runningBalance || 0));
      if (storedBalCents !== runningCents) {
        await tx.dealerLedgerEntry.update({
          where: { id: e.id },
          data: { runningBalance: new PrismaNS.Decimal(formatCents2(runningCents)) },
        });
      }
    }

    await tx.dealer.update({
      where: { id: dealerId },
      data: { currentBalance: new PrismaNS.Decimal(formatCents2(runningCents)) },
    });

    dealerReconciliations.push({
      dealerId,
      dealerCode: dealerRow.code,
      dealerName: dealerRow.name,
      previousBalance: formatCents2(previousBalanceCents),
      existingOpeningAndAdjustments: formatCents2(openingAndAdjustmentCents),
      existingPayments: formatCents2(existingPaymentsCents),
      historicalSalesDebits: formatCents2(historicalSalesCents),
      historicalReturnCredits: formatCents2(historicalReturnsCents),
      allSalesDebits: formatCents2(totalSalesDebitsCents),
      allReturnCredits: formatCents2(totalReturnCreditsCents),
      resultingBalance: formatCents2(runningCents),
      ledgerEntryCount: entries.length,
    });
  }

  return dealerReconciliations;
}

async function runHistoricalExecution(prisma, PrismaNS, opts, isPreview) {
  const startTs = new Date().toISOString();
  const migrationRef = opts.migrationRef || `AGV-HIST-FIN-${new Date().toISOString().replace(/[:.]/g, '-')}`;

  let manifestData = null;
  if (opts.manifestPath) {
    const absManifest = path.resolve(process.cwd(), opts.manifestPath);
    if (!fs.existsSync(absManifest)) {
      throw new Error(`Manifest file not found: ${absManifest}`);
    }
    manifestData = JSON.parse(fs.readFileSync(absManifest, 'utf8'));
    if (manifestData.organizationId !== opts.organizationId || manifestData.companyId !== opts.companyId) {
      throw new Error('Manifest organizationId/companyId does not match target CLI scope.');
    }
    const expectedSha = computeManifestDigest(manifestData);
    if (manifestData.sha256 && manifestData.sha256 !== expectedSha) {
      throw new Error(`Manifest SHA-256 integrity check failed (expected ${manifestData.sha256}, computed ${expectedSha}).`);
    }
  } else if (!isPreview) {
    throw new Error('--mode=apply requires an audited --manifest=<file.json> and explicit --apply flag.');
  }

  const manifestFilter = manifestData
    ? {
        invoiceIds: (manifestData.invoices || []).map((i) => i.id),
        returnIds: (manifestData.returns || []).map((r) => r.id),
      }
    : null;

  const inventoryBefore = await fetchInventorySnapshot(prisma);

  const executeTxBody = async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: opts.organizationId } });
    const comp = await tx.company.findUnique({ where: { id: opts.companyId } });
    if (!org) throw new Error(`Organization ${opts.organizationId} not found`);
    if (!comp || comp.organizationId !== org.id) {
      throw new Error(`Company ${opts.companyId} not found or does not belong to org ${opts.organizationId}`);
    }

    const dupAudit = await inspectDuplicates(tx, opts.companyId);
    if (dupAudit.hasDuplicates) {
      throw new Error(`Existing duplicate financial records detected: ${JSON.stringify(dupAudit)}`);
    }

    const coa = await auditChartOfAccounts(tx, opts.organizationId, opts.companyId, ['1100', '4000', '2100', '403000']);
    if (!coa.configured) {
      throw new Error(`Chart of Accounts blockers: ${coa.blockers.join(' | ')}`);
    }

    const scope = await discoverHistoricalScope(tx, opts.organizationId, opts.companyId, manifestFilter);
    if (scope.validationErrors.length > 0) {
      throw new Error(`Document validation failed: ${scope.validationErrors.slice(0, 10).join(' | ')}`);
    }

    const expectedCheck = validateAgainstAgriventureExpectations(
      scope.aggregates,
      opts.companyId,
      opts.skipExpectedCheck,
    );
    if (!expectedCheck.matchesExpected) {
      throw new Error(`Historical document scope count/amount mismatch: ${expectedCheck.mismatches.join(' | ')}`);
    }

    if (manifestData) {
      for (const mi of manifestData.invoices || []) {
        const live = scope.invoices.find((x) => x.id === mi.id);
        if (!live) throw new Error(`Manifest invoice missing from live DB: ${mi.invoiceNumber} (${mi.id})`);
        if (formatCents2(scaled4To2(toScaled4(live.netAmount))) !== mi.netAmount) {
          throw new Error(`Manifest amount drift on invoice ${mi.invoiceNumber}: manifest=${mi.netAmount}, db=${live.netAmount}`);
        }
      }
      for (const mr of manifestData.returns || []) {
        const live = scope.returns.find((x) => x.id === mr.id);
        if (!live) throw new Error(`Manifest sales return missing from live DB: ${mr.voucherNumber} (${mr.id})`);
        if (formatCents2(scaled4To2(toScaled4(live.netAmount))) !== mr.netAmount) {
          throw new Error(`Manifest amount drift on return ${mr.voucherNumber}: manifest=${mr.netAmount}, db=${live.netAmount}`);
        }
      }
    }

    // Track dealer pre-states BEFORE posting
    const affectedDealerIds = Array.from(
      new Set([
        ...scope.invoices.map((i) => i.dealerId),
        ...scope.returns.map((r) => r.dealerId),
      ]),
    );

    const dealerPreCheck = [];
    for (const dId of affectedDealerIds) {
      const dealer = await tx.dealer.findUnique({ where: { id: dId }, select: { id: true, code: true, name: true, currentBalance: true } });
      const entries = await tx.dealerLedgerEntry.findMany({ where: { dealerId: dId, companyId: opts.companyId } });
      let derivedCents = 0n;
      for (const e of entries) {
        derivedCents += scaled4To2(toScaled4(e.debit || 0)) - scaled4To2(toScaled4(e.credit || 0));
      }
      const storedCents = scaled4To2(toScaled4(dealer.currentBalance || 0));
      dealerPreCheck.push({
        dealerId: dId,
        code: dealer.code,
        name: dealer.name,
        storedBalanceBefore: formatCents2(storedCents),
        ledgerDerivedBefore: formatCents2(derivedCents),
        preExistingMismatch: formatCents2(storedCents - derivedCents),
      });
    }

    const postedDocuments = [];
    const previouslyPostedDocuments = [];
    const failedDocuments = [];
    let totalPostedDebitCents = 0n;
    let totalPostedCreditCents = 0n;
    let journalCount = 0;

    // Account IDs resolved strictly above
    const arAcct = coa.resolvedAccounts['1100'];
    const salesRevAcct = coa.resolvedAccounts['4000'];
    const taxAcct = coa.resolvedAccounts['2100'];
    const salesRetAcct = coa.resolvedAccounts['403000'];

    const acctDeltas = new Map();
    const accumulateAcctDelta = (acctObj, deltaCents) => {
      acctDeltas.set(acctObj.id, (acctDeltas.get(acctObj.id) || 0n) + deltaCents);
    };

    // Process Sales Invoices
    for (const inv of scope.invoices) {
      await tx.$queryRaw`SELECT "id" FROM "sales_invoices" WHERE "id" = ${inv.id}::uuid FOR UPDATE`;

      const existingActiveLedger = await tx.dealerLedgerEntry.findFirst({
        where: { companyId: inv.companyId, salesInvoiceId: inv.id, entryType: 'SALE_INVOICE', isReversed: false },
      });
      const existingActiveJournal = await tx.journalEntry.findFirst({
        where: { companyId: inv.companyId, sourceType: 'SALES_INVOICE', sourceId: inv.id, isReversed: false, isReversal: false, status: 'POSTED' },
      });

      if (inv.financialPostingStatus === 'POSTED' && existingActiveLedger && existingActiveJournal) {
        previouslyPostedDocuments.push({ type: 'SALES_INVOICE', id: inv.id, number: inv.invoiceNumber });
        continue;
      }
      if (existingActiveLedger || existingActiveJournal) {
        throw new Error(
          `Partial existing financial record conflict on ${inv.invoiceNumber}: ledger=${Boolean(existingActiveLedger)}, journal=${Boolean(existingActiveJournal)}. Resolve before applying.`,
        );
      }

      const netCents = scaled4To2(toScaled4(inv.netAmount || 0));
      const taxCents = scaled4To2(toScaled4(inv.taxAmount || 0));
      const revCents = netCents - taxCents;
      if (netCents <= 0n || taxCents < 0n || revCents < 0n) {
        throw new Error(`Invalid monetary amounts on ${inv.invoiceNumber}`);
      }

      const txnDate = new Date(inv.invoiceDate);

      await tx.dealerLedgerEntry.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: inv.organizationId,
          companyId: inv.companyId,
          dealerId: inv.dealerId,
          entryType: 'SALE_INVOICE',
          referenceId: inv.id,
          voucherNumber: inv.invoiceNumber,
          description: `Historical Sales Invoice ${inv.invoiceNumber}`,
          debit: new PrismaNS.Decimal(formatCents2(netCents)),
          credit: new PrismaNS.Decimal('0.00'),
          runningBalance: new PrismaNS.Decimal('0.00'),
          entryDate: txnDate,
          salesInvoiceId: inv.id,
          sourceType: 'SALE_INVOICE',
          sourceId: inv.id,
          sourceNumber: inv.invoiceNumber,
          postingMode: 'HISTORICAL',
          migrationRef,
          isReversed: false,
        },
      });

      let jvNumber = `JV-${inv.invoiceNumber}`.slice(0, 50);
      const dupJv = await tx.journalEntry.findFirst({ where: { companyId: inv.companyId, entryNumber: jvNumber } });
      if (dupJv) {
        jvNumber = `HJV-${inv.invoiceNumber}`.slice(0, 50);
      }

      const lines = [
        {
          id: crypto.randomUUID(),
          accountId: arAcct.id,
          debit: new PrismaNS.Decimal(formatCents2(netCents)),
          credit: new PrismaNS.Decimal('0.00'),
          description: `Receivable from ${inv.dealer?.name || inv.dealerId}`,
          dealerId: inv.dealerId,
          salesOfficerId: inv.salesOfficerId ?? null,
          territoryId: inv.territoryId ?? null,
          zoneId: inv.zoneId ?? null,
          regionId: inv.regionId ?? null,
        },
      ];
      accumulateAcctDelta(arAcct, netCents); // ASSET normal debit

      if (taxCents > 0n) {
        lines.push({
          id: crypto.randomUUID(),
          accountId: salesRevAcct.id,
          debit: new PrismaNS.Decimal('0.00'),
          credit: new PrismaNS.Decimal(formatCents2(revCents)),
          description: 'Historical Sales Revenue',
          dealerId: inv.dealerId,
          salesOfficerId: inv.salesOfficerId ?? null,
          territoryId: inv.territoryId ?? null,
          zoneId: inv.zoneId ?? null,
          regionId: inv.regionId ?? null,
        });
        accumulateAcctDelta(salesRevAcct, revCents); // REVENUE normal credit

        lines.push({
          id: crypto.randomUUID(),
          accountId: taxAcct.id,
          debit: new PrismaNS.Decimal('0.00'),
          credit: new PrismaNS.Decimal(formatCents2(taxCents)),
          description: 'Historical Sales Tax Payable',
          dealerId: inv.dealerId,
          salesOfficerId: inv.salesOfficerId ?? null,
          territoryId: inv.territoryId ?? null,
          zoneId: inv.zoneId ?? null,
          regionId: inv.regionId ?? null,
        });
        accumulateAcctDelta(taxAcct, taxCents); // LIABILITY normal credit
      } else {
        lines.push({
          id: crypto.randomUUID(),
          accountId: salesRevAcct.id,
          debit: new PrismaNS.Decimal('0.00'),
          credit: new PrismaNS.Decimal(formatCents2(netCents)),
          description: 'Historical Sales Revenue',
          dealerId: inv.dealerId,
          salesOfficerId: inv.salesOfficerId ?? null,
          territoryId: inv.territoryId ?? null,
          zoneId: inv.zoneId ?? null,
          regionId: inv.regionId ?? null,
        });
        accumulateAcctDelta(salesRevAcct, netCents);
      }

      await tx.journalEntry.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: inv.organizationId,
          companyId: inv.companyId,
          entryNumber: jvNumber,
          entryDate: txnDate,
          sourceType: 'SALES_INVOICE',
          sourceId: inv.id,
          referenceNumber: inv.invoiceNumber,
          description: `Historical Sales Invoice ${inv.invoiceNumber} - ${inv.dealer?.name || ''}`,
          totalDebit: new PrismaNS.Decimal(formatCents2(netCents)),
          totalCredit: new PrismaNS.Decimal(formatCents2(netCents)),
          isBalanced: true,
          status: 'POSTED',
          createdById: opts.actorId,
          postingMode: 'HISTORICAL',
          migrationRef,
          isReversal: false,
          isReversed: false,
          lines: { create: lines },
        },
      });
      journalCount += 1;

      const newOverall = inv.inventoryPostingStatus === 'POSTED' ? 'POSTED' : 'PARTIALLY_POSTED';
      await tx.salesInvoice.update({
        where: { id: inv.id },
        data: {
          financialPostingStatus: 'POSTED',
          financialPostedAt: new Date(),
          financialPostedById: opts.actorId,
          postingMode: 'HISTORICAL',
          migrationRef,
          postingInconsistent: false,
          postingStatus: newOverall,
        },
      });

      await tx.documentPostingAudit.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: inv.organizationId,
          companyId: inv.companyId,
          documentType: 'SALES_INVOICE',
          documentId: inv.id,
          documentNumber: inv.invoiceNumber,
          action: 'HISTORICAL_POST',
          postingMode: 'HISTORICAL',
          previousPostingStatus: inv.postingStatus,
          newPostingStatus: newOverall,
          previousFinancialStatus: inv.financialPostingStatus,
          newFinancialStatus: 'POSTED',
          previousInventoryStatus: inv.inventoryPostingStatus,
          newInventoryStatus: inv.inventoryPostingStatus,
          actorId: opts.actorId,
          migrationRef,
          reason: 'Agriventure historical financial posting (inventory untouched)',
        },
      });

      totalPostedDebitCents += netCents;
      postedDocuments.push({ type: 'SALES_INVOICE', id: inv.id, number: inv.invoiceNumber, amount: formatCents2(netCents) });
    }

    // Process Sales Returns
    for (const sr of scope.returns) {
      await tx.$queryRaw`SELECT "id" FROM "sales_returns" WHERE "id" = ${sr.id}::uuid FOR UPDATE`;

      const existingActiveLedger = await tx.dealerLedgerEntry.findFirst({
        where: { companyId: sr.companyId, salesReturnId: sr.id, entryType: 'SALES_RETURN', isReversed: false },
      });
      const existingActiveJournal = await tx.journalEntry.findFirst({
        where: { companyId: sr.companyId, sourceType: 'SALES_RETURN', sourceId: sr.id, isReversed: false, isReversal: false, status: 'POSTED' },
      });

      if (sr.financialPostingStatus === 'POSTED' && existingActiveLedger && existingActiveJournal) {
        previouslyPostedDocuments.push({ type: 'SALES_RETURN', id: sr.id, number: sr.voucherNumber });
        continue;
      }
      if (existingActiveLedger || existingActiveJournal) {
        throw new Error(
          `Partial existing financial record conflict on return ${sr.voucherNumber}: ledger=${Boolean(existingActiveLedger)}, journal=${Boolean(existingActiveJournal)}.`,
        );
      }

      const netCents = scaled4To2(toScaled4(sr.netAmount || 0));
      if (netCents <= 0n) {
        throw new Error(`Invalid netAmount on Sales Return ${sr.voucherNumber}`);
      }
      const txnDate = new Date(sr.returnDate);

      await tx.dealerLedgerEntry.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: sr.organizationId,
          companyId: sr.companyId,
          dealerId: sr.dealerId,
          entryType: 'SALES_RETURN',
          referenceId: sr.id,
          voucherNumber: sr.voucherNumber,
          description: `Historical Sales Return ${sr.voucherNumber}`,
          debit: new PrismaNS.Decimal('0.00'),
          credit: new PrismaNS.Decimal(formatCents2(netCents)),
          runningBalance: new PrismaNS.Decimal('0.00'),
          entryDate: txnDate,
          salesReturnId: sr.id,
          sourceType: 'SALES_RETURN',
          sourceId: sr.id,
          sourceNumber: sr.voucherNumber,
          postingMode: 'HISTORICAL',
          migrationRef,
          isReversed: false,
        },
      });

      let srJvNumber = `SRJ-${sr.voucherNumber}`.slice(0, 50);
      const dupSrJv = await tx.journalEntry.findFirst({ where: { companyId: sr.companyId, entryNumber: srJvNumber } });
      if (dupSrJv) {
        srJvNumber = `HSR-${sr.voucherNumber}`.slice(0, 50);
      }

      await tx.journalEntry.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: sr.organizationId,
          companyId: sr.companyId,
          entryNumber: srJvNumber,
          entryDate: txnDate,
          sourceType: 'SALES_RETURN',
          sourceId: sr.id,
          referenceNumber: sr.voucherNumber,
          description: `Historical Sales Return ${sr.voucherNumber} - ${sr.dealer?.name || ''}`,
          totalDebit: new PrismaNS.Decimal(formatCents2(netCents)),
          totalCredit: new PrismaNS.Decimal(formatCents2(netCents)),
          isBalanced: true,
          status: 'POSTED',
          createdById: opts.actorId,
          postingMode: 'HISTORICAL',
          migrationRef,
          isReversal: false,
          isReversed: false,
          lines: {
            create: [
              {
                id: crypto.randomUUID(),
                accountId: salesRetAcct.id,
                debit: new PrismaNS.Decimal(formatCents2(netCents)),
                credit: new PrismaNS.Decimal('0.00'),
                description: `Sales Returns & Allowances - ${sr.voucherNumber}`,
                dealerId: sr.dealerId,
              },
              {
                id: crypto.randomUUID(),
                accountId: arAcct.id,
                debit: new PrismaNS.Decimal('0.00'),
                credit: new PrismaNS.Decimal(formatCents2(netCents)),
                description: `Receivable credit - ${sr.voucherNumber}`,
                dealerId: sr.dealerId,
              },
            ],
          },
        },
      });
      // For REVENUE normal-credit accounts, DEBIT reduces balance (-); for ASSET normal-debit accounts, CREDIT reduces balance (-)
      accumulateAcctDelta(salesRetAcct, -netCents);
      accumulateAcctDelta(arAcct, -netCents);
      journalCount += 1;

      const newOverall = sr.inventoryPostingStatus === 'POSTED' ? 'POSTED' : 'PARTIALLY_POSTED';
      await tx.salesReturn.update({
        where: { id: sr.id },
        data: {
          financialPostingStatus: 'POSTED',
          financialPostedAt: new Date(),
          financialPostedById: opts.actorId,
          postingMode: 'HISTORICAL',
          migrationRef,
          postingInconsistent: false,
          postingStatus: newOverall,
        },
      });

      await tx.documentPostingAudit.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: sr.organizationId,
          companyId: sr.companyId,
          documentType: 'SALES_RETURN',
          documentId: sr.id,
          documentNumber: sr.voucherNumber,
          action: 'HISTORICAL_POST',
          postingMode: 'HISTORICAL',
          previousPostingStatus: sr.postingStatus,
          newPostingStatus: newOverall,
          previousFinancialStatus: sr.financialPostingStatus,
          newFinancialStatus: 'POSTED',
          previousInventoryStatus: sr.inventoryPostingStatus,
          newInventoryStatus: sr.inventoryPostingStatus,
          actorId: opts.actorId,
          migrationRef,
          reason: 'Agriventure historical sales return financial posting (inventory untouched)',
        },
      });

      totalPostedCreditCents += netCents;
      postedDocuments.push({ type: 'SALES_RETURN', id: sr.id, number: sr.voucherNumber, amount: formatCents2(netCents) });
    }

    // Apply accumulated COA balance increments atomically
    for (const [accountId, deltaCents] of acctDeltas.entries()) {
      if (deltaCents !== 0n) {
        await tx.account.update({
          where: { id: accountId },
          data: { currentBalance: { increment: new PrismaNS.Decimal(formatCents2(deltaCents)) } },
        });
      }
    }

    // Deterministic Chronological Recalculation for all affected dealers
    const dealerReconciliation = await recalculateDealersInTx(tx, PrismaNS, opts.companyId, affectedDealerIds);

    // Verify Inventory untouched INSIDE same transaction
    const inventoryInsideTxAfter = await fetchInventorySnapshot(tx);
    const invChangedInsideTx =
      JSON.stringify(inventoryBefore) !== JSON.stringify(inventoryInsideTxAfter);
    if (invChangedInsideTx) {
      throw new Error('CRITICAL SAFETY ABORT: Inventory changed during historical financial posting!');
    }

    const payload = {
      migrationRef,
      documentCounts: {
        expected: opts.companyId === DEFAULT_COMPANY_ID && !opts.skipExpectedCheck ? AGRIVENTURE_EXPECTED : null,
        discovered: scope.aggregates,
      },
      postedDocumentsCount: postedDocuments.length,
      previouslyPostedDocumentsCount: previouslyPostedDocuments.length,
      failedDocumentsCount: failedDocuments.length,
      postedDocumentsSample: postedDocuments.slice(0, 25),
      previouslyPostedDocuments,
      failedDocuments,
      dealerCount: dealerReconciliation.length,
      previousDealerBalances: dealerPreCheck,
      updatedDealerBalances: dealerReconciliation.map((d) => ({
        dealerId: d.dealerId,
        code: d.dealerCode,
        name: d.dealerName,
        previousBalance: d.previousBalance,
        resultingBalance: d.resultingBalance,
      })),
      dealerWiseReconciliationReport: dealerReconciliation,
      totalDebits: formatCents2(totalPostedDebitCents),
      totalCredits: formatCents2(totalPostedCreditCents),
      netReceivableMovement: formatCents2(totalPostedDebitCents - totalPostedCreditCents),
      journalEntryCount: journalCount,
      duplicateDetectionResults: dupAudit,
      accountConfigurationResults: coa,
      inventoryBefore,
      inventoryAfter: inventoryInsideTxAfter,
      inventoryMovementCount: inventoryInsideTxAfter.activeStockLedgerEntryCount - inventoryBefore.activeStockLedgerEntryCount,
      validationErrors: [...scope.validationErrors, ...expectedCheck.mismatches],
    };

    if (isPreview) {
      throw new PreviewRollbackSignal(payload);
    }
    return payload;
  };

  let txResult;
  let committed = false;
  let previewPassed = false;

  try {
    txResult = await prisma.$transaction(executeTxBody, { maxWait: 20000, timeout: 120000 });
    committed = !isPreview;
  } catch (err) {
    if (err instanceof PreviewRollbackSignal) {
      txResult = err.payload;
      committed = false;
      previewPassed = true;
    } else {
      throw err;
    }
  }

  const dbInfo = sanitizeDbIdentity(process.env.DATABASE_URL);
  const finalReport = {
    executionMode: isPreview ? 'PREVIEW_ROLLBACK' : 'APPLY_COMMITTED',
    databaseName: dbInfo.databaseName,
    organizationId: opts.organizationId,
    companyId: opts.companyId,
    migrationReference: migrationRef,
    startedAt: startTs,
    completedAt: new Date().toISOString(),
    transactionCommitted: committed,
    previewPassed: isPreview ? previewPassed : true,
    ...txResult,
  };

  return finalReport;
}

async function runAuditMode(prisma, opts) {
  const startTs = new Date().toISOString();
  const dbInfo = sanitizeDbIdentity(process.env.DATABASE_URL);
  const org = await prisma.organization.findUnique({ where: { id: opts.organizationId } });
  const comp = await prisma.company.findUnique({ where: { id: opts.companyId } });
  const coa = await auditChartOfAccounts(prisma, opts.organizationId, opts.companyId, ['1100', '4000', '2100', '403000']);
  const dupAudit = await inspectDuplicates(prisma, opts.companyId);
  const inventorySnapshot = await fetchInventorySnapshot(prisma);
  const scope = await discoverHistoricalScope(prisma, opts.organizationId, opts.companyId, null);
  const expectedCheck = validateAgainstAgriventureExpectations(scope.aggregates, opts.companyId, opts.skipExpectedCheck);

  let manifestWrittenPath = null;
  if (opts.writeManifestPath) {
    const manifestBody = {
      generatedAt: new Date().toISOString(),
      organizationId: opts.organizationId,
      companyId: opts.companyId,
      aggregates: scope.aggregates,
      invoices: scope.invoices.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        invoiceDate: i.invoiceDate,
        dealerId: i.dealerId,
        netAmount: formatCents2(scaled4To2(toScaled4(i.netAmount))),
      })),
      returns: scope.returns.map((r) => ({
        id: r.id,
        voucherNumber: r.voucherNumber,
        returnDate: r.returnDate,
        dealerId: r.dealerId,
        netAmount: formatCents2(scaled4To2(toScaled4(r.netAmount))),
      })),
    };
    manifestBody.sha256 = computeManifestDigest(manifestBody);
    manifestWrittenPath = path.resolve(process.cwd(), opts.writeManifestPath);
    fs.writeFileSync(manifestWrittenPath, JSON.stringify(manifestBody, null, 2), 'utf8');
  }

  return {
    executionMode: 'AUDIT_READ_ONLY',
    databaseName: dbInfo.databaseName,
    organizationFound: Boolean(org),
    companyFound: Boolean(comp),
    companyName: comp?.name || null,
    organizationId: opts.organizationId,
    companyId: opts.companyId,
    migrationReference: opts.migrationRef || 'AUDIT-ONLY',
    startedAt: startTs,
    completedAt: new Date().toISOString(),
    documentCounts: scope.aggregates,
    expectedCheck,
    accountConfigurationResults: coa,
    duplicateDetectionResults: dupAudit,
    inventoryBefore: inventorySnapshot,
    inventoryAfter: inventorySnapshot,
    inventoryMovementCount: 0,
    validationErrors: [...scope.validationErrors, ...expectedCheck.mismatches],
    manifestWrittenPath,
    transactionCommitted: false,
    previewPassed: coa.configured && !dupAudit.hasDuplicates && scope.validationErrors.length === 0 && expectedCheck.matchesExpected,
  };
}

async function runVerifyMode(prisma, opts) {
  const startTs = new Date().toISOString();
  const dbInfo = sanitizeDbIdentity(process.env.DATABASE_URL);
  const errors = [];

  const [invPosted, retPosted, allActiveLedgers, activeJournals, dupAudit, invSnap] = await Promise.all([
    prisma.salesInvoice.findMany({
      where: {
        organizationId: opts.organizationId,
        companyId: opts.companyId,
        financialPostingStatus: 'POSTED',
        postingMode: 'HISTORICAL',
      },
      include: { items: true },
    }),
    prisma.salesReturn.findMany({
      where: {
        organizationId: opts.organizationId,
        companyId: opts.companyId,
        financialPostingStatus: 'POSTED',
        postingMode: 'HISTORICAL',
      },
      include: { items: true },
    }),
    prisma.dealerLedgerEntry.findMany({
      where: {
        organizationId: opts.organizationId,
        companyId: opts.companyId,
        postingMode: 'HISTORICAL',
        isReversed: false,
      },
    }),
    prisma.journalEntry.findMany({
      where: {
        organizationId: opts.organizationId,
        companyId: opts.companyId,
        postingMode: 'HISTORICAL',
        isReversed: false,
        status: 'POSTED',
      },
      include: { lines: true },
    }),
    inspectDuplicates(prisma, opts.companyId),
    fetchInventorySnapshot(prisma),
  ]);

  let salesCents = 0n;
  let invLines = 0;
  let invQty = 0n;
  for (const inv of invPosted) {
    salesCents += scaled4To2(toScaled4(inv.netAmount || 0));
    invLines += inv.items.length;
    for (const it of inv.items) invQty += toScaled4(it.quantity || 0);
  }

  let retCents = 0n;
  let retLines = 0;
  let retQty = 0n;
  for (const ret of retPosted) {
    retCents += scaled4To2(toScaled4(ret.netAmount || 0));
    retLines += ret.items.length;
    for (const it of ret.items) retQty += toScaled4(it.quantity || 0);
  }

  const netCents = salesCents - retCents;
  const aggregates = {
    salesInvoicesCount: invPosted.length,
    salesReturnsCount: retPosted.length,
    totalDocumentsCount: invPosted.length + retPosted.length,
    salesInvoiceLinesCount: invLines,
    salesReturnLinesCount: retLines,
    totalSalesQuantity: formatScaled4(invQty),
    totalReturnQuantity: formatScaled4(retQty),
    totalSalesAmount: formatCents2(salesCents),
    totalReturnAmount: formatCents2(retCents),
    netReceivableMovement: formatCents2(netCents),
  };

  const expectedCheck = validateAgainstAgriventureExpectations(aggregates, opts.companyId, opts.skipExpectedCheck);
  if (!expectedCheck.matchesExpected) errors.push(...expectedCheck.mismatches);
  if (dupAudit.hasDuplicates) errors.push('Duplicate active financial entries found.');

  // Check every historical journal entry is balanced
  let unbalancedCount = 0;
  for (const je of activeJournals) {
    let dr = 0n;
    let cr = 0n;
    for (const line of je.lines) {
      dr += scaled4To2(toScaled4(line.debit || 0));
      cr += scaled4To2(toScaled4(line.credit || 0));
    }
    if (dr !== cr || dr <= 0n) {
      unbalancedCount += 1;
      errors.push(`Unbalanced journal ${je.entryNumber}: Dr=${formatCents2(dr)}, Cr=${formatCents2(cr)}`);
    }
  }

  // Verify every affected dealer's stored currentBalance matches deterministic chronological sum
  const dealerIds = Array.from(new Set(allActiveLedgers.map((l) => l.dealerId)));
  const dealerChecks = [];
  for (const dId of dealerIds) {
    const dealer = await prisma.dealer.findUnique({ where: { id: dId }, select: { id: true, code: true, name: true, currentBalance: true } });
    const entries = await prisma.dealerLedgerEntry.findMany({
      where: { dealerId: dId, companyId: opts.companyId },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    let sumCents = 0n;
    let rowDrift = false;
    for (const e of entries) {
      sumCents += scaled4To2(toScaled4(e.debit || 0)) - scaled4To2(toScaled4(e.credit || 0));
      if (scaled4To2(toScaled4(e.runningBalance || 0)) !== sumCents) rowDrift = true;
    }
    const storedCents = scaled4To2(toScaled4(dealer.currentBalance || 0));
    const matches = storedCents === sumCents && !rowDrift;
    if (!matches) {
      errors.push(`Dealer balance mismatch for ${dealer.code} (${dealer.name}): stored=${formatCents2(storedCents)}, computed=${formatCents2(sumCents)}, rowDrift=${rowDrift}`);
    }
    dealerChecks.push({
      dealerId: dId,
      code: dealer.code,
      name: dealer.name,
      storedBalance: formatCents2(storedCents),
      computedBalance: formatCents2(sumCents),
      consistent: matches,
    });
  }

  return {
    executionMode: 'VERIFY_READ_ONLY',
    databaseName: dbInfo.databaseName,
    organizationId: opts.organizationId,
    companyId: opts.companyId,
    startedAt: startTs,
    completedAt: new Date().toISOString(),
    verifiedDocumentCounts: aggregates,
    expectedCheck,
    historicalLedgerEntriesCount: allActiveLedgers.length,
    historicalJournalEntriesCount: activeJournals.length,
    unbalancedJournalsCount: unbalancedCount,
    duplicateDetectionResults: dupAudit,
    dealerCount: dealerChecks.length,
    dealerBalanceChecks: dealerChecks,
    inventorySnapshot: invSnap,
    validationErrors: errors,
    verificationPassed: errors.length === 0,
  };
}

async function runInitCoaMode(prisma, opts) {
  const startTs = new Date().toISOString();
  const dbInfo = sanitizeDbIdentity(process.env.DATABASE_URL);
  const existing = await prisma.account.findMany({
    where: { organizationId: opts.organizationId },
    select: { id: true, accountCode: true, accountName: true, companyId: true },
  });
  const existingCodes = new Set(existing.map((e) => e.accountCode));
  const missing = APPROVED_COA_BLUEPRINT.filter((def) => !existingCodes.has(def.code));

  const created = [];
  if (opts.apply && missing.length > 0) {
    await prisma.$transaction(async (tx) => {
      for (const def of missing) {
        const recheck = await tx.account.findFirst({
          where: { organizationId: opts.organizationId, accountCode: def.code },
        });
        if (!recheck) {
          const row = await tx.account.create({
            data: {
              id: crypto.randomUUID(),
              organizationId: opts.organizationId,
              companyId: opts.companyId,
              accountCode: def.code,
              accountName: def.name,
              accountType: def.type,
              category: def.category,
              isSystem: def.isSystem,
              isActive: true,
              currentBalance: 0,
            },
          });
          created.push({ id: row.id, accountCode: row.accountCode, accountName: row.accountName });
        }
      }
    });
  }

  return {
    executionMode: opts.apply ? 'INIT_COA_APPLIED' : 'INIT_COA_DRY_RUN',
    databaseName: dbInfo.databaseName,
    organizationId: opts.organizationId,
    companyId: opts.companyId,
    startedAt: startTs,
    completedAt: new Date().toISOString(),
    existingCount: existing.length,
    missingBeforeCount: missing.length,
    plannedCreates: missing.map((m) => ({ accountCode: m.code, accountName: m.name, accountType: m.type })),
    createdAccounts: created,
    transactionCommitted: opts.apply && created.length > 0,
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.help) {
    console.log(`
Usage: node shehswar-agv-historical-financial-posting.cjs [options]
Options:
  --mode=audit|init-coa|preview|apply|verify   (default: audit)
  --apply                                      Required for init-coa writes or apply commits
  --manifest=<path>                            Required for --mode=apply; verified manifest JSON
  --write-manifest=<path>                      Used in --mode=audit to export verified manifest JSON
  --report=<path>                              Output JSON file (default: ${DEFAULT_REPORT_FILE})
  --organization-id=<uuid>                     Default: ${DEFAULT_ORG_ID}
  --company-id=<uuid>                          Default: ${DEFAULT_COMPANY_ID}
  --migration-ref=<string>                     Audit reference tag stored on posted rows
  --skip-expected-check                        Allow non-164 counts when used for custom/other companies
  --env-file=<path>                            Explicit .env file path
`);
    process.exit(0);
  }

  const loadedEnv = loadEnvIfNeeded(opts.envFile);
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is not set. Run from apps/api or pass --env-file=...');
  }

  const PrismaPkg = loadPrismaNamespace();
  const { PrismaClient, Prisma } = PrismaPkg;
  const prisma = new PrismaClient();

  try {
    let report;
    if (opts.mode === 'audit') {
      report = await runAuditMode(prisma, opts);
    } else if (opts.mode === 'init-coa') {
      report = await runInitCoaMode(prisma, opts);
    } else if (opts.mode === 'preview') {
      report = await runHistoricalExecution(prisma, Prisma, opts, true);
    } else if (opts.mode === 'apply') {
      if (!opts.apply) {
        throw new Error('Refusing --mode=apply without explicit --apply flag.');
      }
      report = await runHistoricalExecution(prisma, Prisma, opts, false);
    } else if (opts.mode === 'verify') {
      report = await runVerifyMode(prisma, opts);
    } else {
      throw new Error(`Unsupported mode: ${opts.mode}`);
    }

    report.envSource = loadedEnv ? path.basename(loadedEnv) : 'process.env';
    const reportOutPath = path.resolve(process.cwd(), opts.reportPath);
    fs.writeFileSync(reportOutPath, JSON.stringify(report, null, 2), 'utf8');

    console.log(`[Shehswar Historical Posting] Mode=${report.executionMode} | DB=${report.databaseName}`);
    console.log(`[Shehswar Historical Posting] Report written to: ${reportOutPath}`);
    if (report.validationErrors && report.validationErrors.length > 0) {
      console.error('[Validation / Blockers]:', report.validationErrors);
      if (opts.mode === 'verify' || opts.mode === 'apply') {
        process.exitCode = 1;
      }
    }
    if (opts.mode === 'verify' && report.verificationPassed === false) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[FATAL ERROR]', err && err.message ? err.message : err);
  process.exit(1);
});
