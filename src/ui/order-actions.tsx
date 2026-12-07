"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";
import type { OrdersCopy } from "@/i18n/orders";

type NextAction = {
  action:
    | "accept"
    | "prepare"
    | "ready_for_pickup"
    | "ship"
    | "retry_delivery"
    | "deliver"
    | "collect"
    | "review_transfer"
    | null;
  reason: string;
  needsAttention: boolean;
};

type CommandName =
  | "accept"
  | "prepare"
  | "ready_for_pickup"
  | "ship"
  | "deliver"
  | "collect"
  | "cancel"
  | "correct_address"
  | "fail_delivery"
  | "cod_follow_up"
  | "return_stock";

type OrderResponse = {
  order: {
    revision: number;
    fulfillmentStatus: string;
    addressText: string;
    nextAction: NextAction;
    availableCommands: CommandName[];
  };
};

type FormKind = "cancel" | "address" | "failure" | "follow_up" | "return" | null;

export function OrderActions({
  storeId,
  orderId,
  revision,
  status,
  addressText: initialAddress,
  fulfillmentMethod,
  inventoryTracking,
  nextAction,
  availableCommands,
  csrf,
  copy,
  errors,
}: {
  storeId: string;
  orderId: string;
  revision: number;
  status: string;
  addressText: string;
  fulfillmentMethod: "delivery" | "pickup";
  inventoryTracking: boolean;
  nextAction: NextAction;
  availableCommands: CommandName[];
  csrf: string;
  copy: OrdersCopy;
  errors: Record<string, string>;
}) {
  const router = useRouter();
  const keys = useRef<Record<string, string>>({});
  const [current, setCurrent] = useState({
    revision,
    status,
    addressText: initialAddress,
  });
  const [available, setAvailable] = useState(availableCommands);
  const [primary, setPrimary] = useState(nextAction);
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [addressText, setAddressText] = useState("");
  const [openForm, setOpenForm] = useState<FormKind>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function keyFor(actionId: string): string {
    keys.current[actionId] ??= crypto.randomUUID();
    return keys.current[actionId];
  }

  async function run(
    actionId: string,
    command: CommandName,
    extra: Record<string, unknown> = {},
  ) {
    if (pending) return;
    setPending(actionId);
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<OrderResponse>(
        `/api/stores/${storeId}/orders/${orderId}/commands`,
        {
          command,
          expectedVersion: current.revision,
          operationKey: keyFor(actionId),
          ...extra,
        },
        { csrf },
      );
      delete keys.current[actionId];
      const nextStatus = result.order.fulfillmentStatus;
      setCurrent({
        revision: result.order.revision,
        status: nextStatus,
        addressText: result.order.addressText,
      });
      setPrimary(result.order.nextAction);
      setAvailable(result.order.availableCommands);
      setCarrier("");
      setTrackingNumber("");
      setReason("");
      setNote("");
      setAddressText("");
      setOpenForm(null);
      setNotice(copy.notices.success);
      router.refresh();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      setError(errorMessage(errors, code));
      if (code === "stale_revision") router.refresh();
    } finally {
      setPending(null);
    }
  }

  function submitPrimary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!primary.action) return;
    if (primary.action === "review_transfer") return;
    if (primary.action === "ship" || primary.action === "retry_delivery") {
      void run("primary", "ship", { carrier, trackingNumber });
      return;
    }
    void run("primary", primary.action);
  }

  function submitCancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("cancel", "cancel", { reason });
  }

  function submitAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("address", "correct_address", { addressText });
  }

  function submitFailure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("failure", "fail_delivery", { reason });
  }

  function submitFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("follow_up", "cod_follow_up", { note });
  }

  function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("return", "return_stock", { note: note || undefined });
  }

  const allDisabled = pending !== null;
  const canShip = available.includes("ship");
  const canCancel = available.includes("cancel");
  const canAddress = available.includes("correct_address");
  const canFail = available.includes("fail_delivery");
  const canFollowUp = available.includes("cod_follow_up");
  const canReturn = available.includes("return_stock");
  const returnTitle = inventoryTracking ? copy.actions.returnStockTitle : copy.actions.recordReturnTitle;
  const primaryIsShipForm =
    primary.action === "ship" || primary.action === "retry_delivery";
  const primaryIsSimple =
    primary.action === "accept" ||
    primary.action === "prepare" ||
    primary.action === "ready_for_pickup" ||
    primary.action === "deliver" ||
    primary.action === "collect";

  return (
    <div className="order-actions">
      {primaryIsShipForm && canShip ? (
        <form className="order-action-form" onSubmit={submitPrimary} noValidate>
          <div className="field-row">
            <div className="field">
              <label htmlFor="order-carrier">{copy.actions.carrier}</label>
              <input
                id="order-carrier"
                maxLength={80}
                value={carrier}
                onChange={(event) => setCarrier(event.target.value)}
                placeholder={copy.actions.carrierPlaceholder}
                dir="auto"
                disabled={allDisabled}
              />
            </div>
            <div className="field">
              <label htmlFor="order-tracking">{copy.actions.tracking}</label>
              <input
                id="order-tracking"
                maxLength={120}
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
                placeholder={copy.actions.trackingPlaceholder}
                dir="ltr"
                disabled={allDisabled}
              />
            </div>
          </div>
          <button className="button" type="submit" disabled={allDisabled}>
            {pending === "primary"
              ? copy.actions.saving
              : primary.action === "retry_delivery"
                ? copy.actions.retryDelivery
                : copy.actions.shipNow}
          </button>
        </form>
      ) : primaryIsSimple && primary.action ? (
        <button
          className="button"
          type="button"
          disabled={allDisabled}
          onClick={() => void run("primary", primary.action as CommandName)}
        >
          {pending === "primary"
            ? copy.actions.saving
            : primary.action === "collect" && fulfillmentMethod === "pickup"
              ? copy.actions.collectPickup
              : copy.next.actions[primary.action]}
        </button>
      ) : null}

      <div className="order-secondary-actions">
        {canCancel ? (
          <button
            className="button button-small button-secondary"
            type="button"
            onClick={() => setOpenForm(openForm === "cancel" ? null : "cancel")}
            disabled={allDisabled}
          >
            {openForm === "cancel" ? copy.actions.closeForm : copy.actions.cancelTitle}
          </button>
        ) : null}
        {canAddress ? (
          <button
            className="button button-small button-secondary"
            type="button"
            onClick={() => {
              setAddressText(current.addressText);
              setOpenForm(openForm === "address" ? null : "address");
            }}
            disabled={allDisabled}
          >
            {openForm === "address" ? copy.actions.closeForm : copy.actions.correctAddressTitle}
          </button>
        ) : null}
        {canFail ? (
          <button
            className="button button-small button-secondary"
            type="button"
            onClick={() => setOpenForm(openForm === "failure" ? null : "failure")}
            disabled={allDisabled}
          >
            {openForm === "failure" ? copy.actions.closeForm : copy.actions.failDeliveryTitle}
          </button>
        ) : null}
        {canFollowUp ? (
          <button
            className="button button-small button-secondary"
            type="button"
            onClick={() => setOpenForm(openForm === "follow_up" ? null : "follow_up")}
            disabled={allDisabled}
          >
            {openForm === "follow_up" ? copy.actions.closeForm : copy.actions.codFollowUpTitle}
          </button>
        ) : null}
        {canReturn ? (
          <button
            className="button button-small button-secondary"
            type="button"
            onClick={() => setOpenForm(openForm === "return" ? null : "return")}
            disabled={allDisabled}
          >
            {openForm === "return" ? copy.actions.closeForm : returnTitle}
          </button>
        ) : null}
      </div>

      {openForm === "cancel" && canCancel ? (
        <form className="subform" onSubmit={submitCancel} noValidate>
          <p className="form-note">{copy.actions.cancelHint}</p>
          <div className="field">
            <label htmlFor="order-cancel-reason">{copy.actions.reason}</label>
            <textarea
              id="order-cancel-reason"
              required
              maxLength={300}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              dir="auto"
              disabled={allDisabled}
            />
          </div>
          <button className="button button-small" type="submit" disabled={allDisabled}>
            {pending === "cancel" ? copy.actions.saving : copy.actions.cancel}
          </button>
        </form>
      ) : null}

      {openForm === "address" && canAddress ? (
        <form className="subform" onSubmit={submitAddress} noValidate>
          <p className="form-note">{copy.actions.addressHint}</p>
          <div className="field">
            <label htmlFor="order-address">{copy.common.address}</label>
            <textarea
              id="order-address"
              required
              maxLength={300}
              rows={3}
              value={addressText}
              onChange={(event) => setAddressText(event.target.value)}
              dir="auto"
              disabled={allDisabled}
            />
          </div>
          <button className="button button-small" type="submit" disabled={allDisabled}>
            {pending === "address" ? copy.actions.saving : copy.actions.saveAddress}
          </button>
        </form>
      ) : null}

      {openForm === "failure" && canFail ? (
        <form className="subform" onSubmit={submitFailure} noValidate>
          <p className="form-note">{copy.actions.failDeliveryHint}</p>
          <div className="field">
            <label htmlFor="order-failure-reason">{copy.actions.reason}</label>
            <textarea
              id="order-failure-reason"
              required
              maxLength={300}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              dir="auto"
              disabled={allDisabled}
            />
          </div>
          <button className="button button-small" type="submit" disabled={allDisabled}>
            {pending === "failure" ? copy.actions.saving : copy.actions.failDelivery}
          </button>
        </form>
      ) : null}

      {openForm === "follow_up" && canFollowUp ? (
        <form className="subform" onSubmit={submitFollowUp} noValidate>
          <p className="form-note">{copy.actions.codFollowUpHint}</p>
          <div className="field">
            <label htmlFor="order-follow-up-note">{copy.actions.note}</label>
            <textarea
              id="order-follow-up-note"
              required
              maxLength={500}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              dir="auto"
              disabled={allDisabled}
            />
          </div>
          <button className="button button-small" type="submit" disabled={allDisabled}>
            {pending === "follow_up" ? copy.actions.saving : copy.actions.codFollowUp}
          </button>
        </form>
      ) : null}

      {openForm === "return" && canReturn ? (
        <form className="subform" onSubmit={submitReturn} noValidate>
          <p className="form-note">{inventoryTracking ? copy.actions.returnStockHint : copy.actions.recordReturnHint}</p>
          <div className="field">
            <label htmlFor="order-return-note">
              {copy.actions.note} ({copy.actions.optional})
            </label>
            <textarea
              id="order-return-note"
              maxLength={500}
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              dir="auto"
              disabled={allDisabled}
            />
          </div>
          <button className="button button-small" type="submit" disabled={allDisabled}>
            {pending === "return" ? copy.actions.saving : copy.actions.returnStock}
          </button>
        </form>
      ) : null}

      {error ? (
        <StateMessage kind="error">
          {error}
        </StateMessage>
      ) : null}
      {notice ? (
        <StateMessage kind="success">
          {notice}
        </StateMessage>
      ) : null}
      <p className="form-note">
        {copy.notices.cancelReleasesStock} {current.status === "delivered" ? copy.notices.returnRequiresPhysicalStock : null}
      </p>
    </div>
  );
}
