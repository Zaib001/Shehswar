/**
 * SHEHSWAR ONE360 - Reusable Multi-Keyword & Typo-Tolerant Dealer Search Engine
 *
 * Shared across Sale Order (SO) and Provisional Receipt (PR) dealer selectors.
 * Supports:
 * - Multi-keyword searches in any order across all dealer attributes
 *   (e.g. "SHP", "Hafiz", "SHP Hafiz", "Hafiz SHP", "Sheikhupura Hafiz", "SHP Hafiz Trage")
 * - Typo-tolerant fuzzy matching (Levenshtein distance on words and prefixes)
 * - Clean compact display without unnecessary internal entity codes while keeping codes searchable
 */
import { stripEntityCode } from './display-cleanup';

export interface SearchableDealer {
  id: string;
  code?: string | null;
  name?: string | null;
  businessName?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  currentBalance?: number | string | null;
  creditLimit?: number | string | null;
  territoryCode?: string | null;
  territoryName?: string | null;
  zoneName?: string | null;
  regionName?: string | null;
  provinceName?: string | null;
  salesOfficerName?: string | null;
  territory?: {
    id?: string;
    code?: string | null;
    name?: string | null;
    salesOfficer?: { firstName?: string | null; lastName?: string | null; name?: string | null } | string | null;
    zone?: {
      id?: string;
      code?: string | null;
      name?: string | null;
      region?: {
        id?: string;
        code?: string | null;
        name?: string | null;
      } | null;
    } | null;
  } | null;
  assignedOfficer?: { firstName?: string | null; lastName?: string | null; name?: string | null } | null;
  officerAssignments?: Array<{
    user?: { firstName?: string | null; lastName?: string | null; name?: string | null } | null;
  }>;
}

export interface DealerSearchFields {
  territoryCode: string;
  territoryName: string;
  dealerCode: string;
  dealerName: string;
  shopName: string;
  address: string;
  city: string;
  zoneName: string;
  regionName: string;
  salesOfficerName: string;
}

function formatPersonName(person: any): string {
  if (!person) return '';
  if (typeof person === 'string') return person.trim();
  if (person.name) return String(person.name).trim();
  return `${person.firstName || ''} ${person.lastName || ''}`.trim();
}

export function extractDealerSearchFields(d: SearchableDealer): DealerSearchFields {
  const territoryCode = String(d.territoryCode || d.territory?.code || '').trim();
  const territoryName = stripEntityCode(d.territoryName || d.territory?.name || '');
  const dealerCode = String(d.code || '').trim();
  const dealerName = stripEntityCode(d.name || '');
  const shopName = stripEntityCode(d.businessName || '');
  const address = String(d.address || '').trim();
  const city = String(d.city || '').trim();
  const zoneName = stripEntityCode(d.zoneName || d.territory?.zone?.name || '');
  const regionName = stripEntityCode(d.regionName || d.territory?.zone?.region?.name || '');

  const assignedNames: string[] = [];
  if (d.salesOfficerName) assignedNames.push(stripEntityCode(d.salesOfficerName));
  const primaryOfficer = formatPersonName(d.assignedOfficer);
  if (primaryOfficer) assignedNames.push(primaryOfficer);
  const terrOfficer = formatPersonName(d.territory?.salesOfficer);
  if (terrOfficer) assignedNames.push(terrOfficer);
  if (Array.isArray(d.officerAssignments)) {
    for (const oa of d.officerAssignments) {
      const n = formatPersonName(oa?.user);
      if (n) assignedNames.push(n);
    }
  }
  const uniqueOfficers = Array.from(new Set(assignedNames.filter(Boolean)));
  const salesOfficerName = uniqueOfficers.join(', ');

  return {
    territoryCode,
    territoryName,
    dealerCode,
    dealerName,
    shopName,
    address,
    city,
    zoneName,
    regionName,
    salesOfficerName,
  };
}

/**
 * Bounded Levenshtein distance for fast typo-tolerant matching
 */
