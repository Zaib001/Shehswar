'use client';

/**
 * SHEHSWAR ONE360 - Reusable Multi-Keyword & Typo-Tolerant Dealer Selector
 *
 * Used identically in both:
 *  - Sale Order (SO) — Dealer selector
 *  - Provisional Receipt (PR) — Dealer selector (scoped to selected Sales Officer's dealers)
 *
 * Features:
 *  - Multi-keyword order-independent search across territory code, territory name,
 *    dealer code, dealer name, shop name, address, zone, region, and sales officer
 *  - Typo-tolerant fuzzy matching ("SHP Hafiz Trage" -> "Hafiz Traders")
 *  - Compact display without internal entity codes (address shown automatically for duplicate names)
 *  - Full keyboard-first navigation (Tab, Shift+Tab, Arrow Up/Down, Enter, Escape)
 */
import React, { useMemo, useCallback } from 'react';
import { SearchableCombobox, ComboboxOption } from '../ui/SearchableCombobox';
import {
  SearchableDealer,
  filterAndRankDealers,
  formatDealerDisplayOption,
  extractDealerSearchFields,
} from '../../lib/dealer-search';

export interface DealerSearchSelectProps {
  id?: string;
  label?: string;
  required?: boolean;
  dealers: SearchableDealer[];
  value: string;
  onChange: (dealerId: string, dealer?: SearchableDealer) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: string;
  nextFocusId?: string;
  nextFocusIds?: Array<string | null | undefined>;
  onSelectNext?: () => void;
  showBalanceBadge?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
}

export const DealerSearchSelect: React.FC<DealerSearchSelectProps> = ({
  id,
  label,
  required = false,
  dealers,
  value,
  onChange,
  placeholder = 'Search by territory code, dealer name, shop, zone, or officer...',
  disabled = false,
  error,
  nextFocusId,
  nextFocusIds,
  onSelectNext,
  showBalanceBadge = false,
  compact = false,
  autoFocus = false,
}) => {
  // Detect duplicate dealer names so address is shown automatically when needed to distinguish
  const { dealerById, duplicateNames, options } = useMemo(() => {
    const map = new Map<string, SearchableDealer>();
    const nameCounts = new Map<string, number>();

    for (const d of dealers || []) {
      map.set(String(d.id), d);
      const f = extractDealerSearchFields(d);
      const key = (f.dealerName || f.shopName || '').toLowerCase().trim();
      if (key) {
        nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
      }
    }

    const dupSet = new Set<string>();
    for (const [k, count] of nameCounts.entries()) {
      if (count > 1) dupSet.add(k);
    }

    const opts: ComboboxOption[] = (dealers || []).map((d) => {
      const f = extractDealerSearchFields(d);
      const nameKey = (f.dealerName || f.shopName || '').toLowerCase().trim();
      const showAddress = dupSet.has(nameKey);
      return formatDealerDisplayOption(d, { showAddress, showBalanceBadge });
    });

    return { dealerById: map, duplicateNames: dupSet, options: opts };
  }, [dealers, showBalanceBadge]);

  const customFilter = useCallback(
    (_opts: ComboboxOption[], query: string): ComboboxOption[] => {
      const ranked = filterAndRankDealers(dealers || [], query);
      return ranked.map((d) => {
        const f = extractDealerSearchFields(d);
        const nameKey = (f.dealerName || f.shopName || '').toLowerCase().trim();
        const showAddress = duplicateNames.has(nameKey) || Boolean(f.address && query.trim().length >= 3);
        return formatDealerDisplayOption(d, { showAddress, showBalanceBadge });
      });
    },
    [dealers, duplicateNames, showBalanceBadge],
  );

  const handleSelectChange = useCallback(
    (val: string) => {
      const found = val ? dealerById.get(String(val)) : undefined;
      onChange(val, found);
    },
    [dealerById, onChange],
  );

  return (
    <SearchableCombobox
      id={id}
      label={label}
      required={required}
      value={value}
      onChange={handleSelectChange}
      options={options}
      customFilter={customFilter}
      placeholder={placeholder}
      disabled={disabled}
      error={error}
      nextFocusId={nextFocusId}
      nextFocusIds={nextFocusIds}
      onSelectNext={onSelectNext}
      compact={compact}
      autoFocus={autoFocus}
    />
  );
};
