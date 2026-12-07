// Prompt 2.4.1 (Checkpoint B): the list-and-detail and master-and-detail compositions. The module supplies its list and
// the opened record's view; this component only arranges them for the presentation (see COMPOSITIONS in
// src/core/layout/designContract.ts):
//
//   inline  Simple      the opened record as a focused card above the list, with Close
//   split   Advanced    list and detail side by side (persistent: a placeholder until something is chosen)
//   drill   Phone       the record on its own page with Back; the list stays mounted (scroll and state kept)
//   menu    Game Menu   large rows beside a panel that takes focus when it opens and gives it back on Back
//   panes   Computer    list, detail and an optional inspector together; Escape closes the detail
//
// Side-by-side arrangements become `drill` below 760 px of area width, with a visible note.
import React, { useRef } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { useBackHandler } from '../../../core/backNavigation';
import { keyBelongsToField, NarrowNote, useComposition, useFocusHandoff } from './useComposition';

export interface MasterDetailProps {
  /** Accessible name of the whole region, such as "Notes". */
  label: string;
  master: React.ReactNode;
  /** The opened record's view, or null when nothing is open. */
  detail: React.ReactNode | null;
  detailTitle?: string;
  /** Closes the detail (Back, Escape, the Close button). Without it the detail has no close control. */
  onCloseDetail?: () => void;
  /** Shown in the detail area of side-by-side arrangements while nothing is chosen (persistent only). */
  placeholder?: React.ReactNode;
  /** Master and detail (the selection is the work) rather than list and detail. */
  persistent?: boolean;
  /** Computer only: a third pane for the selected record's properties. */
  inspector?: React.ReactNode;
}

export const MasterDetail: React.FC<MasterDetailProps> = ({
  label, master, detail, detailTitle, onCloseDetail, placeholder, persistent = false, inspector,
}) => {
  const id = persistent ? 'master_detail' : 'list_detail';
  const { ref, mode, arrangement, narrowFallback } = useComposition<HTMLDivElement>(id);
  const detailRef = useRef<HTMLElement | null>(null);
  const open = detail !== null && detail !== undefined;
  const sideBySide = arrangement === 'split' || arrangement === 'menu' || arrangement === 'panes';
  const showPlaceholder = !open && persistent && sideBySide && placeholder !== undefined;
  // Focus follows the opened record where it replaces or leads the list; in split and panes the list keeps focus so
  // arrow keys keep moving through it.
  useFocusHandoff(open, detailRef, arrangement === 'drill' || arrangement === 'inline' || arrangement === 'menu');
  // Back closes the detail first, except in Computer panes, where Back follows the workspace history.
  useBackHandler(open && Boolean(onCloseDetail) && arrangement !== 'panes', 'detail', () => {
    onCloseDetail?.();
    return true;
  });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !open || !onCloseDetail || event.defaultPrevented || keyBelongsToField(event.target)) return;
    if (!detailRef.current?.contains(event.target as Node) && arrangement !== 'panes') return;
    event.preventDefault();
    onCloseDetail();
  };

  const back = arrangement === 'drill' || arrangement === 'menu';
  const detailSection = (open || showPlaceholder) ? (
    <section ref={detailRef} tabIndex={-1} className="dp-cmp-md-detail" aria-label={detailTitle ?? `${label} detail`} data-placeholder={showPlaceholder || undefined}>
      {open && onCloseDetail && (
        <header className="dp-cmp-md-detail-head">
          <button type="button" className={`dp-btn ${back ? '' : 'dp-btn-ghost'} dp-cmp-close`} onClick={onCloseDetail} aria-label={back ? `Back to ${label}` : `Close ${detailTitle ?? 'detail'}`}>
            {back ? <><ArrowLeft size={18} aria-hidden="true" /> {label}</> : <X size={18} aria-hidden="true" />}
          </button>
          {detailTitle && <h2 className="dp-cmp-md-title">{detailTitle}</h2>}
        </header>
      )}
      {open ? detail : placeholder}
    </section>
  ) : null;

  return (
    <div ref={ref} className="dp-cmp dp-cmp-md" role="region" aria-label={label} onKeyDown={onKeyDown}
      data-composition={id} data-arrangement={arrangement} data-mode={mode} data-open={open || undefined}>
      <NarrowNote show={narrowFallback} />
      {arrangement === 'inline' && detailSection}
      <div className="dp-cmp-md-master" hidden={arrangement === 'drill' && open}>{master}</div>
      {arrangement !== 'inline' && detailSection}
      {arrangement === 'panes' && inspector && <aside className="dp-cmp-md-inspector" aria-label={`${detailTitle ?? label} inspector`}>{inspector}</aside>}
    </div>
  );
};
