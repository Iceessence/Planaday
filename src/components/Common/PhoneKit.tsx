// Prompt 2.4 (UX-24-G1–G4, UX-24-F2–F4): the pieces dedicated Phone screens are built from.
//
// Phone Mode in 5.1.4 fitted each module's desktop screen into a narrow column. The dedicated Phone screens instead
// lead with the module's own work (today's tasks, the chores that are due) and keep everything else one tap away:
//
//   PhoneToolbar       one line under the application bar: a short status, the module's own search and a menu of its
//                      secondary tools (export, views, settings). The application bar already names the module.
//   PhoneSearchField   the module's search, opened from the toolbar and closed with Escape or the close button
//   PhoneSection       a labelled group in a list (Overdue, Today, a room)
//   PhoneItemRow       one item: a large leading button for the most frequent action (complete, done), the title and
//                      one line of facts; the row opens the item's focused detail sheet
//   PhoneDetailSheet   the item's full controls in a sheet: every control the item had before, nothing lost
//   SurfaceActionProxy keeps a registered action reachable for quick actions and menus when its button is not shown
//
// useModuleSurface reads the user's choices for this module and presentation (preset, shown and hidden parts,
// placement, order and spacing) from the module stage, so each Phone screen honours Module customization.

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, MoreHorizontal, Search, X } from 'lucide-react';
import { useModulePresentationContext } from '../../core/layout/modulePresentation';
import type { LayoutModuleId } from '../../core/layout/layoutModules';
import type { ModuleCustomization, PlacementId } from '../../core/layout/layoutPrefs';
import { effectivePreset, elementPlacement, elementsIn, isElementVisible, surfaceElement, type SurfaceElement } from '../../core/registry/moduleSurfaces';
import { addDaysIso, diffDaysIso, formatDateLocalized } from '../../core/temporal';
import { ActionSheet, type SheetAction } from './Mobile';
import { ModalDialog } from './ModalDialog';
import '../../styles/phoneKit.css';

export interface ModuleSurface {
  module: LayoutModuleId;
  customization: ModuleCustomization;
  /** Whether a registered part shows (unregistered IDs always show). */
  visible: (id: string) => boolean;
  /** Where a registered part is placed. */
  placement: (id: string) => PlacementId | undefined;
  /** Whether a registered part shows in this placement. */
  shownIn: (id: string, placement: PlacementId) => boolean;
  /** The visible parts in one placement, in the user's order. */
  partsIn: (placement: PlacementId) => SurfaceElement[];
  density: 'comfortable' | 'compact';
}

/** The user's choices for this module's screen in the presentation in effect. */
export function useModuleSurface(module: LayoutModuleId): ModuleSurface {
  const context = useModulePresentationContext();
  const customization = context?.module === module ? context.customization : undefined;
  const policy = context?.newComponentPolicy ?? 'discover';
  return useMemo(() => {
    const choices = customization ?? {};
    const visible = (id: string) => {
      const element = surfaceElement(id);
      return element ? isElementVisible(element, choices, policy) : true;
    };
    const placement = (id: string) => {
      const element = surfaceElement(id);
      return element ? elementPlacement(element, choices, policy) : undefined;
    };
    return {
      module,
      customization: choices,
      visible,
      placement,
      shownIn: (id, where) => visible(id) && placement(id) === where,
      partsIn: where => elementsIn(module, where, choices, policy),
      density: choices.density ?? (effectivePreset(choices) === 'compact' ? 'compact' : 'comfortable'),
    };
  }, [customization, module, policy]);
}

/** A registered part placed in the overflow menu, as a menu entry. */
export type SurfaceHandler = Omit<SheetAction, 'id' | 'label'> & { label?: string };

export function menuEntriesFor(surface: ModuleSurface, handlers: Record<string, SurfaceHandler | undefined>): SheetAction[] {
  return surface.partsIn('overflowMenu').flatMap(element => {
    const handler = handlers[element.id];
    return handler ? [{ ...handler, id: element.id, label: handler.label ?? element.label }] : [];
  });
}

/**
 * Prompt 2.4.1A1 (OWNER-FIX-01): a Phone toolbar with section tabs keeps only the tabs pinned while the list scrolls.
 * The rows above the tabs (summary, actions, date navigation) scroll away with the page, because the toolbar sticks
 * at a negative offset equal to their height (`--dp-pk-collapse`, read by src/styles/layers.css). Scrolling back up
 * brings them back. A toolbar without tabs stays pinned whole: it is one row.
 */
export function phoneToolbarCollapse(header: HTMLElement): number {
  const pinned = header.querySelector<HTMLElement>(':scope > [data-pk-pinned], :scope > .dp-pk-segments');
  if (!pinned) return 0;
  const paddingTop = Number.parseFloat(window.getComputedStyle(header).paddingTop) || 0;
  return Math.max(0, Math.round(pinned.offsetTop - paddingTop));
}

