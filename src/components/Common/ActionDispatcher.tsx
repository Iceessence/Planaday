// Prompt 2.4 (UX-24-C2, UX-24-C6): performs a registered action inside its module.
//
// A module marks the control that performs an action with `data-action="<action id>"` (its own New button, its
// capture field). When a Game Menu tile, a Computer toolbar or a quick action requests the action, the module stage
// presses that control, so the module's own editor, validation and permission checks run exactly as if the user had
// pressed it. A control the user hid still works; if the module shows no such control right now, the user is told
// rather than something else happening.

import React, { useCallback, useEffect, useRef } from 'react';
import { useApp } from '../../core/AppContext';
import { ACTION_REGISTRY, actionDefinition, type ActionRequest } from '../../core/registry/actionRegistry';
import { useActionHandler } from '../../core/registry/useActions';
import type { NavView } from '../../core/types';

const WAIT_MS = 4000;

/** Actions a view's module stage performs through its marked controls. */
export function stageActionIds(view: NavView): string[] {
  return ACTION_REGISTRY.filter(action => action.handled && action.view === view).map(action => action.id);
}

/** Presses or focuses the marked control. Returns false when it is missing or disabled. */
export function performMarkedAction(root: ParentNode, id: string): boolean {
  if (!/^[a-z0-9_.]+$/i.test(id)) return false;
  const usable = Array.from(root.querySelectorAll<HTMLElement>(`[data-action="${id}"]`))
    .filter(candidate => !candidate.hasAttribute('disabled') && candidate.getAttribute('aria-disabled') !== 'true');
  // The control on screen first; otherwise a button the user hid (it still works). A hidden field cannot take focus.
  const element = usable.find(candidate => candidate.getClientRects().length > 0)
    ?? usable.find(candidate => !(candidate instanceof HTMLInputElement || candidate instanceof HTMLTextAreaElement || candidate.isContentEditable));
  if (!element) return false;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element.isContentEditable) {
    element.focus();
    element.scrollIntoView?.({ block: 'center' });
  } else if (element instanceof HTMLFormElement) {
    // An inline form: start typing in its first field.
    const field = element.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled])');
    if (!field) return false;
    field.focus();
    field.scrollIntoView?.({ block: 'center' });
  } else {
    element.click();
  }
  return true;
}

export const ActionDispatcher: React.FC<{ view: NavView; rootRef: React.RefObject<HTMLElement | null> }> = ({ view, rootRef }) => {
  const { pushToast } = useApp();
  const timers = useRef<number[]>([]);

  useEffect(() => () => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];
  }, []);

  const handle = useCallback((request: ActionRequest) => {
    const started = Date.now();
    const attempt = () => {
      const root = rootRef.current;
      if (root && performMarkedAction(root, request.id)) return;
      if (Date.now() - started < WAIT_MS) {
        timers.current.push(window.setTimeout(attempt, 80));
        return;
      }
      const action = actionDefinition(request.id);
      pushToast(`${action?.label ?? 'That action'} is not available on this screen right now.`, { tone: 'warn' });
    };
    attempt();
  }, [pushToast, rootRef]);

  useActionHandler(stageActionIds(view), handle);
  return null;
};
