'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { IconChevronDown, IconCheck, IconClose, IconSearch } from '../icons';
import { stripEntityCode } from '../../lib/display-cleanup';
import { focusFirstValidId, focusRelativeToElement } from '../../lib/keyboard-nav';

const SELECT_ENTITY_CODE_BADGE_RE = /^(?!(?:PR|SI|SO|SR|INV|JV|PO|GRN|GP|DRCPT|VPAY|IC|REV|BATCH)[-_])[A-Z]{1,6}[-_]\d{2,10}(?:[-_][A-Z0-9]{1,6})?$/i;

function isInternalSelectCodeBadge(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (SELECT_ENTITY_CODE_BADGE_RE.test(t)) return true;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t);
}

export interface SelectOption {
  label: string | any;
  value: string;
  subtext?: string | any;
  badge?: string | any;
  disabled?: boolean;
  searchTerms?: string;
}

function safeFormatValue(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    return val.name || val.label || val.title || val.code || '';
  }
  return String(val);
}

function safeFormatSubtext(sub: any): string {
  return safeFormatValue(sub);
}

export interface SelectProps {
  id?: string;
  tabIndex?: number;
  autoFocus?: boolean;
  label?: string;
  options: SelectOption[];
  value?: string | string[];
  onChange?: (valOrEvent: any) => void;
  placeholder?: string;
  isMulti?: boolean;
  isSearchable?: boolean;
  isClearable?: boolean;
  disabled?: boolean;
  error?: string;
  helperText?: string;
  required?: boolean;
  name?: string;
  openOnHover?: boolean;
  nextFocusId?: string;
  nextFieldId?: string;
  nextFocusIds?: Array<string | null | undefined>;
  onSelectNext?: () => void;
}