/**
 * Prompt 2.4.1A1 (OWNER-FIX-01): a pinned header collapses to its pinned row (`data-pk-pinned` or the section tabs) by
 * sticking at a negative offset, so only that row stays on screen. It publishes `--dp-pk-collapse` on the header and,
 * when `publishTo` is given, the height that stays pinned as `--dp-pinned-height` on that element, so nested sticky
 * content can pin below it instead of under it.
 */
export function usePinnedCollapse(ref: React.RefObject<HTMLElement | null>, publishTo?: React.RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header) return;
    // The stylesheet defaults the collapse to 0, so a toolbar without section tabs writes nothing.
    let lastCollapse = Number.parseFloat(header.style.getPropertyValue('--dp-pk-collapse')) || 0;
    let lastPinned = -1;
    const update = () => {
      const collapse = phoneToolbarCollapse(header);
      if (collapse !== lastCollapse) {
        lastCollapse = collapse;
        header.style.setProperty('--dp-pk-collapse', `${collapse}px`);
      }
      const target = publishTo?.current;
      const pinned = Math.max(0, Math.round(header.offsetHeight - collapse));
      if (target && pinned !== lastPinned) {
        lastPinned = pinned;
        target.style.setProperty('--dp-pinned-height', `${pinned}px`);
      }
    };
    // A ResizeObserver reports a rendered element once after it is first laid out, before that frame is painted, so the
    // first measurement waits for it. (Measuring here forced a layout of the whole page in the middle of the first
    // commit: about 2.2 ms of the 5.1.8 Phone start-up.) The offsets only matter once the page scrolls.
    if (typeof ResizeObserver === 'undefined') {
      update();
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, [ref, publishTo]);
}

export const PhoneToolbar: React.FC<{
  /** The module's name, for the accessible heading (the application bar shows it visibly). */
  title: string;
  /** One short line: counts, the selected date or what is shown. */
  status?: React.ReactNode;
  /** Buttons that stay in the toolbar (search, a view switch). */
  actions?: React.ReactNode;
  menu?: ReadonlyArray<SheetAction | 'separator'>;
  menuTitle?: string;
  children?: React.ReactNode;
}> = ({ title, status, actions, menu, menuTitle, children }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  usePinnedCollapse(headerRef);
  const items = (menu ?? []).filter((item, index, list) => item !== 'separator' || (index > 0 && index < list.length - 1 && list[index - 1] !== 'separator'));
  return (
    <header className="dp-pk-toolbar" ref={headerRef}>
      <h2 className="visually-hidden">{title}</h2>
      <div className="dp-pk-toolbar-row">
        <div className="dp-pk-status" aria-live="polite">{status}</div>
        <div className="dp-pk-toolbar-actions">
          {actions}
          {items.length > 0 && (
            <button type="button" className="dp-pk-icon" aria-haspopup="menu" aria-label={`More ${title.toLowerCase()} options`} onClick={() => setMenuOpen(true)}>
              <MoreHorizontal size={22} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {children}
      <ActionSheet open={menuOpen} onClose={() => setMenuOpen(false)} title={menuTitle ?? title} actions={items} />
    </header>
  );
};

/** A toolbar icon button with a visible tooltip label for pointer users and a name for assistive technology. */
export const PhoneToolbarButton: React.FC<{
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  pressed?: boolean;
  action?: string;
}> = ({ label, icon, onClick, pressed, action }) => (
  <button type="button" className={`dp-pk-icon${pressed ? ' active' : ''}`} aria-label={label} title={label}
    aria-pressed={pressed} onClick={onClick} data-action={action}>
    {icon}
  </button>
);

export const PhoneSearchButton: React.FC<{ label: string; open: boolean; onToggle: () => void }> = ({ label, open, onToggle }) => (
  <PhoneToolbarButton label={open ? `Close ${label.toLowerCase()}` : label} pressed={open} onClick={onToggle}
    icon={open ? <X size={20} aria-hidden="true" /> : <Search size={20} aria-hidden="true" />} />
);

export const PhoneSearchField: React.FC<{
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onClose: () => void;
}> = ({ label, value, placeholder, onChange, onClose }) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="dp-pk-search" role="search">
      <Search size={18} aria-hidden="true" />
      <input ref={ref} type="search" className="dp-pk-search-input" aria-label={label} placeholder={placeholder} value={value}
        enterKeyHint="search" onChange={event => onChange(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }} />
      {value && <button type="button" className="dp-pk-icon small" aria-label="Clear search" onClick={() => { onChange(''); ref.current?.focus(); }}><X size={16} aria-hidden="true" /></button>}
    </div>
  );
};

export const PhoneSection: React.FC<{
  title: string;
  count?: number;
  tone?: 'default' | 'danger' | 'muted';
  action?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, count, tone = 'default', action, children }) => {
  const id = useId();
  return (
    <section className={`dp-pk-section ${tone}`} aria-labelledby={id}>
      <div className="dp-pk-section-head">
        <h3 id={id}>{title}{count !== undefined && <span className="dp-pk-count">{count}</span>}</h3>
        {action}
      </div>
      <ul className="dp-pk-list" role="list">{children}</ul>
    </section>
  );
};

