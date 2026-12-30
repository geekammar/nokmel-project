"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { MerchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import type { OrdersCopy } from "@/i18n/orders";
import { getUncertainEpoch, postJson } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import {
  MerchantBottomSheet,
  MerchantButton,
  MerchantIcon,
  MerchantNotice,
} from "../index";
import { OrderOutcomeNoticeV2, useOrderDecisionGateV2 } from "./order-decision-recovery-v2";
import styles from "./orders.module.css";

type Command = keyof OrdersCopy["labels"]["command"];
type NextAction = keyof OrdersCopy["next"]["actions"] | null;
type ExtraCommand = "cancel" | "correct_address" | "fail_delivery" | "cod_follow_up" | "return_stock";

/**
 * Merchant V2 order command controls:
 * - Clear single primary action (accept / prepare / ship / ready_for_pickup / deliver / collect)
 * - Secondary actions disclosure (correct_address, fail_delivery, cod_follow_up, return_stock)
 * - M35 Cancel Order inside an accessible MerchantBottomSheet with inline error & recovery
 */
export function OrderActionsV2({
  storeId,
  orderId,
  revision,
  addressText,
  fulfillmentMethod,
  inventoryTracking,
  paymentMethod,
  action,
  availableCommands,
  csrf,
  copy,
  detail,
  v2Copy,
  errors,
}: {
  storeId: string;
  orderId: string;
  revision: number;
  addressText: string;
  fulfillmentMethod: "delivery" | "pickup";
  inventoryTracking: boolean;
  paymentMethod: "cod" | "manual_wallet";
  action: NextAction;
  availableCommands: Command[];
  csrf: string;
  copy: OrdersCopy;
  detail: OrderDetailCopy;
  v2Copy: MerchantV2OrdersCopy;
  errors: Record<string, string>;
}) {
  const router = useRouter();
  const gate = useOrderDecisionGateV2();
  const sheetOwnerId = useId();
  const request = useRef({ busy: false, blockedRevision: -1, keys: new Map<string, string>() });
  const [blockedRevision, setBlockedRevision] = useState(-1);
  const [pending, setPending] = useState<Command | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [extraCommand, setExtraCommand] = useState<ExtraCommand | null>(null);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [extraValue, setExtraValue] = useState("");

  const ownsRecovery = gate.sheetRecoveryOwner === sheetOwnerId;

  const hasCancelCommand = availableCommands.includes("cancel");
  const isCancelSheetOpen = cancelSheetOpen && hasCancelCommand;
  const { held: gateHeld, changed: gateChanged, setSheetRecoveryOwner } = gate;

  // Keep recovery ownership pinned to the open M35 sheet across ALL recovery states
  // (including when decisionState changes while the cancel command remains available).
  // Release ownership only when the sheet closes or becomes unavailable.
  useEffect(() => {
    if (isCancelSheetOpen && gateHeld) {
      setSheetRecoveryOwner(sheetOwnerId);
    } else if (ownsRecovery && !isCancelSheetOpen) {
      setSheetRecoveryOwner(null);
    }
  }, [isCancelSheetOpen, gateHeld, ownsRecovery, sheetOwnerId, setSheetRecoveryOwner]);

  useEffect(() => {
    if (gateChanged) {
      request.current.keys.clear();
    }
  }, [gateChanged]);

  useEffect(() => {
    return () => {
      setSheetRecoveryOwner(null);
    };
  }, [setSheetRecoveryOwner]);

  function refreshAfterChange() {
    request.current.keys.clear();
    request.current.blockedRevision = revision;
    setBlockedRevision(revision);
    router.refresh();
  }

  async function run(command: Command, fields: Record<string, string | undefined> = {}) {
    const submission = request.current;
    if (
      submission.busy ||
      submission.blockedRevision === revision ||
      !availableCommands.includes(command) ||
      !gate.begin()
    ) {
      return;
    }
    submission.busy = true;
    setPending(command);
    setError(null);
    setNotice(null);
    const key = JSON.stringify([revision, command, fields]);
    const operationKey = submission.keys.get(key) ?? crypto.randomUUID();
    submission.keys.set(key, operationKey);
    const startEpoch = getUncertainEpoch();
    try {
      await postJson(
        `/api/stores/${storeId}/orders/${orderId}/commands`,
        {
          command,
          expectedVersion: revision,
          operationKey,
          ...fields,
        },
        {
          csrf,
          timeoutMs: 25_000,
          uncertainHold: { id: gate.holdId, scope: storeId, domain: "orders" },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      setCarrier("");
      setTrackingNumber("");
      setExtraCommand(null);
      setCancelSheetOpen(false);
      gate.setSheetRecoveryOwner(null);
      setExtraValue("");
      setNotice(copy.notices.success);
      refreshAfterChange();
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      const code = caught instanceof Error ? caught.message : "internal";
      if (code === "network" || code === "internal") {
        if (command === "cancel") gate.setSheetRecoveryOwner(sheetOwnerId);
        gate.uncertain(() => {
          void run(command, fields);
        }, "orders", startEpoch);
        return;
      }
      setError(errorMessage(errors, code));
      if (code === "stale_revision") refreshAfterChange();
    } finally {
      gate.finish();
      submission.busy = false;
      setPending(null);
    }
  }

  const pickup = fulfillmentMethod === "pickup";
  const { actions, common } = copy;
  const disabled = gate.locked || pending !== null || blockedRevision === revision;
  const candidate = action === "retry_delivery" ? "ship" : action;
  const primary =
    candidate && candidate !== "review_transfer" && availableCommands.includes(candidate)
      ? candidate
      : null;

  const primaryHint =
    primary === "collect"
      ? pickup
        ? detail.pickupHandoverHint
        : detail.codCollectionHint
      : primary === "deliver" && paymentMethod === "cod"
        ? detail.codDeliveryHint
        : primary === "ship"
          ? v2Copy.shipOptionalHint
          : null;

  const extras: Record<
    ExtraCommand,
    {
      title: string;
      hint: string | null;
      label: string;
      name: string;
      maxLength: number;
      required: boolean;
      submit: string;
    }
  > = {
    cancel: {
      title: pickup ? detail.cancelPickup : actions.cancelTitle,
      hint: inventoryTracking ? `${detail.cancelHint} ${detail.releaseReservation}` : detail.cancelHint,
      label: actions.reason,
      name: "reason",
      maxLength: 300,
      required: true,
      submit: actions.cancel,
    },
    correct_address: {
      title: actions.correctAddressTitle,
      hint: actions.addressHint,
      label: common.address,
      name: "addressText",
      maxLength: 300,
      required: true,
      submit: actions.saveAddress,
    },
    fail_delivery: {
      title: actions.failDeliveryTitle,
      hint: inventoryTracking ? actions.failDeliveryHint : null,
      label: actions.reason,
      name: "reason",
      maxLength: 300,
      required: true,
      submit: actions.failDelivery,
    },
    cod_follow_up: {
      title: actions.codFollowUpTitle,
      hint: actions.codFollowUpHint,
      label: actions.note,
      name: "note",
      maxLength: 500,
      required: true,
      submit: actions.codFollowUp,
    },
    return_stock: {
      title: inventoryTracking ? actions.returnStockTitle : actions.recordReturnTitle,
      hint: inventoryTracking ? actions.returnStockHint : actions.recordReturnHint,
      label: `${actions.note} (${actions.optional})`,
      name: "note",
      maxLength: 500,
      required: false,
      submit: actions.returnStock,
    },
  };

  const allowedExtras = (Object.keys(extras) as ExtraCommand[]).filter((command) =>
    availableCommands.includes(command),
  );
  const inlineExtra =
    extraCommand && extraCommand !== "cancel" && allowedExtras.includes(extraCommand)
      ? extras[extraCommand]
      : null;

  function submitInlineExtra(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inlineExtra || !extraCommand || extraCommand === "cancel") return;
    if (inlineExtra.required && !extraValue.trim()) return;
    void run(extraCommand, { [inlineExtra.name]: extraValue || undefined });
  }

  function submitCancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extraValue.trim()) return;
    void run("cancel", { reason: extraValue });
  }

  if (!primary && allowedExtras.length === 0 && !error && !notice) return null;

  return (
    <div className={`order-actions ${styles.actionsWrap}`}>
      {primaryHint ? <p className={styles.fieldHint}>{primaryHint}</p> : null}

      {primary === "ship" ? (
        <form
          className={`order-action-form ${styles.actionForm}`}
          onSubmit={(event) => {
            event.preventDefault();
            void run("ship", { carrier, trackingNumber });
          }}
        >
          <div className={styles.fieldRow}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="order-carrier">
                {actions.carrier}
              </label>
              <input
                id="order-carrier"
                className={styles.fieldControl}
                maxLength={80}
                value={carrier}
                onChange={(event) => setCarrier(event.target.value)}
                placeholder={actions.carrierPlaceholder}
                dir="auto"
                disabled={disabled}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="order-tracking">
                {actions.tracking}
              </label>
              <input
                id="order-tracking"
                className={styles.fieldControl}
                maxLength={120}
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
                placeholder={actions.trackingPlaceholder}
                dir="ltr"
                disabled={disabled}
              />
            </div>
          </div>
          <MerchantButton
            type="submit"
            variant="primary"
            fullWidth
            disabled={disabled || !gate.online}
            loading={pending === "ship"}
            data-merchant-v2="order-primary-cta"
          >
            {pending === "ship"
              ? actions.saving
              : action === "retry_delivery"
                ? actions.retryDelivery
                : actions.shipNow}
          </MerchantButton>
        </form>
      ) : primary ? (
        <MerchantButton
          type="button"
          variant="primary"
          fullWidth
          disabled={disabled || !gate.online}
          loading={pending === primary}
          onClick={() => void run(primary)}
          data-merchant-v2="order-primary-cta"
        >
          {pending === primary
            ? actions.saving
            : primary === "collect"
              ? pickup
                ? detail.pickupHandover
                : detail.codCollected
              : copy.next.actions[primary]}
        </MerchantButton>
      ) : null}

      {allowedExtras.length > 0 ? (
        <details key={revision} className={`${styles.disclosure} ${styles.disclosureInline}`}>
          <summary className={styles.disclosureSummary}>
            <span>{detail.moreActions}</span>
            <MerchantIcon name="chevronEnd" size={16} />
          </summary>
          <div className={styles.disclosureBody}>
            <div className={styles.secondaryButtons}>
              {allowedExtras.map((command) => {
                const isCancel = command === "cancel";
                return (
                  <MerchantButton
                    key={command}
                    type="button"
                    variant={isCancel ? "destructive" : "secondary"}
                    compact
                    aria-expanded={isCancel ? cancelSheetOpen : extraCommand === command}
                    disabled={disabled}
                    onClick={() => {
                      setError(null);
                      if (isCancel) {
                        setExtraCommand(null);
                        setExtraValue("");
                        setCancelSheetOpen(true);
                      } else {
                        setCancelSheetOpen(false);
                        setExtraCommand(extraCommand === command ? null : command);
                        setExtraValue(command === "correct_address" ? addressText : "");
                      }
                    }}
                    data-merchant-v2={isCancel ? "order-open-cancel-sheet" : `order-extra-${command}`}
                  >
                    {extras[command].title}
                  </MerchantButton>
                );
              })}
            </div>

            {inlineExtra ? (
              <form className={`subform ${styles.actionForm}`} onSubmit={submitInlineExtra}>
                {inlineExtra.hint ? <p className={styles.fieldHint}>{inlineExtra.hint}</p> : null}
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="order-action-detail">
                    {inlineExtra.label}
                  </label>
                  <textarea
                    id="order-action-detail"
                    className={styles.fieldControl}
                    required={inlineExtra.required}
                    maxLength={inlineExtra.maxLength}
                    rows={3}
                    value={extraValue}
                    onChange={(event) => setExtraValue(event.target.value)}
                    dir="auto"
                    disabled={disabled}
                  />
                </div>
                <MerchantButton
                  type="submit"
                  variant="secondary"
                  disabled={disabled || !gate.online || (inlineExtra.required && !extraValue.trim())}
                  loading={pending === extraCommand}
                >
                  {pending === extraCommand ? actions.saving : inlineExtra.submit}
                </MerchantButton>
              </form>
            ) : null}
          </div>
        </details>
      ) : null}

      {allowedExtras.includes("cancel") ? (
        <MerchantBottomSheet
          open={isCancelSheetOpen}
          onClose={() => {
            if (pending !== null) return;
            setCancelSheetOpen(false);
            gate.setSheetRecoveryOwner(null);
          }}
          title={pickup ? v2Copy.cancelPickupSheetTitle : v2Copy.cancelSheetTitle}
          closeLabel={v2Copy.cancelSheetClose}
        >
          {isCancelSheetOpen ? (
          <form className={`subform ${styles.sheetStack}`} onSubmit={submitCancel} data-merchant-v2="m35-cancel-sheet">
            <MerchantNotice tone="warning" icon="warning">
              {extras.cancel.hint} {v2Copy.cancelNoRefundNote}
            </MerchantNotice>

            {ownsRecovery ? (
              <OrderOutcomeNoticeV2
                inSheet
                onContinue={() => {
                  request.current.keys.clear();
                  setError(null);
                  setExtraValue("");
                  setCancelSheetOpen(false);
                }}
              />
            ) : null}

            {error ? (
              <p className={`form-error ${styles.errorText}`} role="alert" data-merchant-v2="m35-cancel-error">
                {error}
              </p>
            ) : null}

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="order-action-detail">
                {extras.cancel.label}
              </label>
              <textarea
                id="order-action-detail"
                className={styles.fieldControl}
                required
                maxLength={extras.cancel.maxLength}
                rows={3}
                value={extraValue}
                onChange={(event) => setExtraValue(event.target.value)}
                dir="auto"
                disabled={disabled}
              />
            </div>

            <div className={styles.sheetFooterStack}>
              <MerchantButton
                type="submit"
                variant="destructive"
                fullWidth
                disabled={disabled || !gate.online || !extraValue.trim()}
                loading={pending === "cancel"}
                data-merchant-v2="m35-confirm-cancel"
              >
                {pending === "cancel" ? actions.saving : extras.cancel.submit}
              </MerchantButton>
              <MerchantButton
                type="button"
                variant="secondary"
                fullWidth
                disabled={pending !== null}
                onClick={() => {
                  setCancelSheetOpen(false);
                  gate.setSheetRecoveryOwner(null);
                }}
                data-merchant-v2="m35-dismiss-cancel"
              >
                {v2Copy.cancelSheetCancel}
              </MerchantButton>
            </div>
          </form>
          ) : null}
        </MerchantBottomSheet>
      ) : null}

      {error && !isCancelSheetOpen ? (
        <p className={`form-error ${styles.errorText}`} role="alert" data-merchant-v2="order-action-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={`form-success ${styles.successText}`} role="status" data-merchant-v2="order-action-status">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