export const Select: React.FC<SelectProps> = ({
  id,
  tabIndex,
  autoFocus = false,
  label,
  options,
  value,
  onChange,
  placeholder = 'Select an option...',
  isMulti = false,
  isSearchable = true,
  isClearable = false,
  disabled = false,
  error,
  helperText,
  required,
  name,
  openOnHover = true,
  nextFocusId,
  nextFieldId,
  nextFocusIds,
  onSelectNext,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isTriggerHovered, setIsTriggerHovered] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [menuCoords, setMenuCoords] = useState<{
    top: number;
    left: number;
    width: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isKeyboardNavRef = useRef(false);

  const hoverOpenTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hoverCloseTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isMouseOverMenuRef = useRef(false);

  const effectiveNextId = nextFocusId || nextFieldId;

  const advanceFocus = useCallback(
    (direction: 'next' | 'prev' = 'next') => {
      requestAnimationFrame(() => {
        if (direction === 'prev') {
          focusRelativeToElement(triggerRef.current, 'prev');
          return;
        }
        const candidates = [
          ...(nextFocusIds || []),
          effectiveNextId,
        ].filter(Boolean) as string[];
        if (candidates.length > 0 && focusFirstValidId(candidates)) {
          if (onSelectNext) onSelectNext();
          return;
        }
        if (onSelectNext) {
          onSelectNext();
          return;
        }
        focusRelativeToElement(triggerRef.current, 'next');
      });
    },
    [effectiveNextId, nextFocusIds, onSelectNext],
  );

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setMounted(true);
  }, []);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuEstimatedHeight = 290;
    
    // If not enough space below and enough space above, flip to open upwards
    const openUpwards = spaceBelow < menuEstimatedHeight && rect.top > menuEstimatedHeight;

    setMenuCoords({
      top: openUpwards ? rect.top - 6 : rect.bottom + 6,
      left: rect.left,
      width: Math.max(rect.width, 220),
      placement: openUpwards ? 'top' : 'bottom',
    });
  }, []);

  const handleToggle = () => {
    if (disabled) return;
    if (!isOpen) {
      updatePosition();
      setIsOpen(true);
    } else {
      setIsOpen(false);
      setSearch('');
    }
  };

  // Update floating position on open, scroll, or resize
  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleScrollOrResize = () => {
      updatePosition();
    };

    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen, updatePosition]);

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current && !triggerRef.current.contains(target) &&
        menuRef.current && !menuRef.current.contains(target)
      ) {
        setIsOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  // Auto-focus search input when opened (without losing focus scope)
  useEffect(() => {
    if (!isOpen || !isSearchable) return undefined;
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen, isSearchable]);

  // Support autoFocus on the trigger
  useEffect(() => {
    if (autoFocus && triggerRef.current) {
      triggerRef.current.focus();
    }
  }, [autoFocus]);

  // Reset highlighted index on search or open
  useEffect(() => {
    setHighlightedIndex(0);
  }, [search, isOpen]);

  const selectedValues = Array.isArray(value) ? value : value !== undefined && value !== null && value !== '' ? [String(value)] : [];

  const filteredOptions = (options || []).filter((opt) => {
    if (!opt) return false;
    const tokens = (search || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;
    const haystack = [
      String(opt.label ?? ''),
      String(opt.value ?? ''),
      safeFormatSubtext(opt.subtext),
      String((opt as any).searchTerms ?? ''),
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((t) => haystack.includes(t));
  });

  const emitChange = (val: string | string[]) => {
    if (!onChange) return;
    const eventLike = {
      target: { value: val, name },
      currentTarget: { value: val, name },
      value: val,
      toString: () => (typeof val === 'string' ? val : val.join(', ')),
    };
    onChange(eventLike);
  };

  const handleSelect = (val: string) => {
    if (isMulti) {
      const next = selectedValues.includes(val)
        ? selectedValues.filter((v) => v !== val)
        : [...selectedValues, val];
      emitChange(next);
    } else {
      emitChange(val);
      setIsOpen(false);
      setSearch('');
      advanceFocus();
    }
  };

  const handleTriggerMouseEnter = () => {
    setIsTriggerHovered(true);
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (openOnHover && !disabled && !isOpen) {
      hoverOpenTimerRef.current = setTimeout(() => {
        updatePosition();
        setIsOpen(true);
      }, 70);
    }
  };

  const handleTriggerMouseLeave = () => {
    setIsTriggerHovered(false);
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (openOnHover && isOpen && !isMouseOverMenuRef.current) {
      if (!search.trim()) {
        hoverCloseTimerRef.current = setTimeout(() => {
          if (!isMouseOverMenuRef.current && document.activeElement !== searchInputRef.current) {
            setIsOpen(false);
          }
        }, 220);
      }
    }
  };

  const handleMenuMouseEnter = () => {
    isMouseOverMenuRef.current = true;
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const handleMenuMouseLeave = () => {
    isMouseOverMenuRef.current = false;
    if (openOnHover && isOpen && !search.trim() && document.activeElement !== searchInputRef.current) {
      hoverCloseTimerRef.current = setTimeout(() => {
        if (!isMouseOverMenuRef.current && !isTriggerHovered) {
          setIsOpen(false);
        }
      }, 200);
    }
  };

  const handleClearSingle = (e: React.MouseEvent) => {
    e.stopPropagation();
    emitChange(isMulti ? [] : '');
  };

  const handleRemoveBadge = (e: React.MouseEvent, val: string) => {
    e.stopPropagation();
    emitChange(selectedValues.filter((v) => v !== val));
  };

  const selectedOptionObj = !isMulti && selectedValues.length > 0
    ? options.find((o) => String(o.value) === String(selectedValues[0]))
    : null;

  return (
    <div
      ref={containerRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '5px',
        position: 'relative',
        width: '100%',
      }}
    >
      {label && (
        <label
          style={{
            fontSize: '12.5px',
            fontWeight: 700,
            color: error ? '#EF4444' : '#334155',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          {label}
          {required && <span style={{ color: '#EF4444', fontWeight: 800 }}>*</span>}
        </label>
      )}

      {/* Select Trigger Box */}
      <div
        ref={triggerRef}
        id={id}
        role="button"
        tabIndex={tabIndex ?? (disabled ? -1 : 0)}
        onClick={handleToggle}
        onMouseEnter={handleTriggerMouseEnter}
        onMouseLeave={handleTriggerMouseLeave}
        onFocus={() => {
          if (!disabled && !isOpen) {
            updatePosition();
            setIsOpen(true);
          }
        }}
        onKeyDown={(e) => {
          if (!disabled) {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
              e.preventDefault();
              isKeyboardNavRef.current = true;
              handleToggle();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              isKeyboardNavRef.current = true;
              if (!isOpen) {
                updatePosition();
                setIsOpen(true);
              }
            } else if (e.key === 'Escape') {
              setIsOpen(false);
            } else if (e.key === 'Tab') {
              e.preventDefault();
              setIsOpen(false);
              setSearch('');
              advanceFocus(e.shiftKey ? 'prev' : 'next');
            } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
              if (!isOpen) {
                updatePosition();
                setIsOpen(true);
              }
              setSearch(e.key);
              setTimeout(() => {
                if (searchInputRef.current) {
                  searchInputRef.current.focus();
                }
              }, 30);
            }
          }
        }}
        style={{
          minHeight: '42px',
          padding: '4px 12px',
          backgroundColor: disabled ? '#F1F5F9' : isOpen ? '#FFFFFF' : '#F8FAFC',
          border: `1.5px solid ${
            error
              ? '#EF4444'
              : isOpen
                ? '#2563EB'
                : isTriggerHovered
                  ? '#CBD5E1'
                  : '#E2E8F0'
          }`,
          borderRadius: '10px',
          boxShadow: isOpen
            ? '0 0 0 3px rgba(37, 99, 235, 0.14)'
            : '0 1px 2px rgba(0, 0, 0, 0.02)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.65 : 1,
          gap: '8px',
          transition: 'all 180ms cubic-bezier(0.4, 0, 0.2, 1)',
          userSelect: 'none',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', flex: 1, alignItems: 'center', minWidth: 0 }}>
          {selectedValues.length === 0 ? (
            <span style={{ color: '#94A3B8', fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {safeFormatValue(placeholder)}
            </span>
          ) : isMulti ? (
            selectedValues.map((v) => {
              const opt = options.find((o) => String(o.value) === String(v));
              return (
                <span
                  key={v}
                  style={{
                    backgroundColor: '#EFF6FF',
                    color: '#2563EB',
                    borderRadius: '6px',
                    padding: '2px 8px',
                    fontSize: '12px',
                    fontWeight: 600,
                    border: '1px solid #BFDBFE',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    maxWidth: '100%',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {stripEntityCode(safeFormatValue(opt?.label || v))}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => handleRemoveBadge(e, v)}
                    style={{
                      border: 'none',
                      background: 'none',
                      cursor: 'pointer',
                      color: 'inherit',
                      padding: 0,
                      display: 'flex',
                      alignItems: 'center',
                    }}
                    title="Remove item"
                  >
                    <IconClose size={12} />
                  </button>
                </span>
              );
            })
          ) : (
            <span
              style={{
                fontSize: '13px',
                color: '#0F172A',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={stripEntityCode(safeFormatValue(selectedOptionObj?.label || selectedValues[0]))}
            >
              {stripEntityCode(safeFormatValue(selectedOptionObj?.label || selectedValues[0]))}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Optional Clear Button */}
          {isClearable && selectedValues.length > 0 && !disabled && (
            <button
              type="button"
              onClick={handleClearSingle}
              style={{
                border: 'none',
                background: 'none',
                color: '#94A3B8',
                cursor: 'pointer',
                padding: '2px',
                display: 'flex',
                alignItems: 'center',
                borderRadius: '4px',
                transition: 'color 120ms ease',
              }}
              title="Clear selection"
            >
              <IconClose size={14} />
            </button>
          )}

          <span
            style={{
              color: isOpen ? '#2563EB' : '#64748B',
              display: 'flex',
              alignItems: 'center',
              transform: isOpen ? 'rotate(180deg)' : 'none',
              transition: 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <IconChevronDown size={16} />
          </span>
        </div>
      </div>

      {/* PORTAL-RENDERED DROPDOWN MENU */}
      {/* Mounted directly to document.body: completely immune to any parent overflow, hover, or stacking context */}
      {mounted && isOpen && menuCoords && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="animate-modal-pop"
          onMouseEnter={handleMenuMouseEnter}
          onMouseLeave={handleMenuMouseLeave}
          style={{
            position: 'fixed',
            top: menuCoords.placement === 'top' ? undefined : `${menuCoords.top}px`,
            bottom: menuCoords.placement === 'top' ? `${window.innerHeight - menuCoords.top}px` : undefined,
            left: `${menuCoords.left}px`,
            width: `${menuCoords.width}px`,
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #E2E8F0',
            borderRadius: '12px',
            boxShadow: '0 16px 38px -4px rgba(15, 23, 42, 0.22), 0 6px 14px -2px rgba(15, 23, 42, 0.1)',
            zIndex: 9999999, // Unmatched top-level stacking: Nothing in the document can ever be on top of this!
            overflow: 'hidden',
            maxHeight: '290px',
            display: 'flex',
            flexDirection: 'column',
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {/* Modern Search Bar */}
          {isSearchable && (
            <div
              style={{
                padding: '8px 10px',
                borderBottom: '1px solid #F1F5F9',
                backgroundColor: '#F8FAFC',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '6px 10px',
                  backgroundColor: '#FFFFFF',
                  border: '1.5px solid #CBD5E1',
                  borderRadius: '8px',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                }}
              >
                <span style={{ color: '#64748B', display: 'flex', alignItems: 'center' }}>
                  <IconSearch size={14} />
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      isKeyboardNavRef.current = true;
                      setHighlightedIndex((prev) => (filteredOptions.length > 0 ? (prev + 1) % filteredOptions.length : 0));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      isKeyboardNavRef.current = true;
                      setHighlightedIndex((prev) => (filteredOptions.length > 0 ? (prev - 1 + filteredOptions.length) % filteredOptions.length : 0));
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      if (filteredOptions[highlightedIndex] && !filteredOptions[highlightedIndex].disabled) {
                        handleSelect(String(filteredOptions[highlightedIndex].value));
                      } else if (effectiveNextId) {
                        setIsOpen(false);
                        advanceFocus();
                      }
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setIsOpen(false);
                      setSearch('');
                      triggerRef.current?.focus();
                    } else if (e.key === 'Tab') {
                      e.preventDefault();
                      if (e.shiftKey) {
                        setIsOpen(false);
                        setSearch('');
                        advanceFocus('prev');
                        return;
                      }
                      const hasTypedSearch = search.trim().length > 0;
                      if (hasTypedSearch && filteredOptions[highlightedIndex] && !filteredOptions[highlightedIndex].disabled) {
                        handleSelect(String(filteredOptions[highlightedIndex].value));
                      } else {
                        setIsOpen(false);
                        setSearch('');
                        advanceFocus('next');
                      }
                    }
                  }}
                  placeholder="Search options..."
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    flex: 1,
                    fontSize: '12.5px',
                    border: 'none',
                    outline: 'none',
                    backgroundColor: 'transparent',
                    color: '#0F172A',
                    fontFamily: 'inherit',
                  }}
                />
                {search && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSearch('');
                      searchInputRef.current?.focus();
                    }}
                    style={{
                      border: 'none',
                      background: 'none',
                      color: '#94A3B8',
                      cursor: 'pointer',
                      padding: 0,
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Options Scrollable List */}
          <div
            onMouseMove={() => { isKeyboardNavRef.current = false; }}
            style={{
              overflowY: 'auto',
              flex: 1,
              padding: '6px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            {filteredOptions.length === 0 ? (
              <div
                style={{
                  padding: '24px 16px',
                  textAlign: 'center',
                  fontSize: '12.5px',
                  color: '#64748B',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <IconSearch size={18} style={{ opacity: 0.4 }} />
                <span>No matching options found</span>
              </div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = selectedValues.includes(String(opt.value));
                const isHighlighted = idx === highlightedIndex;
                return (
                  <div
                    key={String(opt.value)}
                    ref={(el) => {
                      if (isHighlighted && el) {
                        el.scrollIntoView({ block: 'nearest' });
                      }
                    }}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => !opt.disabled && handleSelect(String(opt.value))}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      cursor: opt.disabled ? 'not-allowed' : 'pointer',
                      opacity: opt.disabled ? 0.45 : 1,
                      backgroundColor: isSelected
                        ? (isHighlighted ? '#DBEAFE' : '#EFF6FF')
                        : (isHighlighted ? '#F1F5F9' : 'transparent'),
                      outline: isHighlighted ? '1.5px solid #3B82F6' : 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '13px',
                      color: isSelected ? '#2563EB' : '#1E293B',
                      fontWeight: isSelected ? 700 : 500,
                      transition: 'all 120ms ease',
                      position: 'relative',
                      userSelect: 'none',
                    }}
                    onMouseEnter={(e) => {
                      if (!isKeyboardNavRef.current) {
                        setHighlightedIndex(idx);
                      }
                      if (!isSelected && !opt.disabled) {
                        e.currentTarget.style.backgroundColor = '#F8FAFC';
                        e.currentTarget.style.transform = 'translateX(2px)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isSelected && !opt.disabled) {
                        e.currentTarget.style.backgroundColor = 'transparent';
                        e.currentTarget.style.transform = 'none';
                      }
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {stripEntityCode(safeFormatValue(opt.label))}
                      </div>
                      {Boolean(opt.subtext) && Boolean(safeFormatSubtext(opt.subtext)) && (
                        <div style={{ fontSize: '11px', color: '#64748B', marginTop: '1px', fontWeight: 400 }}>
                          {stripEntityCode(safeFormatSubtext(opt.subtext))}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                      {opt.badge && !isInternalSelectCodeBadge(safeFormatValue(opt.badge)) && (
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            backgroundColor: '#F1F5F9',
                            color: '#475569',
                          }}
                        >
                          {safeFormatValue(opt.badge)}
                        </span>
                      )}

                      {isSelected && (
                        <div
                          style={{
                            width: '20px',
                            height: '20px',
                            borderRadius: '50%',
                            backgroundColor: '#2563EB',
                            color: '#FFFFFF',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <IconCheck size={13} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>,
        document.body
      )}

      {(error || helperText) && (
        <span
          style={{
            fontSize: '11px',
            color: error ? '#EF4444' : '#64748B',
            lineHeight: 1.3,
          }}
        >
          {error || helperText}
        </span>
      )}
    </div>
  );
};
