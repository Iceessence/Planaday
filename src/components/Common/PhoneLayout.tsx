// Prompt 2.2 (PHONE-02): the shared Phone Mode module layout pieces. They extend the 2.1 mobile design system
// (Mobile.tsx: sheets, confirmations, tabs, rows) with the parts every module needs to present its existing screens
// for one hand, without a second copy of any business logic:
//
//   ModuleStage      wraps the active view and names its Phone layout pattern (list, dashboard, editor, tool, ...),
//                    so src/styles/phone.css lays the module out mobile-first in Phone Mode only
//   PhoneFab         the module's own primary action, above the measured navigation and mini player
//   PhoneFormSheet   on a phone, a create or edit form becomes a bottom sheet with Cancel and Save always in reach and
//                    unsaved-change protection on Back, swipe, Escape and Cancel; elsewhere it renders the form inline
//   PhoneDisclosure  progressive disclosure: on a phone a secondary block (filters, analytics, display settings)
//                    collapses under one labelled row; elsewhere it renders as it always did
//   ProtectedDialog  an edit dialog in every presentation (a sheet on a phone) that asks before discarding a draft
//   DialogActions    sticky Cancel and Save for a form in a dialog, submitting the caller's own form by id
//
// Nothing here decides what a user may do: capability, permissions and entitlements are unchanged in every mode.

import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { PHONE_MODULE_MATRIX } from '../../core/phoneModeMatrix';
import { ModulePresentationProvider, usePresentationHere, useResolvedModulePresentation } from '../../core/layout/modulePresentation';
import type { NavView } from '../../core/types';
import { ActionDispatcher } from './ActionDispatcher';
import { moduleFrameFor, ModuleMenuBand, ModuleWorkspaceFrame } from './ModuleFrames';
import { ModalDialog } from './ModalDialog';
import { ModuleSettingsHost } from './ModuleSettingsHost';
import { ConfirmSheet } from './Mobile';
import '../../styles/phone.css';

/**
 * Whether the Phone presentation is in effect here. Prompt 2.4: inside a module this is the module's own presentation
 * (a module may be set to Phone while the application uses another layout, and the reverse); elsewhere the shell's.
 */
export function usePhoneMode(): boolean {
  return usePresentationHere() === 'phone';
}

/**
 * The stage around the active view. Prompt 2.4: it resolves the module's own presentation and provides it to
 * everything inside (usePhoneMode, useModulePresentation), and names it in data-module-presentation so module styles
 * follow the module while shell styles follow the application layout. The Phone layout pattern only takes effect when
 * the module is presented in Phone (see phone.css).
 */
export const ModuleStage: React.FC<{ view: NavView; children: React.ReactNode }> = ({ view, children }) => {
  const entry = PHONE_MODULE_MATRIX[view];
  const presentation = useResolvedModulePresentation(view);
  const stageRef = useRef<HTMLDivElement>(null);
  // Game Menu or Computer chosen for this module alone: its frame around the module's own screen.
  const frame = moduleFrameFor(presentation.mode, presentation.shellMode);
  return (
    <ModulePresentationProvider value={presentation}>
      <div
        ref={stageRef}
        className="dp-module-stage"
        data-view={view}
        data-module={presentation.module}
        data-module-presentation={presentation.mode}
        data-shell-presentation={presentation.shellMode}
        data-phone-layout={entry?.layout ?? 'list'}
        data-module-frame={frame ?? undefined}
      >
        {frame === 'game_menu' && <ModuleMenuBand module={presentation.module} />}
        {frame === 'computer'
          ? <ModuleWorkspaceFrame module={presentation.module}><ModuleSettingsHost measureRef={stageRef}>{children}</ModuleSettingsHost></ModuleWorkspaceFrame>
          : <ModuleSettingsHost measureRef={stageRef}>{children}</ModuleSettingsHost>}
        <ActionDispatcher view={view} rootRef={stageRef} />
      </div>
    </ModulePresentationProvider>
  );
};

/** A module's primary action on a phone (New chore, New task, ...). Hidden while the on-screen keyboard is open. */
export const PhoneFab: React.FC<{ label: string; onClick: () => void; icon?: React.ReactNode; showLabel?: boolean; /** Prompt 2.4: the registered action this button performs. */ action?: string }> = ({
  label, onClick, icon, showLabel = false, action,
}) => (
  <button type="button" className={`dp-phone-fab${showLabel ? ' with-label' : ''}`} aria-label={label} onClick={onClick} data-action={action}>
    {icon ?? <Plus size={24} aria-hidden="true" />}
    {showLabel && <span>{label}</span>}
  </button>
);

