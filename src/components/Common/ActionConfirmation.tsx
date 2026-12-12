import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ConfirmSheet } from './Mobile';

interface Confirmation {
  title: string;
  message: string;
  confirmLabel: string;
  tone?: 'default' | 'danger';
}

type AskToConfirm = (confirmation: Confirmation) => Promise<boolean>;
const ActionConfirmation = createContext<(request: Confirmation, signal: AbortSignal) => Promise<boolean>>(async () => false);

export function useActionConfirmation(): AskToConfirm {
  const ask = useContext(ActionConfirmation);
  const scope = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => {
      controller.abort();
      scope.current = null;
    };
  }, []);
  return useCallback(request => scope.current ? ask(request, scope.current.signal) : Promise.resolve(false), [ask]);
}

export function ActionConfirmationProvider({ children, scope }: { children: ReactNode; scope?: string }) {
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const [request, setRequest] = useState<Confirmation | null>(null);

  const finish = useCallback((confirmed: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setRequest(null);
    resolve?.(confirmed);
  }, []);

  const ask = useCallback((confirmation: Confirmation, signal: AbortSignal): Promise<boolean> => {
    if (resolveRef.current || signal.aborted) return Promise.resolve(false);
    return new Promise(resolve => {
      const cancel = () => finish(false);
      signal.addEventListener('abort', cancel, { once: true });
      resolveRef.current = confirmed => {
        signal.removeEventListener('abort', cancel);
        resolve(confirmed);
      };
      setRequest(confirmation);
    });
  }, [finish]);

  useLayoutEffect(() => () => finish(false), [scope, finish]);

  return <ActionConfirmation.Provider value={ask}>
    {children}
    {request && <ConfirmSheet open {...request} onCancel={() => finish(false)} onConfirm={() => finish(true)} />}
  </ActionConfirmation.Provider>;
}
