"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import type { OrdersCopy } from "@/i18n/orders";
import { useOrderDecisionGate } from "./order-decision-recovery";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";

type Command = keyof OrdersCopy["labels"]["command"];
type NextAction = keyof OrdersCopy["next"]["actions"] | null;
type ExtraCommand = "cancel" | "correct_address" | "fail_delivery" | "cod_follow_up" | "return_stock";

export function OrderActions({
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
  errors: Record<string, string>;
}) {
  const router = useRouter();
  const gate = useOrderDecisionGate();
  const request = useRef({ busy: false, blockedRevision: -1, keys: new Map<string, string>() });
  const [blockedRevision, setBlockedRevision] = useState(-1);
  const [pending, setPending] = useState<Command | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [extraCommand, setExtraCommand] = useState<ExtraCommand | null>(null);
  const [extraValue, setExtraValue] = useState("");

  function refreshAfterChange() {
    request.current.keys.clear();
    request.current.blockedRevision = revision;
    setBlockedRevision(revision);
    router.refresh();
  }

  async function run(command: Command, fields: Record<string, string | undefined> = {}) {
    const submission = request.current;
    if (submission.busy || submission.blockedRevision === revision || !availableCommands.includes(command) || !gate.begin()) return;
    submission.busy = true;
    setPending(command);
    setError(null);
    setNotice(null);
    const key = JSON.stringify([revision, command, fields]);
    const operationKey = submission.keys.get(key) ?? crypto.randomUUID();
    submission.keys.set(key, operationKey);
    try {
      await postJson(`/api/stores/${storeId}/orders/${orderId}/commands`, {
        command, expectedVersion: revision, operationKey, ...fields,
      }, { csrf, timeoutMs: 25_000 });
      setCarrier("");
      setTrackingNumber("");
      setExtraCommand(null);
      setExtraValue("");
      setNotice(copy.notices.success);
      refreshAfterChange();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      if (code === "network" || code === "internal") {
        gate.uncertain(() => { void run(command, fields); });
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
  const primary = candidate && candidate !== "review_transfer" && availableCommands.includes(candidate)
    ? candidate : null;
  const primaryHint = primary === "collect"
    ? (pickup ? detail.pickupHandoverHint : detail.codCollectionHint)
    : primary === "deliver" && paymentMethod === "cod" ? detail.codDeliveryHint : null;

  const extras = {
    cancel: {
      title: pickup ? detail.cancelPickup : actions.cancelTitle,
      hint: inventoryTracking ? `${detail.cancelHint} ${detail.releaseReservation}` : detail.cancelHint,
      label: actions.reason, name: "reason", maxLength: 300, required: true, submit: actions.cancel,
    },
    correct_address: {
      title: actions.correctAddressTitle, hint: actions.addressHint,
      label: common.address, name: "addressText", maxLength: 300, required: true, submit: actions.saveAddress,
    },
    fail_delivery: {
      title: actions.failDeliveryTitle, hint: inventoryTracking ? actions.failDeliveryHint : null,
      label: actions.reason, name: "reason", maxLength: 300, required: true, submit: actions.failDelivery,
    },
    cod_follow_up: {
      title: actions.codFollowUpTitle, hint: actions.codFollowUpHint,
      label: actions.note, name: "note", maxLength: 500, required: true, submit: actions.codFollowUp,
    },
    return_stock: {
      title: inventoryTracking ? actions.returnStockTitle : actions.recordReturnTitle,
      hint: inventoryTracking ? actions.returnStockHint : actions.recordReturnHint,
      label: `${actions.note} (${actions.optional})`, name: "note", maxLength: 500, required: false,
      submit: actions.returnStock,
    },
  };
  const allowedExtras = (Object.keys(extras) as ExtraCommand[]).filter((command) => availableCommands.includes(command));
  const extra = extraCommand && allowedExtras.includes(extraCommand) ? extras[extraCommand] : null;

  function submitExtra(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extra || !extraCommand || (extra.required && !extraValue.trim())) return;
    void run(extraCommand, { [extra.name]: extraValue || undefined });
  }

  if (!primary && allowedExtras.length === 0 && !error && !notice) return null;

  return (
    <div className="order-actions">
      {primaryHint ? <p className="form-note">{primaryHint}</p> : null}
      {primary === "ship" ? (
        <form className="order-action-form" onSubmit={(event) => {
          event.preventDefault();
          void run("ship", { carrier, trackingNumber });
        }}>
          <div className="field-row">
            <div className="field">
              <label htmlFor="order-carrier">{actions.carrier}</label>
              <input
                id="order-carrier"
                maxLength={80}
                value={carrier}
                onChange={(event) => setCarrier(event.target.value)}
                placeholder={actions.carrierPlaceholder}
                dir="auto"
                disabled={disabled}
              />
            </div>
            <div className="field">
              <label htmlFor="order-tracking">{actions.tracking}</label>
              <input
                id="order-tracking"
                maxLength={120}
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
                placeholder={actions.trackingPlaceholder}
                dir="ltr"
                disabled={disabled}
              />
            </div>
          </div>
          <button className="button" type="submit" disabled={disabled || !gate.online}>
            {pending === "ship" ? actions.saving : action === "retry_delivery" ? actions.retryDelivery : actions.shipNow}
          </button>
        </form>
      ) : primary ? (
        <button className="button" type="button" disabled={disabled || !gate.online} onClick={() => void run(primary)}>
          {pending === primary
            ? actions.saving
            : primary === "collect"
              ? (pickup ? detail.pickupHandover : detail.codCollected)
              : copy.next.actions[primary]}
        </button>
      ) : null}

      {allowedExtras.length > 0 ? (
        <details key={revision}>
          <summary>{detail.moreActions}</summary>
          <div className="order-secondary-actions">
            {allowedExtras.map((command) => (
              <button
                key={command}
                className="button button-small button-secondary"
                type="button"
                aria-expanded={extraCommand === command}
                onClick={() => {
                  setExtraCommand(extraCommand === command ? null : command);
                  setExtraValue(command === "correct_address" ? addressText : "");
                }}
                disabled={disabled}
              >
                {extras[command].title}
              </button>
            ))}
          </div>
          {extra ? (
            <form className="subform" onSubmit={submitExtra}>
              {extra.hint ? <p className="form-note">{extra.hint}</p> : null}
              <div className="field">
                <label htmlFor="order-action-detail">{extra.label}</label>
                <textarea
                  id="order-action-detail"
                  required={extra.required}
                  maxLength={extra.maxLength}
                  rows={3}
                  value={extraValue}
                  onChange={(event) => setExtraValue(event.target.value)}
                  dir="auto"
                  disabled={disabled}
                />
              </div>
              <button
                className="button button-small button-secondary"
                type="submit"
                disabled={disabled || !gate.online || (extra.required && !extraValue.trim())}
              >
                {pending === extraCommand ? actions.saving : extra.submit}
              </button>
            </form>
          ) : null}
        </details>
      ) : null}
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {notice ? <StateMessage kind="success">{notice}</StateMessage> : null}
    </div>
  );
}
