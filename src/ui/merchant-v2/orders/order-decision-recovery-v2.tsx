"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import { clearUncertainOperation, setUncertainOperation } from "@/ui/api";
import { useMerchantOnline } from "@/ui/merchant-online";
import { merchantScopeFromPath } from "@/ui/merchant-resume";
import { MerchantButton, MerchantIcon } from "../index";
import styles from "./orders.module.css";

type Uncertain = {
  decisionState: string;
  checkStamp: string | null;
  retryOriginal: () => void;
};

type Gate = {
  online: boolean;
  locked: boolean;
  held: boolean;
  changed: boolean;
  checked: boolean;
  checking: boolean;
  copy: OrderDetailCopy;
  begin: () => boolean;
  finish: () => void;
  uncertain: (retryOriginal: () => void, domain?: "orders" | "payment_review") => void;
  checkOrder: () => void;
  retry: () => void;
  continueUpdated: (onAfter?: () => void) => void;
  setSheetRecoveryOwner: (owner: string | null) => void;
  sheetRecoveryOwner: string | null;
};

const Context = createContext<Gate | null>(null);

export function useOrderDecisionGateV2() {
  const gate = useContext(Context);
  if (!gate) throw new Error("Order decision controls require their order boundary.");
  return gate;
}

/**
 * Shared recovery banner used either at the top of the order detail page
 * OR directly inside an open M34/M35 Bottom Sheet (never duplicated and never
 * placed behind an open modal dialog — even when gate.changed === true).
 */
export function OrderOutcomeNoticeV2({
  inSheet = false,
  onContinue,
}: {
  inSheet?: boolean;
  onContinue?: () => void;
}) {
  const gate = useOrderDecisionGateV2();
  const focusOutcome = useCallback((node: HTMLElement | null) => node?.focus(), []);
  if (!gate.held) return null;

  const { copy, changed, checked, checking, online } = gate;
  return (
    <section
      ref={focusOutcome}
      tabIndex={-1}
      className={styles.recoveryPanel}
      aria-label={copy.unknownTitle}
      data-testid="order-outcome"
      data-merchant-v2={inSheet ? "order-outcome-in-sheet" : "order-outcome-banner"}
    >
      <strong role="alert" className={styles.recoveryTitle}>
        {changed ? copy.latestDecision : checked ? copy.unchangedDecision : copy.unknownTitle}
      </strong>
      <p className={styles.recoveryBody}>
        {changed ? copy.inspectDecision : checked ? copy.sameDecisionOnly : copy.checkBeforeDecision}
      </p>
      <div className={styles.recoveryActions}>
        {changed ? (
          <MerchantButton
            variant="secondary"
            compact
            onClick={() => gate.continueUpdated(onContinue)}
            data-merchant-v2="order-outcome-continue"
          >
            {copy.continueDecision}
          </MerchantButton>
        ) : (
          <>
            <MerchantButton
              variant="secondary"
              compact
              disabled={!online || checking}
              onClick={gate.checkOrder}
              data-merchant-v2="order-outcome-check"
            >
              <MerchantIcon name="refresh" size={16} />
              <span>{copy.checkDecision}</span>
            </MerchantButton>
            {checked && !checking ? (
              <MerchantButton
                variant="primary"
                compact
                disabled={!online}
                onClick={gate.retry}
                data-merchant-v2="order-outcome-retry"
              >
                {copy.retryOriginal}
              </MerchantButton>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

/**
 * Merchant V2 order decision boundary preserving exact mutex/idempotency/recovery
 * semantics with the legacy OrderDecisionRecovery component.
 *
 * Invariant:
 * - Never renders two `order-outcome` notices simultaneously.
 * - Never renders the top-of-page notice behind an open modal Bottom Sheet
 *   (including when `decisionState` changed on refresh while the sheet stays open).
 */
export function OrderDecisionRecoveryV2({
  decisionState,
  readStamp,
  copy,
  children,
}: {
  decisionState: string;
  readStamp: string;
  copy: OrderDetailCopy;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const holdId = useId();
  const online = useMerchantOnline();
  const [checking, startTransition] = useTransition();
  const hold = useRef<Uncertain | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [held, setHeld] = useState<Uncertain | null>(null);
  const [sheetRecoveryOwner, setSheetRecoveryOwner] = useState<string | null>(null);
  const storeScope = merchantScopeFromPath(pathname ?? "")?.storeId ?? "";

  function remember(next: Uncertain | null, domain: "orders" | "payment_review" = "orders") {
    hold.current = next;
    setHeld(next);
    if (next && storeScope) {
      setUncertainOperation({
        id: `order-decision:${holdId}`,
        scope: storeScope,
        domain,
      });
    } else if (!next) {
      clearUncertainOperation(`order-decision:${holdId}`);
    }
  }

  useEffect(() => {
    const id = `order-decision:${holdId}`;
    return () => {
      clearUncertainOperation(id);
    };
  }, [holdId]);

  const changed = held !== null && decisionState !== held.decisionState;
  const checked = held !== null && held.checkStamp !== null && held.checkStamp !== readStamp;

  const gate: Gate = {
    online,
    locked: pending || held !== null,
    held: held !== null,
    changed,
    checked,
    checking,
    copy,
    sheetRecoveryOwner,
    setSheetRecoveryOwner,
    begin() {
      if (!navigator.onLine || busy.current || hold.current) return false;
      busy.current = true;
      setPending(true);
      return true;
    },
    finish() {
      busy.current = false;
      setPending(false);
    },
    uncertain(retryOriginal, domain = "orders") {
      remember({ decisionState, checkStamp: null, retryOriginal }, domain);
    },
    checkOrder() {
      if (!navigator.onLine || !hold.current) return;
      remember({ ...hold.current, checkStamp: readStamp });
      startTransition(() => router.refresh());
    },
    retry() {
      const current = hold.current;
      // Never allow retry when decisionState changed since the uncertain write.
      if (!navigator.onLine || !current || busy.current || decisionState !== current.decisionState) return;
      remember(null);
      current.retryOriginal();
    },
    continueUpdated(onAfter) {
      remember(null);
      setSheetRecoveryOwner(null);
      onAfter?.();
    },
  };

  return (
    <Context.Provider value={gate}>
      {held && !sheetRecoveryOwner ? <OrderOutcomeNoticeV2 /> : null}
      {children}
    </Context.Provider>
  );
}
