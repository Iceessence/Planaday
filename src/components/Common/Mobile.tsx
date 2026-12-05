// Prompt 2.1 (PHONE-02): the shared mobile design system. Every dedicated Phone screen is built from these pieces so
// that sheets, confirmations, tabs, rows and persistent actions behave the same in every module and every mode.
// They use the existing theme tokens, the native <dialog> (Back, focus and Escape handled by ModalDialog) and 48 px
// touch targets.

import React, { useId, useRef } from 'react';
import { ModalDialog } from './ModalDialog';
import '../../styles/mobile.css';

export interface SheetAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  description?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  /** Pressed state for actions that switch something on or off. */
  pressed?: boolean;
  onSelect: () => void;
}

/**
 * A readable bottom sheet of actions: full labels and icons, one per row, never clipped by the width of the control
 * that opened it. Selecting an action closes the sheet first, so a follow-up dialog opens on top cleanly.
 */
export const ActionSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  actions: ReadonlyArray<SheetAction | 'separator'>;
}> = ({ open, onClose, title, subtitle, actions }) => {
  const firstRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const firstEnabled = actions.find((action): action is SheetAction => action !== 'separator' && !action.disabled);
  const move = (event: React.KeyboardEvent) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const target = event.key === 'ArrowDown' ? items[(index + 1) % items.length]
      : event.key === 'ArrowUp' ? items[(index - 1 + items.length) % items.length]
        : event.key === 'Home' ? items[0] : event.key === 'End' ? items[items.length - 1] : undefined;
    if (!target) return;
    event.preventDefault();
    target.focus();
  };
  return (
  <ModalDialog open={open} onClose={onClose} title={title} sheet initialFocusRef={firstRef}>
    {subtitle && <div className="dp-sheet-subtitle">{subtitle}</div>}
    <div ref={listRef} className="dp-action-sheet" role="menu" aria-label={title} onKeyDown={move}>
      {actions.map((action, index) => action === 'separator'
        ? <hr key={`separator-${index}`} className="dp-action-sheet-separator" />
        : <button
            ref={action === firstEnabled ? firstRef : undefined}
            key={action.id}
            type="button"
            role={action.pressed === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={action.pressed}
            className={`dp-action-sheet-item${action.tone === 'danger' ? ' danger' : ''}`}
            disabled={action.disabled}
            onClick={() => {
              onClose();
              action.onSelect();
            }}
          >
            {action.icon && <span className="dp-action-sheet-icon" aria-hidden="true">{action.icon}</span>}
            <span className="dp-action-sheet-text">
              <span>{action.label}</span>
              {action.description && <small>{action.description}</small>}
            </span>
          </button>)}
    </div>
  </ModalDialog>
  );
};

/** Confirmation for a destructive or far-reaching operation, stating exactly what will happen. */
export const ConfirmSheet: React.FC<{
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, confirmLabel, cancelLabel = 'Cancel', tone = 'danger', busy, onConfirm, onCancel }) => {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return (
    <ModalDialog open={open} onClose={onCancel} title={title} sheet dismissible={!busy} initialFocusRef={cancelRef}
      footer={<>
        <button ref={cancelRef} type="button" className="dp-btn" disabled={busy} onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className={`dp-btn ${tone === 'danger' ? 'dp-btn-danger' : 'dp-btn-primary'}`} disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </>}>
      <div className="dp-confirm-message">{message}</div>
    </ModalDialog>
  );
};

/** Direct tabs that scroll sideways instead of clipping; arrow keys move between them. */
export function SegmentedTabs<T extends string>({ tabs, value, onChange, label, className }: {
  tabs: ReadonlyArray<{ id: T; label: string; icon?: React.ReactNode; badge?: React.ReactNode }>;
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
}): React.ReactElement {
  const listRef = useRef<HTMLDivElement | null>(null);
  const move = (event: React.KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length];
    onChange(next.id);
    listRef.current?.querySelector<HTMLButtonElement>(`[data-tab="${next.id}"]`)?.focus();
  };
  return (
    <div ref={listRef} className={`dp-segmented-tabs${className ? ` ${className}` : ''}`} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button key={tab.id} type="button" role="tab" data-tab={tab.id} aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1} className={`dp-segmented-tab${value === tab.id ? ' active' : ''}`}
          onClick={() => onChange(tab.id)} onKeyDown={(event) => move(event, index)}>
          {tab.icon}<span>{tab.label}</span>{tab.badge !== undefined && <span className="dp-segmented-badge">{tab.badge}</span>}
        </button>
      ))}
    </div>
  );
}

/** A compact list row: leading artwork or icon, a title that wraps to two lines, a subtitle and trailing controls. */
export const ListRow: React.FC<{
  leading?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  trailing?: React.ReactNode;
  active?: boolean;
  onOpen?: () => void;
  openLabel?: string;
  className?: string;
  children?: React.ReactNode;
}> = ({ leading, title, subtitle, trailing, active, onOpen, openLabel, className, children }) => (
  <div className={`dp-list-row${active ? ' active' : ''}${className ? ` ${className}` : ''}`} aria-current={active || undefined}>
    {onOpen
      ? <button type="button" className="dp-list-row-main" onClick={onOpen} aria-label={openLabel}>
          {leading && <span className="dp-list-row-leading">{leading}</span>}
          <span className="dp-list-row-text"><span className="dp-list-row-title">{title}</span>{subtitle && <span className="dp-list-row-subtitle">{subtitle}</span>}</span>
        </button>
      : <div className="dp-list-row-main">
          {leading && <span className="dp-list-row-leading">{leading}</span>}
          <span className="dp-list-row-text"><span className="dp-list-row-title">{title}</span>{subtitle && <span className="dp-list-row-subtitle">{subtitle}</span>}</span>
        </div>}
    {trailing && <div className="dp-list-row-trailing">{trailing}</div>}
    {children}
  </div>
);

/** An on/off switch with a visible label, separate from any surrounding card's tap target. */
export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Hide the visible text but keep it for assistive technology. */
  hideLabel?: boolean;
  disabled?: boolean;
}> = ({ checked, onChange, label, hideLabel, disabled }) => (
  <button type="button" role="switch" aria-checked={checked} aria-label={hideLabel ? label : undefined} disabled={disabled}
    className={`dp-switch${checked ? ' on' : ''}`}
    onClick={(event) => {
      event.stopPropagation();
      onChange(!checked);
    }}>
    <span className="dp-switch-track" aria-hidden="true"><span className="dp-switch-thumb" /></span>
    {!hideLabel && <span className="dp-switch-label">{label}</span>}
  </button>
);

/** Loading, empty and error states announced to assistive technology. */
export const StateMessage: React.FC<{
  kind: 'loading' | 'empty' | 'error';
  title: string;
  detail?: React.ReactNode;
  action?: React.ReactNode;
}> = ({ kind, title, detail, action }) => (
  <div className={`dp-state-message ${kind}`} role={kind === 'error' ? 'alert' : 'status'} aria-busy={kind === 'loading' || undefined}>
    <strong>{title}</strong>
    {detail && <span className="dp-muted">{detail}</span>}
    {action}
  </div>
);

/** A Save/Cancel bar that stays on screen at the end of a full-page editor (dialogs have their own footer). */
export const EditorActionBar: React.FC<{ children: React.ReactNode; status?: React.ReactNode }> = ({ children, status }) => {
  const id = useId();
  return (
    <div className="dp-editor-action-bar" role="group" aria-describedby={status ? id : undefined}>
      {status && <span id={id} className="dp-editor-action-status">{status}</span>}
      <div className="dp-editor-action-buttons">{children}</div>
    </div>
  );
};
