/**
 * SHEHSWAR ONE360 - Reusable Keyboard Focus Navigation Utilities
 *
 * Solves portal focus traps (e.g. Select / SearchableCombobox menus rendered in document.body)
 * by always resolving next/previous focusable elements relative to the logical trigger element
 * inside the active modal/form container, skipping hidden, disabled, or read-only fields.
 */

const FOCUSABLE_SELECTOR = [
  'input:not([type="hidden"]):not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'button:not([disabled]):not([data-skip-tab="true"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function isElementFocusable(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  if ((el as HTMLInputElement).disabled) return false;
  if ((el as HTMLInputElement).readOnly) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.getAttribute('tabindex') === '-1') return false;
  if (el.dataset.skipTab === 'true') return false;
  // Visible check (handles display:none, hidden ancestors, zero-size hidden elements)
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  return true;
}

export function focusElement(el: HTMLElement | null, selectText = true): boolean {
  if (!isElementFocusable(el)) return false;
  el.focus({ preventScroll: false });
  if (
    selectText &&
    el instanceof HTMLInputElement &&
    !['date', 'checkbox', 'radio', 'button', 'submit'].includes(el.type)
  ) {
    try {
      el.select();
    } catch {
      // ignore non-selectable input types
    }
  }
  return true;
}

export function focusElementById(id?: string | null, selectText = true): boolean {
  if (!id || typeof document === 'undefined') return false;
  const el = document.getElementById(id) as HTMLElement | null;
  return focusElement(el, selectText);
}

/**
 * Focuses the first visible, enabled, non-readonly element matching the ordered candidate IDs.
 * Automatically skips hidden/disabled/read-only fields in dynamic forms (e.g. PR payment methods or SO rows).
 */
export function focusFirstValidId(ids: Array<string | null | undefined>, selectText = true): boolean {
  for (const id of ids) {
    if (id && focusElementById(id, selectText)) {
      return true;
    }
  }
  return false;
}

/**
 * Moves focus to the next or previous visible focusable element inside the closest modal/form container,
 * anchored to `originEl` (e.g. a Select trigger) rather than any floating portal in document.body.
 */
export function focusRelativeToElement(
  originEl: HTMLElement | null,
  direction: 'next' | 'prev' = 'next',
  selectText = true,
): boolean {
  if (!originEl || typeof document === 'undefined') return false;

  const container =
    (originEl.closest('[role="dialog"], form, [data-focus-scope="true"]') as HTMLElement | null) ||
    document.body;

  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el === originEl || isElementFocusable(el),
  );

  const currentIdx = candidates.indexOf(originEl);
  if (currentIdx === -1) return false;

  const step = direction === 'next' ? 1 : -1;
  for (let i = currentIdx + step; i >= 0 && i < candidates.length; i += step) {
    if (focusElement(candidates[i] ?? null, selectText)) {
      return true;
    }
  }
  return false;
}
