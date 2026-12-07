// Prompt 2.4.1 (Checkpoint B): the full-screen editor composition, for writing or editing one long thing. The module
// supplies the editing surface, its save and its draft state; this component arranges it (COMPOSITIONS in
// designContract.ts) and protects the draft: closing with unsaved changes always asks first, whichever way the user
// closes (Back, Escape, the Close or Cancel button).
//
//   focus      Simple      a centered writing column with Cancel and Save at the bottom; outline and details on request
//   outline    Advanced    the outline beside the editor; details on request
//   sheet      Phone       a full-screen page with Back, the title and Save in a top bar
//   stage      Game Menu   a full-screen stage with large header buttons and the outline as a focusable band
//   workspace  Computer    outline, editor and inspector as panes, Ctrl+S to save and Escape to close
//
// Outline and workspace become `focus` below 760 px of area width, with a note.
import React, { useCallback, useId, useRef, useState } from 'react';
import { ArrowLeft, Save, X } from 'lucide-react';
import { useBackHandler } from '../../../core/backNavigation';
import { ConfirmSheet } from '../Mobile';
import { keyBelongsToField, NarrowNote, useComposition, useFocusHandoff } from './useComposition';

export interface FullScreenEditorProps {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  onSave?: () => void;
  saveLabel?: string;
  /** Unsaved changes: closing asks before discarding them. */
  dirty?: boolean;
  /** Saved state, word count and similar. */
  status?: React.ReactNode;
  outline?: React.ReactNode;
  inspector?: React.ReactNode;
}

export const FullScreenEditor: React.FC<FullScreenEditorProps> = ({
  title, children, onClose, onSave, saveLabel = 'Save', dirty = false, status, outline, inspector,
}) => {
  const { ref, mode, arrangement, narrowFallback } = useComposition<HTMLDivElement>('full_screen_editor');
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const headingId = useId();
  const [confirming, setConfirming] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const overlay = arrangement === 'sheet' || arrangement === 'stage';
  useFocusHandoff(true, headingRef, overlay);

  const requestClose = useCallback(() => {
    if (dirty) setConfirming(true);
    else onClose();
  }, [dirty, onClose]);
  useBackHandler(!confirming, 'editor', () => { requestClose(); return true; });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's' && onSave) {
      event.preventDefault();
      onSave();
      return;
    }
    if (event.key === 'Escape' && !keyBelongsToField(event.target)) {
      event.preventDefault();
      requestClose();
    }
  };

  const extras = outline || inspector;
  // Where the outline and inspector are not panes, one button shows them.
  const extrasOnRequest = arrangement === 'focus' || arrangement === 'sheet' || (arrangement === 'outline' && Boolean(inspector)) || (arrangement === 'stage' && Boolean(inspector));
  const extrasButton = extras && extrasOnRequest ? (
    <button type="button" className="dp-btn dp-btn-ghost" aria-expanded={extrasOpen} onClick={() => setExtrasOpen(value => !value)}>
      {extrasOpen ? 'Hide details' : arrangement === 'outline' || arrangement === 'stage' ? 'Details' : 'Outline and details'}
    </button>
  ) : null;
  const saveButton = onSave ? (
    <button type="button" className="dp-btn dp-btn-primary" onClick={onSave} aria-keyshortcuts="Control+S">
      <Save size={16} aria-hidden="true" /> {saveLabel}
    </button>
  ) : null;
  const closeButton = (
    <button type="button" className="dp-btn dp-btn-ghost dp-cmp-close" onClick={requestClose} aria-label={`Close ${title}`}>
      {overlay ? <ArrowLeft size={20} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}{overlay ? ' Back' : ''}
    </button>
  );

  const showOutlinePane = Boolean(outline) && (arrangement === 'outline' || arrangement === 'workspace');
  const showOutlineBand = Boolean(outline) && arrangement === 'stage';
  const showInspectorPane = Boolean(inspector) && arrangement === 'workspace';
  const requested = extrasOnRequest && extrasOpen;

  return (
    <div ref={ref} className="dp-cmp dp-cmp-fe" role="region" aria-labelledby={headingId} onKeyDown={onKeyDown}
      data-composition="full_screen_editor" data-arrangement={arrangement} data-mode={mode} data-overlay={overlay || undefined}>
      <header className="dp-cmp-fe-bar">
        {closeButton}
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="dp-cmp-fe-title">{title}</h2>
        {status && <span className="dp-cmp-fe-status dp-muted" role="status">{status}</span>}
        {extrasButton}
        {arrangement !== 'focus' && saveButton}
      </header>
      <NarrowNote show={narrowFallback} />
      {showOutlineBand && <nav className="dp-cmp-fe-band" aria-label={`${title} outline`}>{outline}</nav>}
      {requested && (
        <div className="dp-cmp-fe-extras">
          {outline && arrangement !== 'outline' && arrangement !== 'stage' && <nav aria-label={`${title} outline`}>{outline}</nav>}
          {inspector && <aside aria-label={`${title} details`}>{inspector}</aside>}
        </div>
      )}
      <div className="dp-cmp-fe-body">
        {showOutlinePane && <nav className="dp-cmp-fe-outline" aria-label={`${title} outline`}>{outline}</nav>}
        <div className="dp-cmp-fe-surface">{children}</div>
        {showInspectorPane && <aside className="dp-cmp-fe-inspector" aria-label={`${title} details`}>{inspector}</aside>}
      </div>
      {arrangement === 'focus' && (
        <footer className="dp-cmp-fe-actions">
          <button type="button" className="dp-btn" onClick={requestClose}>Cancel</button>
          {saveButton}
        </footer>
      )}
      {arrangement === 'workspace' && (
        <footer className="dp-cmp-fe-statusbar dp-muted">{onSave ? 'Ctrl+S saves · ' : ''}Escape closes</footer>
      )}
      <ConfirmSheet open={confirming} title="Discard changes?" message={`Your changes to ${title} have not been saved.`}
        confirmLabel="Discard" cancelLabel="Keep editing" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); onClose(); }} />
    </div>
  );
};