export function levenshteinDistance(a: string, b: string, maxDist = 2): number {
  if (a === b) return 0;
  const alen = a.length;
  const blen = b.length;
  if (Math.abs(alen - blen) > maxDist) return maxDist + 1;
  if (alen === 0) return blen;
  if (blen === 0) return alen;

  let prev = new Array<number>(blen + 1);
  let curr = new Array<number>(blen + 1);
  for (let j = 0; j <= blen; j++) prev[j] = j;

  for (let i = 1; i <= alen; i++) {
    curr[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= blen; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[blen] ?? maxDist + 1;
}

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scores how well a single query keyword matches a field string.
 * Returns 0 if no match, higher score = stronger match.
 */
export function scoreTokenAgainstField(token: string, rawField: string, fieldWeight = 1): number {
  if (!token || !rawField) return 0;
  const field = normalizeText(rawField);
  if (!field) return 0;

  // 1. Exact field match (e.g. "shp" === "shp")
  if (field === token) return 120 * fieldWeight;

  // 2. Starts with token
  if (field.startsWith(token)) return 105 * fieldWeight;

  // 3. Direct substring match
  if (field.includes(token)) return 90 * fieldWeight;

  // 4. Word-level & prefix-level typo-tolerant matching
  const words = field.split(/[\s-]+/).filter(Boolean);
  const maxAllowedDist = token.length >= 6 ? 2 : token.length >= 4 ? 1 : 0;
  if (maxAllowedDist === 0) return 0;

  let bestWordScore = 0;
  for (const word of words) {
    if (word.startsWith(token)) {
      bestWordScore = Math.max(bestWordScore, 95 * fieldWeight);
      continue;
    }

    // Full-word fuzzy match (e.g. "hafz" -> "hafiz", "shekhupura" -> "sheikhupura")
    const fullDist = levenshteinDistance(token, word, maxAllowedDist);
    if (fullDist <= maxAllowedDist) {
      bestWordScore = Math.max(bestWordScore, (72 - fullDist * 14) * fieldWeight);
      continue;
    }

    // Prefix-window fuzzy match (e.g. "trage" -> "traders", "fertilisr" -> "fertilizer")
    if (word.length > token.length && token.length >= 4) {
      const prefixSlice = word.slice(0, token.length);
      const prefDist = levenshteinDistance(token, prefixSlice, 1);
      if (prefDist <= 1) {
        bestWordScore = Math.max(bestWordScore, (66 - prefDist * 12) * fieldWeight);
        continue;
      }
      const prefPlusOne = word.slice(0, Math.min(word.length, token.length + 1));
      const prefPlusDist = levenshteinDistance(token, prefPlusOne, maxAllowedDist);
      if (prefPlusDist <= maxAllowedDist) {
        bestWordScore = Math.max(bestWordScore, (60 - prefPlusDist * 12) * fieldWeight);
      }
    }
  }

  return bestWordScore;
}

/**
 * Multi-keyword, order-independent, typo-tolerant match across ALL 9 dealer attributes.
 * Every keyword in `query` must match at least one attribute on the dealer.
 */
export function scoreDealerQuery(dealer: SearchableDealer, query: string): number {
  const cleanQuery = normalizeText(query);
  if (!cleanQuery) return 1;

  const tokens = cleanQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return 1;

  const f = extractDealerSearchFields(dealer);
  const weightedFields: Array<[string, number]> = [
    [f.territoryCode, 1.35],
    [f.dealerName, 1.3],
    [f.shopName, 1.25],
    [f.dealerCode, 1.2],
    [f.territoryName, 1.15],
    [f.zoneName, 1.0],
    [f.regionName, 0.95],
    [f.salesOfficerName, 0.95],
    [f.city, 0.9],
    [f.address, 0.85],
  ];

  let totalScore = 0;
  for (const token of tokens) {
    let bestTokenScore = 0;
    for (const [val, weight] of weightedFields) {
      if (!val) continue;
      const s = scoreTokenAgainstField(token, val, weight);
      if (s > bestTokenScore) bestTokenScore = s;
    }
    if (bestTokenScore <= 0) {
      return 0; // All keywords must match at least one attribute
    }
    totalScore += bestTokenScore;
  }

  return totalScore;
}

/**
 * Filters and ranks dealers by relevance score for multi-keyword / fuzzy queries.
 */
export function filterAndRankDealers<T extends SearchableDealer>(dealers: T[], query: string): T[] {
  const clean = (query || '').trim();
  if (!clean) return dealers;

  const scored: Array<{ dealer: T; score: number }> = [];
  for (const d of dealers) {
    const score = scoreDealerQuery(d, clean);
    if (score > 0) {
      scored.push({ dealer: d, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || (a.dealer.name || '').localeCompare(b.dealer.name || ''));
  return scored.map((s) => s.dealer);
}

/**
 * Compact professional display label & metadata without internal entity codes:
 *   Label:   "Hafiz Traders — Hafiz Agro Traders"
 *   Subtext: "Sheikhupura · Central Punjab · Assigned Sales Officer" (+ address when needed)
 */
export function formatDealerDisplayOption(
  dealer: SearchableDealer,
  options?: { showAddress?: boolean; showBalanceBadge?: boolean },
) {
  const f = extractDealerSearchFields(dealer);
  const primaryName = f.dealerName || f.shopName || 'Dealer';
  const hasDistinctShop =
    Boolean(f.shopName) && f.shopName.toLowerCase() !== primaryName.toLowerCase();

  const label = hasDistinctShop ? `${primaryName} — ${f.shopName}` : primaryName;

  const metaParts: string[] = [];
  if (f.territoryName) metaParts.push(f.territoryName);
  if (f.regionName && f.regionName.toLowerCase() !== f.territoryName.toLowerCase()) {
    metaParts.push(f.regionName);
  } else if (f.zoneName && f.zoneName.toLowerCase() !== f.territoryName.toLowerCase()) {
    metaParts.push(f.zoneName);
  }
  if (f.salesOfficerName) metaParts.push(f.salesOfficerName);
  if (options?.showAddress && (f.address || f.city)) {
    const addrText = [f.address, f.city].filter(Boolean).join(', ');
    if (addrText) metaParts.push(addrText);
  }

  const subtext = metaParts.join(' · ') || undefined;
  const searchTerms = [
    f.territoryCode,
    f.territoryName,
    f.dealerCode,
    f.dealerName,
    f.shopName,
    f.address,
    f.city,
    f.zoneName,
    f.regionName,
    f.salesOfficerName,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    value: dealer.id,
    label,
    subtext,
    badge:
      options?.showBalanceBadge && dealer.currentBalance !== undefined && dealer.currentBalance !== null
        ? `PKR ${Number(dealer.currentBalance || 0).toLocaleString()}`
        : undefined,
    searchTerms,
  };
}
