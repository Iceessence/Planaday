// Prompt 2.4.1 (Checkpoint B): the canvas composition, for free-form surfaces (whiteboard, photo editing, game boards,
// PDF annotation). The module supplies the canvas, its tools and its properties; this component arranges them
// (COMPOSITIONS in designContract.ts). The surface contains its own scrolling and gestures (overscroll is contained),
// so panning a canvas never scrolls the page or triggers the browser's Back gesture.
//
//   top_tools     Simple      a short toolbar above the canvas; more tools and properties on request
//   rail          Advanced    a vertical tool rail, the canvas and properties when there is room
//   bottom_tools  Phone       the canvas fills the screen; tools in a bottom bar, properties in a sheet
//   band          Game Menu   tools as a large focusable band above the canvas; properties in a panel
//   studio        Computer    tool rail, canvas, inspector and status bar
//
// Rail and studio become `top_tools` below 760 px of area width, with a note.
import React, { useState } from 'react';
import { ModalDialog } from '../ModalDialog';
import { NarrowNote, useComposition } from './useComposition';

export interface CanvasFrameProps {
  label: string;
  /** The tools used most; always visible. */
  tools: React.ReactNode;
  /** Further tools: in the rail and studio, otherwise behind More tools. */
  moreTools?: React.ReactNode;
  inspector?: React.ReactNode;
  inspectorLabel?: string;
  status?: React.ReactNode;
  /** The canvas itself. */
  children: React.ReactNode;
}

export const CanvasFrame: React.FC<CanvasFrameProps> = ({ label, tools, moreTools, inspector, inspectorLabel = 'Properties', status, children }) => {
  const { ref, mode, arrangement, narrowFallback } = useComposition<HTMLDivElement>('canvas');
  const [moreOpen, setMoreOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const vertical = arrangement === 'rail' || arrangement === 'studio';
  const inspectorPane = Boolean(inspector) && (arrangement === 'studio' || arrangement === 'rail');
  const moreOnRequest = Boolean(moreTools) && !vertical;

  const toolbar = (
    <div className="dp-cmp-cv-tools" role="toolbar" aria-label={`${label} tools`} aria-orientation={vertical ? 'vertical' : 'horizontal'}>
      {tools}
      {vertical && moreTools && <><span className="dp-cmp-cv-sep" role="separator" />{moreTools}</>}
      {moreOnRequest && (
        <button type="button" className="dp-btn dp-btn-ghost" aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)}>
          {moreOpen ? 'Fewer tools' : 'More tools'}
        </button>
      )}
      {inspector && !inspectorPane && (
        <button type="button" className="dp-btn dp-btn-ghost" aria-expanded={inspectorOpen} onClick={() => setInspectorOpen(value => !value)}>
          {inspectorLabel}
        </button>
      )}
    </div>
  );

  return (
    <div ref={ref} className="dp-cmp dp-cmp-cv" role="region" aria-label={label} data-composition="canvas" data-arrangement={arrangement} data-mode={mode}>
      <NarrowNote show={narrowFallback} />
      {arrangement !== 'bottom_tools' && toolbar}
      {moreOnRequest && moreOpen && <div className="dp-cmp-cv-more" role="toolbar" aria-label={`More ${label} tools`}>{moreTools}</div>}
      {inspector && !inspectorPane && inspectorOpen && arrangement !== 'bottom_tools' && (
        <aside className="dp-cmp-cv-panel" aria-label={inspectorLabel}>{inspector}</aside>
      )}
      <div className="dp-cmp-cv-surface">{children}</div>
      {inspectorPane && <aside className="dp-cmp-cv-inspector" aria-label={inspectorLabel}>{inspector}</aside>}
      {arrangement === 'bottom_tools' && toolbar}
      {arrangement === 'bottom_tools' && inspector && (
        <ModalDialog open={inspectorOpen} onClose={() => setInspectorOpen(false)} title={inspectorLabel} sheet>{inspector}</ModalDialog>
      )}
      {arrangement === 'studio' && status && <footer className="dp-cmp-cv-status dp-muted" role="status">{status}</footer>}
    </div>
  );
};
