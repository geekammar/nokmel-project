"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// This map lives only in the active user's store layout. Never persist private
// settings or messages in browser storage, caches or a service worker.
const Drafts = createContext<Map<string, unknown> | null>(null);

export function WorkspaceDrafts({ children }: { children: ReactNode }) {
  const [entries] = useState(() => new Map<string, unknown>());
  return <Drafts.Provider value={entries}>{children}</Drafts.Provider>;
}

export function useWorkspaceSlot<T>(key: string) {
  const entries = useContext(Drafts);
  return {
    read: () => entries?.get(key) as T | undefined,
    write: (value: T) => entries?.set(key, value),
    clear: () => entries?.delete(key),
  };
}

type FormDraft<T> = { base: T; values: T; revision: number; operationKey: string };
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function useSettingsDraft<T extends object>(key: string, initial: T, revision: number) {
  const slot = useWorkspaceSlot<FormDraft<T>>(key);
  const [state, setState] = useState(() => {
    const saved = slot.read();
    // A payment-only change can advance settingsRevision while the editable
    // fields are unchanged. If these fields changed, keep optimistic locking.
    return saved ? { ...saved, revision: equal(initial, saved.base) ? revision : saved.revision }
      : { base: initial, values: initial, revision, operationKey: crypto.randomUUID() };
  });
  const current = useRef(state);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function change<K extends keyof T>(field: K, value: T[K]) {
    if (!mounted.current) return;
    // File upload callbacks can complete after unrelated edits. Merge into
    // the latest snapshot, never the render that started the request.
    const prior = current.current;
    const next = { ...prior, values: { ...prior.values, [field]: value }, operationKey: crypto.randomUUID() };
    current.current = next;
    if (equal(next.values, next.base)) slot.clear();
    else slot.write(next);
    setState(next);
  }
  function accept(values: T, nextRevision: number) {
    if (!mounted.current) {
      // Navigation during a write: clear only the exact draft that succeeded.
      if (slot.read()?.operationKey === state.operationKey) slot.clear();
      return;
    }
    slot.clear();
    const next = { base: values, values, revision: nextRevision, operationKey: crypto.randomUUID() };
    current.current = next;
    setState(next);
  }
  return { ...state, change, accept, dirty: !equal(state.values, state.base) };
}