export interface PhoneFormSheetProps {
  /** Phone Mode is in effect; otherwise the form renders inline exactly as before. */
  phone: boolean;
  open: boolean;
  onClose: () => void;
  title: string;
  /** The form has changes that closing would lose. */
  dirty?: boolean;
  /**
   * Sticky actions shown in the sheet's footer (usually Cancel and Save). A function receives the guarded close, so a
   * Cancel button asks before discarding unsaved changes exactly like Back, Escape and swipe do.
   */
  footer?: React.ReactNode | ((requestClose: () => void) => React.ReactNode);
  /** Called when the user confirms discarding unsaved changes, so the caller can clear its draft. */
  onDiscard?: () => void;
  /** A short description shown above the form in the sheet. */
  subtitle?: React.ReactNode;
  discardTitle?: string;
  children: React.ReactNode;
}

/**
 * On a phone, a create or edit form in a bottom sheet. The form element and its handlers are the caller's own, so
 * validation and saving are unchanged; closing with unsaved changes asks first, and Back never loses a draft.
 */
export const PhoneFormSheet: React.FC<PhoneFormSheetProps> = ({ phone, children, ...dialog }) => {
  if (!phone) return <>{children}</>;
  return <ProtectedDialog {...dialog} sheet><div className="dp-phone-form-sheet">{children}</div></ProtectedDialog>;
};

export interface ProtectedDialogProps extends Omit<PhoneFormSheetProps, 'phone'> {
  /** Show as a bottom sheet. Defaults to Phone Mode; every dialog is a sheet on a phone anyway (phone.css). */
  sheet?: boolean;
  wide?: boolean;
}

/**
 * Prompt 2.2 (S25.08): an edit dialog that never loses a draft. Cancel, the close button, Escape, a swipe and system
 * Back all ask before discarding unsaved changes, in every presentation. Footer actions stay visible (sticky).
 */
export const ProtectedDialog: React.FC<ProtectedDialogProps> = ({
  open, onClose, title, dirty = false, footer, subtitle, discardTitle = 'Discard changes?', onDiscard, sheet, wide, children,
}) => {
  const phone = usePhoneMode();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (!open) setConfirming(false); }, [open]);
  const requestClose = () => {
    if (dirty) setConfirming(true);
    else onClose();
  };
  return (
    <>
      <ModalDialog open={open} onClose={requestClose} title={title} sheet={sheet ?? phone} wide={wide}
        footer={typeof footer === 'function' ? footer(requestClose) : footer}>
        {subtitle && <div className="dp-sheet-subtitle">{subtitle}</div>}
        {children}
      </ModalDialog>
      <ConfirmSheet open={confirming} title={discardTitle} message="Your changes in this form have not been saved."
        confirmLabel="Discard" cancelLabel="Keep editing"
        onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); onDiscard?.(); onClose(); }} />
    </>
  );
};

/**
 * Sticky Cancel and Save for a form shown in a dialog or sheet. The Save button submits the form by id, so the form's
 * own onSubmit (validation, guards, saving) is unchanged.
 */
export const DialogActions: React.FC<{
  formId: string;
  onCancel: () => void;
  saveLabel: React.ReactNode;
  cancelLabel?: string;
  saveDisabled?: boolean;
  /** Extra actions on the leading side (Delete, Duplicate). */
  leading?: React.ReactNode;
}> = ({ formId, onCancel, saveLabel, cancelLabel = 'Cancel', saveDisabled = false, leading }) => (
  <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
    {leading ?? <span />}
    <div className="dp-row" style={{ gap: 8 }}>
      <button type="button" className="dp-btn" onClick={onCancel}>{cancelLabel}</button>
      <button type="submit" form={formId} className="dp-btn dp-btn-primary" disabled={saveDisabled}>{saveLabel}</button>
    </div>
  </div>
);

/**
 * Progressive disclosure on a phone: the block collapses under one labelled row that shows a summary of what is
 * inside. Every control stays one tap away; nothing is removed. Elsewhere the children render unchanged.
 */
export const PhoneDisclosure: React.FC<{
  phone: boolean;
  label: string;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ phone, label, summary, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  if (!phone) return <>{children}</>;
  return (
    <section className={`dp-phone-disclosure${open ? ' open' : ''}`}>
      <button type="button" className="dp-phone-disclosure-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
        <span className="dp-phone-disclosure-label">{label}</span>
        {summary && <span className="dp-phone-disclosure-summary">{summary}</span>}
        <ChevronDown size={18} aria-hidden="true" className="dp-phone-disclosure-chevron" />
      </button>
      <div id={id} className="dp-phone-disclosure-body" hidden={!open}>{children}</div>
    </section>
  );
};