export interface PhoneRowCheck {
  done: boolean;
  label: string;
  onToggle: () => void;
  /** 'chore' shows a filled Done button rather than a round check. */
  variant?: 'check' | 'done';
  disabled?: boolean;
}

export const PhoneItemRow: React.FC<{
  title: React.ReactNode;
  /** Facts shown on one line under the title. Falsy entries are skipped. */
  facts?: ReadonlyArray<React.ReactNode>;
  check?: PhoneRowCheck;
  leading?: React.ReactNode;
  tone?: 'default' | 'danger' | 'warn';
  onOpen?: () => void;
  openLabel?: string;
  trailing?: React.ReactNode;
  important?: boolean;
  done?: boolean;
  testId?: string;
}> = ({ title, facts = [], check, leading, tone = 'default', onOpen, openLabel, trailing, important, done, testId }) => {
  const shown = facts.filter(Boolean);
  const body = (
    <>
      <span className={`dp-pk-row-title${done ? ' done' : ''}`}>{important && <span className="dp-pk-star" aria-label="Important">★ </span>}{title}</span>
      {shown.length > 0 && <span className="dp-pk-row-facts">{shown.map((fact, index) => <span key={index} className="dp-pk-fact">{fact}</span>)}</span>}
    </>
  );
  return (
    <li className={`dp-pk-row ${tone}`} data-testid={testId}>
      {check && (
        check.variant === 'done'
          ? <button type="button" className={`dp-pk-done${check.done ? ' on' : ''}`} aria-label={check.label} aria-pressed={check.done} disabled={check.disabled} onClick={check.onToggle}>
              <Check size={18} aria-hidden="true" /><span>Done</span>
            </button>
          : <button type="button" className={`dp-pk-check${check.done ? ' on' : ''}`} role="checkbox" aria-checked={check.done} aria-label={check.label} disabled={check.disabled} onClick={check.onToggle}>
              <Check size={18} aria-hidden="true" />
            </button>
      )}
      {leading}
      {onOpen
        ? <button type="button" className="dp-pk-row-main" onClick={onOpen} aria-label={openLabel}>{body}<ChevronRight size={18} aria-hidden="true" className="dp-pk-chevron" /></button>
        : <div className="dp-pk-row-main">{body}</div>}
      {trailing && <div className="dp-pk-row-trailing">{trailing}</div>}
    </li>
  );
};

/** An item's focused detail: all of its controls in a sheet that Back, Escape and a downward swipe close. */
export const PhoneDetailSheet: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ open, title, onClose, footer, children }) => (
  <ModalDialog open={open} sheet title={title} onClose={onClose} footer={footer}>
    <div className="dp-pk-detail">{children}</div>
  </ModalDialog>
);

/**
 * A registered action whose button is not shown (hidden by the user, or in a closed menu) stays reachable for
 * quick actions, the Game Menu and the command palette: the module stage presses this proxy instead.
 */
export const SurfaceActionProxy: React.FC<{ action: string; label: string; onRun: () => void }> = ({ action, label, onRun }) => (
  <button type="button" hidden data-action={action} aria-label={label} onClick={onRun} />
);

/** An empty list or segment, with the next step. */
export const PhoneEmpty: React.FC<{ title: string; detail?: React.ReactNode; action?: React.ReactNode }> = ({ title, detail, action }) => (
  <div className="dp-pk-empty" role="status">
    <strong>{title}</strong>
    {detail && <span>{detail}</span>}
    {action}
  </div>
);

const dayLabelCache = new Map<string, string>();

/**
 * A date as people say it on a phone: Today, Tomorrow, Yesterday, a weekday this week, otherwise a short date.
 * Long Phone lists label the same few dates many times, so labels are kept per day and date.
 */
export function phoneDayLabel(dateIso: string, todayIso: string): string {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateIso)) return dateIso;
  const key = `${todayIso}|${dateIso}`;
  const cached = dayLabelCache.get(key);
  if (cached !== undefined) return cached;
  const label = computePhoneDayLabel(dateIso, todayIso);
  if (dayLabelCache.size >= 512) dayLabelCache.clear();
  dayLabelCache.set(key, label);
  return label;
}

function computePhoneDayLabel(dateIso: string, todayIso: string): string {
  const days = diffDaysIso(todayIso, dateIso);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return formatDateLocalized(dateIso, undefined, { weekday: 'long' });
  const sameYear = dateIso.slice(0, 4) === todayIso.slice(0, 4);
  return formatDateLocalized(dateIso, undefined, sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

/** The day after a date, for "Tomorrow" defaults. */
export const nextDayIso = (dateIso: string) => addDaysIso(dateIso, 1);

/** phoneDayLabel inside a sentence: "due today", "due tomorrow", but "due Friday" and "due Fri, Dec 4". */
export function phoneDayPhrase(dateIso: string, todayIso: string): string {
  const label = phoneDayLabel(dateIso, todayIso);
  return /^(Today|Tomorrow|Yesterday)$/.test(label) ? label.toLowerCase() : label;
}
