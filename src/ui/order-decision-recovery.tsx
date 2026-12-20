"use client";

import { createContext, useCallback, useContext, useRef, useState, useTransition, type ReactNode } from "react";
import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import type { OrderDetailCopy } from "@/i18n/order-detail";

type Uncertain = { decisionState: string; checkStamp: string | null; retryOriginal: () => void };
type Gate = { online: boolean; locked: boolean; begin: () => boolean; finish: () => void; uncertain: (retryOriginal: () => void) => void };
const Context = createContext<Gate | null>(null);

export function useOrderDecisionGate() {
  const gate = useContext(Context);
  if (!gate) throw new Error("Order decision controls require their order boundary.");
  return gate;
}

// Shared by order commands and proof reviews. No sensitive form data goes into
// browser storage. A refresh is not evidence until the server renders the order
// again. Even an unchanged revision is not proof an in-flight request failed.
export function OrderDecisionRecovery({ decisionState, readStamp, copy, children }: {
  decisionState: string; readStamp: string; copy: OrderDetailCopy; children: ReactNode;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  // Decisions may sit below the fold. Mounting the notice must bring the
  // recovery explanation into view without stealing focus on subsequent checks.
  const focusOutcome = useCallback((node: HTMLElement | null) => node?.focus(), []);
  const [checking, startTransition] = useTransition();
  const hold = useRef<Uncertain | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [held, setHeld] = useState<Uncertain | null>(null);
  function remember(next: Uncertain | null) { hold.current = next; setHeld(next); }
  const changed = held !== null && decisionState !== held.decisionState;
  const checked = held !== null && held.checkStamp !== null && held.checkStamp !== readStamp;
  const gate: Gate = {
    online,
    locked: pending || held !== null,
    begin() {
      if (!navigator.onLine || busy.current || hold.current) return false;
      busy.current = true;
      setPending(true);
      return true;
    },
    finish() { busy.current = false; setPending(false); },
    uncertain(retryOriginal) { remember({ decisionState, checkStamp: null, retryOriginal }); },
  };
  return (
    <Context.Provider value={gate}>
      {held ? (
        <section ref={focusOutcome} tabIndex={-1} className="panel" aria-label={copy.unknownTitle} data-testid="order-outcome">
          <strong role="alert">{changed ? copy.latestDecision : checked ? copy.unchangedDecision : copy.unknownTitle}</strong>
          <p>{changed ? copy.inspectDecision : checked ? copy.sameDecisionOnly : copy.checkBeforeDecision}</p>
          {changed ? (
            <button className="button button-secondary" type="button" onClick={() => remember(null)}>{copy.continueDecision}</button>
          ) : (
            <>
              <button className="button button-secondary" type="button" disabled={!online || checking} onClick={() => {
                if (!navigator.onLine) return;
                remember({ ...held, checkStamp: readStamp });
                startTransition(() => router.refresh());
              }}>{copy.checkDecision}</button>
              {checked && !checking ? (
                <button className="button button-secondary" type="button" disabled={!online} onClick={() => {
                  if (!navigator.onLine || hold.current !== held || busy.current) return;
                  remember(null);
                  held.retryOriginal();
                }}>{copy.retryOriginal}</button>
              ) : null}
            </>
          )}
        </section>
      ) : null}
      {children}
    </Context.Provider>
  );
}
