/**
 * SHEHSWAR ONE360 - Backend Multi-Keyword & Typo-Tolerant Dealer Search Utility
 *
 * Mirrors frontend DealerSearchSelect logic so Web API and Mobile API return
 * identical multi-keyword, order-independent, typo-tolerant dealer search results
 * across territory code, territory name, dealer code, dealer name, shop name,
 * address, zone name, region name, and sales officer name.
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

function normalize(val?: string | null): string {
  if (!val) return '';
  return String(val)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreToken(token: string, rawField: string, weight: number): number {
  const field = normalize(rawField);
  if (!field) return 0;
  if (field === token) return 120 * weight;
  if (field.startsWith(token)) return 105 * weight;
  if (field.includes(token)) return 90 * weight;

  const maxDist = token.length >= 6 ? 2 : token.length >= 4 ? 1 : 0;
  if (maxDist === 0) return 0;

  let best = 0;
  const words = field.split(/[\s-]+/).filter(Boolean);
  for (const w of words) {
    if (w.startsWith(token)) {
      best = Math.max(best, 95 * weight);
      continue;
    }
    const dFull = levenshteinDistance(token, w, maxDist);
    if (dFull <= maxDist) {
      best = Math.max(best, (72 - dFull * 14) * weight);
      continue;
    }
    if (w.length > token.length && token.length >= 4) {
      const dPref = levenshteinDistance(token, w.slice(0, token.length), 1);
      if (dPref <= 1) {
        best = Math.max(best, (66 - dPref * 12) * weight);
        continue;
      }
      const dPrefPlus = levenshteinDistance(token, w.slice(0, Math.min(w.length, token.length + 1)), maxDist);
      if (dPrefPlus <= maxDist) {
        best = Math.max(best, (60 - dPrefPlus * 12) * weight);
      }
    }
  }
  return best;
}

export function scoreDealerRecord(dealer: any, query: string): number {
  const clean = normalize(query);
  if (!clean) return 1;
  const tokens = clean.split(' ').filter(Boolean);
  if (tokens.length === 0) return 1;

  const officerNames: string[] = [];
  if (dealer.salesOfficerName) officerNames.push(dealer.salesOfficerName);
  if (dealer.assignedOfficer) {
    officerNames.push(`${dealer.assignedOfficer.firstName || ''} ${dealer.assignedOfficer.lastName || ''}`.trim());
  }
  if (dealer.territory?.salesOfficer) {
    officerNames.push(
      `${dealer.territory.salesOfficer.firstName || ''} ${dealer.territory.salesOfficer.lastName || ''}`.trim(),
    );
  }
  if (Array.isArray(dealer.officerAssignments)) {
    for (const oa of dealer.officerAssignments) {
      if (oa?.user) {
        officerNames.push(`${oa.user.firstName || ''} ${oa.user.lastName || ''}`.trim());
      }
    }
  }

  const fields: Array<[string, number]> = [
    [dealer.territoryCode || dealer.territory?.code || '', 1.35],
    [dealer.name || '', 1.3],
    [dealer.businessName || '', 1.25],
    [dealer.code || '', 1.2],
    [dealer.territoryName || dealer.territory?.name || '', 1.15],
    [dealer.zoneName || dealer.territory?.zone?.name || '', 1.0],
    [dealer.regionName || dealer.territory?.zone?.region?.name || '', 0.95],
    [officerNames.filter(Boolean).join(' '), 0.95],
    [dealer.city || '', 0.9],
    [dealer.address || '', 0.85],
    [dealer.phone || '', 0.7],
  ];

  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const [val, weight] of fields) {
      if (!val) continue;
      const s = scoreToken(token, val, weight);
      if (s > best) best = s;
    }
    if (best <= 0) return 0;
    total += best;
  }
  return total;
}

export function filterDealersByFuzzyQuery<T>(dealers: T[], query?: string): T[] {
  const q = (query || '').trim();
  if (!q) return dealers;
  return dealers
    .map((d) => ({ d, score: scoreDealerRecord(d, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.d);
}
