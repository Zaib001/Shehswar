/**
 * SHEHSWAR ONE360 - Global Frontend Display Cleanup Helpers
 *
 * Strips unnecessary internal entity codes (product, raw material, packing material,
 * finished goods, dealer, vendor, employee, warehouse, region, zone, territory,
 * expense head codes, and internal UUIDs) from user-facing UI labels, tables,
 * dropdowns, modals, ledgers, and PDF reports WITHOUT modifying database values.
 *
 * Preserves:
 * - Product names & pack sizes (e.g. "Vilson 1000ML", "Clodinafop 15% WP 150gm")
 * - Functional business references (Invoice numbers, PR numbers, Voucher numbers,
 *   Batch numbers, and Commercial Scheme short codes)
 */

const BUSINESS_REF_PREFIXES = '(?:PR|SI|SO|SR|INV|JV|PO|GRN|GP|DRCPT|VPAY|IC|REV|BATCH|DP|CR|BR|CP|BP)';

const BRACKET_CODE_RE = new RegExp(
  `\\[(?!${BUSINESS_REF_PREFIXES}[-_])[A-Z]{1,6}[-_]\\d{2,10}(?:[-_][A-Z0-9]{1,6})?\\]\\s*`,
  'gi',
);

const ENTITY_CODE_PREFIX_RE = new RegExp(
  `(?:^|(?<=\\s))(?!${BUSINESS_REF_PREFIXES}[-_])(?:[A-Z]{1,6}[-_]\\d{2,10}(?:[-_][A-Z0-9]{1,6})?|\\d{2,3}-\\d{2,3}-\\d{2,5})\\s*(?:[—–:|]|-\\s+)\\s*`,
  'gi',
);

const PAREN_CODE_RE = new RegExp(
  `\\s*\\((?!${BUSINESS_REF_PREFIXES}[-_])[A-Z]{1,6}[-_]\\d{2,10}(?:[-_][A-Z0-9]{1,6})?\\)`,
  'gi',
);

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * Cleans internal entity codes from any display label while preserving meaningful names
 * and functional business references.
 */
export function stripEntityCode(raw?: string | null, fallback = ''): string {
  if (raw === null || raw === undefined) return fallback;
  let text = String(raw).trim();
  if (!text) return fallback;

  // Strip "[CODE] "
  text = text.replace(BRACKET_CODE_RE, '');

  // Strip leading or inline "FG-000036 — ", "CH-001 - ", "VEN-000001 : ", "10-57-019 — "
  if (ENTITY_CODE_PREFIX_RE.test(text)) {
    const stripped = text.replace(ENTITY_CODE_PREFIX_RE, '').replace(/\s{2,}/g, ' ').trim();
    if (stripped.length > 0) {
      text = stripped;
    }
  }

  // Strip "(FG-000036)", "(CH-001)", "(EXP-0004)"
  text = text.replace(PAREN_CODE_RE, '').replace(/\s{2,}/g, ' ').trim();

  // Strip accidental raw UUIDs
  if (UUID_RE.test(text)) {
    const withoutUuid = text
      .replace(/\s*\(\s*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*\)/gi, '')
      .replace(UUID_RE, '')
      .replace(/\s*[—–|-]\s*$/, '')
      .trim();
    if (withoutUuid.length > 0) {
      text = withoutUuid;
    }
  }

  return text || fallback;
}

/**
 * Allows users to search by hidden internal codes (including CH, FS, FA, FG-000036, etc.)
 * as well as display names without showing those codes in the UI.
 */
export function matchesSearchWithCode(
  query: string,
  ...fields: Array<string | number | null | undefined>
): boolean {
  const q = (query || '').trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => f !== null && f !== undefined && String(f).toLowerCase().includes(q));
}

/**
 * Formats collection percentage safely (0% when net sales <= 0; never capped at 100%).
 */
export function formatCollectionPercent(collection: number, netSales: number): string {
  if (!Number.isFinite(collection) || !Number.isFinite(netSales) || netSales <= 0) {
    return '0.0%';
  }
  return `${((collection / netSales) * 100).toFixed(1)}%`;
}

/**
 * Formats historical import / intercompany structured remarks into concise, human-readable text
 * for invoices, sales returns, ledgers, drilldown views, and PDFs without mutating stored DB records.
 */
export function formatDisplayRemarks(raw?: string | null, fallback = ''): string {
  if (!raw) return fallback;
  const text = String(raw).trim();
  if (!text) return fallback;

  const isLegacyTagged = /^\[LEGACY-[^\]]+\]/i.test(text);
  const looksLikeRawJson = text.startsWith('{') && text.endsWith('}');

  if (isLegacyTagged || looksLikeRawJson) {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        const parts: string[] = [];
        const isCreditNote = /^\[LEGACY-CNT/i.test(text) || fallback.toLowerCase().includes('return');
        const region = parsed?.invoice?.sourceRegion || parsed?.sourceRegion || parsed?.region;
        const source = parsed?.source || parsed?.invoice?.sourceFile;
        const label = isCreditNote ? 'Historical Sales Return' : 'Historical Import';
        parts.push(region ? `${label} (${region})` : label);
        if (source) parts.push(`Source: ${source}`);
        return stripEntityCode(parts.join(' • '), fallback);
      } catch {
        const prefixFree = text.replace(/^\[LEGACY-[^\]]+\]\s*/i, '').trim();
        return prefixFree.startsWith('{')
          ? (fallback || 'Historical Import Record')
          : stripEntityCode(prefixFree, fallback);
      }
    }
    return fallback || 'Historical Import Record';
  }

  if (text.includes('[INTERCOMPANY_TRANSFER]')) {
    const pipeIdx = text.lastIndexOf('|');
    if (pipeIdx !== -1) {
      const trailing = text.slice(pipeIdx + 1).trim();
      if (trailing && !trailing.startsWith('{')) {
        return `Intercompany Transfer — ${stripEntityCode(trailing)}`;
      }
    }
    return 'Intercompany Transfer';
  }

  return stripEntityCode(text, fallback);
}
