// Prompt 2.4 (UX-24-C6): React access to the action registry.

import { useCallback, useEffect, useRef } from 'react';
import { useActionConfirmation } from '../../components/Common/ActionConfirmation';
import { useApp } from '../AppContext';
import { layoutModuleForView, LAYOUT_MODULES } from '../layout/layoutModules';
import { useLayoutPreview } from '../layout/layoutPreview';
import {
  actionAvailability, actionDefinition, executeAction, subscribeActionRequests, takePendingActionRequest,
  type ActionAvailability, type ActionRequest, type ActionResult,
} from './actionRegistry';

/**
 * Lets a module perform its registered actions when any placement requests them. The handler opens the module's own
 * editor or runs its own command, so validation and permissions are the module's.
 */
export function useActionHandler(ids: readonly string[], handler: (request: ActionRequest) => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const key = ids.join('|');
  useEffect(() => {
    const wanted = new Set(key.split('|'));
    const pendingRequest = takePendingActionRequest(id => wanted.has(id));
    if (pendingRequest) handlerRef.current(pendingRequest);
    return subscribeActionRequests(request => {
      if (!wanted.has(request.id)) return false;
      handlerRef.current(request);
      return true;
    });
  }, [key]);
}

/** Runs registered actions with the one safe execution path. */
export function useRunAction(): {
  run: (id: string, payload?: Record<string, unknown>) => Promise<ActionResult>;
  availability: (id: string) => ActionAvailability;
} {
  const { settings, setActiveView, pushToast } = useApp();
  const askToConfirm = useActionConfirmation();
  const previewing = Boolean(useLayoutPreview());
  const moduleIdFor = useCallback((id: string) => {
    const action = actionDefinition(id);
    if (!action) return undefined;
    return LAYOUT_MODULES.find(module => module.id === action.module)?.moduleId ?? layoutModuleForView(action.view).moduleId;
  }, []);

  const availability = useCallback((id: string): ActionAvailability => {
    const action = actionDefinition(id);
    if (!action) return { available: false, reason: 'That action is not available in this version.' };
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    return actionAvailability(action, { settings, moduleId: moduleIdFor(id), online, previewing });
  }, [moduleIdFor, previewing, settings]);

  const run = useCallback(async (id: string, payload?: Record<string, unknown>) => {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    const result = await executeAction(id, {
      settings, moduleId: moduleIdFor(id), online, previewing, setActiveView,
      confirm: message => askToConfirm({ title: 'Confirm action', message, confirmLabel: 'Continue' }),
    }, payload);
    if (!result.ok && result.reason !== 'Cancelled.' && result.reason !== 'Already running.') pushToast(result.reason, { tone: 'warn' });
    return result;
  }, [askToConfirm, moduleIdFor, previewing, pushToast, setActiveView, settings]);

  return { run, availability };
}
