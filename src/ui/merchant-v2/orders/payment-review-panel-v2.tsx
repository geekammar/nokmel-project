"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { MerchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import type { PaymentsCopy } from "@/i18n/payments";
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

export type PaymentEvidencePanelView = {
  evidenceId: string;
  kind: "reference" | "screenshot";
  senderPhone: string;
  referenceText: string | null;
  submittedAt: string;
  late: boolean;
  review: {
    decision: "verified" | "rejected";
    reason: string;
    reviewerEmail: string;
    reviewedAt: string;
  } | null;
};

/**
 * M33 (Vodafone Cash / Manual Transfer Review) + M34 (Reject Transfer Confirmation Bottom Sheet).
 * Reuses the exact protected payment-evidence route and review endpoint + shared decision gate.
 */
export function PaymentReviewPanelV2({
  storeId,
  orderId,
  expectedVersion,
  evidence,
  csrf,
  copy,
  detail,
  v2Copy,
  decisionLabels,
  errors,
  canReview,
  canReject,
  inventoryTracking,
}: {
  storeId: string;
  orderId: string;
  expectedVersion: number;
  evidence: PaymentEvidencePanelView;
  csrf: string;
  copy: PaymentsCopy["review"];
  detail: OrderDetailCopy;
  v2Copy: MerchantV2OrdersCopy;
  decisionLabels: PaymentsCopy["labels"]["decision"];
  errors: Record<string, string>;
  canReview: boolean;
  canReject: boolean;
  inventoryTracking: boolean;
}) {
  const router = useRouter();
  const gate = useOrderDecisionGateV2();
  const sheetOwnerId = useId();
  const keys = useRef<Record<string, string>>({});
  const submission = useRef({ busy: false, blockedVersion: -1 });
  const [blockedVersion, setBlockedVersion] = useState(-1);
  const [rejectSheetOpen, setRejectSheetOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<"verified" | "rejected" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);

  const ownsRecovery = gate.sheetRecoveryOwner === sheetOwnerId;

  const canShowRejectSheet = canReject && !evidence.review;
  const isRejectSheetOpen = rejectSheetOpen && canShowRejectSheet;
  const { held: gateHeld, changed: gateChanged, setSheetRecoveryOwner } = gate;

  // Keep recovery ownership pinned to the open M34 sheet across ALL recovery states
  // (including when decisionState changes while rejection remains permitted).
  // Release ownership only when the sheet closes or becomes unavailable.
  useEffect(() => {
    if (isRejectSheetOpen && gateHeld) {
      setSheetRecoveryOwner(sheetOwnerId);
    } else if (ownsRecovery && !isRejectSheetOpen) {
      setSheetRecoveryOwner(null);
    }
  }, [isRejectSheetOpen, gateHeld, ownsRecovery, sheetOwnerId, setSheetRecoveryOwner]);

  useEffect(() => {
    if (gateChanged) {
      keys.current = {};
    }
  }, [gateChanged]);

  useEffect(() => {
    return () => {
      setSheetRecoveryOwner(null);
    };
  }, [setSheetRecoveryOwner]);

  function blockVersion() {
    submission.current.blockedVersion = expectedVersion;
    setBlockedVersion(expectedVersion);
  }

  async function review(decision: "verified" | "rejected") {
    const submittedReason = reason.trim();
    if (
      !canReview ||
      evidence.review ||
      submittedReason.length < 3 ||
      (decision === "rejected" && !canReject) ||
      submission.current.busy ||
      submission.current.blockedVersion === expectedVersion ||
      !gate.begin()
    ) {
      return;
    }
    submission.current.busy = true;
    setPending(decision);
    setError(null);
    setStatus(null);
    const key = JSON.stringify([expectedVersion, decision, submittedReason]);
    keys.current[key] ??= crypto.randomUUID();
    const startEpoch = getUncertainEpoch();
    try {
      await postJson(
        `/api/stores/${storeId}/orders/${orderId}/payment/review`,
        {
          evidenceId: evidence.evidenceId,
          decision,
          reason: submittedReason,
          expectedVersion,
          operationKey: keys.current[key],
        },
        {
          csrf,
          timeoutMs: 25_000,
          uncertainHold: { id: gate.holdId, scope: storeId, domain: "payment_review" },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      blockVersion();
      keys.current = {};
      setReason("");
      setRejectSheetOpen(false);
      gate.setSheetRecoveryOwner(null);
      setStatus(copy.success);
      router.refresh();
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      const code = caught instanceof Error ? caught.message : "internal";
      if (code === "network" || code === "internal") {
        if (decision === "rejected") gate.setSheetRecoveryOwner(sheetOwnerId);
        gate.uncertain(() => {
          void review(decision);
        }, "payment_review", startEpoch);
        return;
      }
      setError(errorMessage(errors, code));
      if (["stale_revision", "payment_already_reviewed", "payment_expired", "payment_not_reviewable"].includes(code)) {
        blockVersion();
        keys.current = {};
        if (decision !== "rejected") {
          setRejectSheetOpen(false);
          gate.setSheetRecoveryOwner(null);
          setReason("");
        }
        router.refresh();
      }
    } finally {
      gate.finish();
      submission.current.busy = false;
      setPending(null);
    }
  }

  function submitVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void review("verified");
  }

  function submitReject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void review("rejected");
  }

  const disabled = gate.locked || pending !== null || blockedVersion === expectedVersion;
  const verifyLabel = evidence.late ? detail.verifyLate : copy.verify;
  const rejectLabel = evidence.late ? detail.rejectLate : detail.reject;
  const evidenceUrl = `/api/stores/${storeId}/payment-evidence/${evidence.evidenceId}`;
  const reasonId = `payment-reason-${evidence.evidenceId}`;
  const reasonHintId = `payment-reason-hint-${evidence.evidenceId}`;
  const sheetReasonId = `payment-reject-reason-${evidence.evidenceId}`;
  const sheetReasonHintId = `payment-reject-reason-hint-${evidence.evidenceId}`;

  return (
    <div
      className={`payment-review${evidence.late ? " payment-review-late" : ""} ${styles.paymentReview}${evidence.late ? ` ${styles.paymentReviewLate}` : ""}`}
      data-merchant-v2={evidence.late ? "m33-late-evidence" : "m33-payment-review"}
    >
      <h3 className={styles.sectionTitle}>{evidence.late ? copy.lateTitle : detail.evidence}</h3>
      {evidence.late ? (
        <MerchantNotice tone="error" icon="warning">
          {copy.lateBody}
        </MerchantNotice>
      ) : null}

      <dl className={styles.factsList}>
        <div className={styles.factRow}>
          <dt className={styles.factLabel}>{copy.senderPhone}</dt>
          <dd className={styles.factValue}>
            <bdi dir="ltr">{evidence.senderPhone}</bdi>
          </dd>
        </div>
        <div className={styles.factRow}>
          <dt className={styles.factLabel}>{evidence.kind === "reference" ? copy.reference : copy.screenshot}</dt>
          <dd className={styles.factValue}>
            {evidence.kind === "reference" ? (
              <bdi dir="auto">{evidence.referenceText}</bdi>
            ) : (
              <div className={styles.evidenceThumbWrap}>
                {!imageError ? (
                  // Authenticated private route with Cache-Control: private, no-store.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={evidenceUrl}
                    alt={v2Copy.inlineScreenshotAlt}
                    className={styles.evidenceThumb}
                    loading="lazy"
                    decoding="async"
                    onError={() => setImageError(true)}
                  />
                ) : null}
                <a
                  className={styles.evidenceLink}
                  href={evidenceUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-merchant-v2="m33-screenshot-link"
                >
                  <MerchantIcon name="externalLink" size={16} />
                  <span>{copy.viewScreenshot}</span>
                </a>
                <p className={styles.fieldHint}>{v2Copy.protectedEvidenceHint}</p>
              </div>
            )}
          </dd>
        </div>
        <div className={styles.factRow}>
          <dt className={styles.factLabel}>{copy.submittedAt}</dt>
          <dd className={styles.factValue}>{evidence.submittedAt}</dd>
        </div>

        {evidence.review ? (
          <>
            <div className={styles.factRow}>
              <dt className={styles.factLabel}>{evidence.late ? copy.exceptionClosed : copy.decision}</dt>
              <dd className={styles.factValue}>{decisionLabels[evidence.review.decision]}</dd>
            </div>
            <div className={styles.factRow}>
              <dt className={styles.factLabel}>{copy.reviewer}</dt>
              <dd className={styles.factValue}>
                <bdi dir="ltr">{evidence.review.reviewerEmail}</bdi>
              </dd>
            </div>
            <div className={styles.factRow}>
              <dt className={styles.factLabel}>{copy.reviewedAt}</dt>
              <dd className={styles.factValue}>{evidence.review.reviewedAt}</dd>
            </div>
            <div className={styles.factRow}>
              <dt className={styles.factLabel}>{copy.reason}</dt>
              <dd className={styles.factValue}>
                <bdi dir="auto">{evidence.review.reason}</bdi>
              </dd>
            </div>
          </>
        ) : null}
      </dl>

      {!evidence.review && canReview ? (
        <>
          {!isRejectSheetOpen ? (
            <form className={styles.actionForm} onSubmit={submitVerify} data-merchant-v2="m33-verify-form">
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor={reasonId}>
                  {copy.reason}
                </label>
                <textarea
                  id={reasonId}
                  className={styles.fieldControl}
                  aria-describedby={reasonHintId}
                  rows={3}
                  maxLength={300}
                  minLength={3}
                  required
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  disabled={disabled}
                  dir="auto"
                />
                <p className={styles.fieldHint} id={reasonHintId}>
                  {copy.reasonHint}
                </p>
              </div>
              {!evidence.late ? <p className={styles.fieldHint}>{detail.walletCheck}</p> : null}
              <div className={styles.secondaryButtons}>
                <MerchantButton
                  type="submit"
                  variant="primary"
                  disabled={disabled || !gate.online || reason.trim().length < 3}
                  loading={pending === "verified"}
                  data-merchant-v2="m33-verify-button"
                >
                  {pending === "verified" ? copy.saving : verifyLabel}
                </MerchantButton>
                {canReject ? (
                  <MerchantButton
                    type="button"
                    variant="secondary"
                    disabled={disabled}
                    onClick={() => {
                      setError(null);
                      setRejectSheetOpen(true);
                    }}
                    data-merchant-v2="m33-open-reject-sheet"
                  >
                    {detail.openRejection}
                  </MerchantButton>
                ) : null}
              </div>
            </form>
          ) : null}

          {canReject ? (
            <MerchantBottomSheet
              open={isRejectSheetOpen}
              onClose={() => {
                if (pending !== null) return;
                setRejectSheetOpen(false);
                gate.setSheetRecoveryOwner(null);
              }}
              title={evidence.late ? v2Copy.rejectLateSheetTitle : v2Copy.rejectSheetTitle}
              closeLabel={v2Copy.rejectSheetClose}
            >
              {isRejectSheetOpen ? (
              <form className={styles.sheetStack} onSubmit={submitReject} data-merchant-v2="m34-reject-sheet">
                <MerchantNotice tone="error" icon="warning">
                  {evidence.late ? copy.lateBody : detail.rejectHint}
                  {!evidence.late && inventoryTracking ? ` ${detail.releaseReservation}` : null}
                </MerchantNotice>

                {ownsRecovery ? (
                  <OrderOutcomeNoticeV2
                    inSheet
                    onContinue={() => {
                      keys.current = {};
                      setError(null);
                      setRejectSheetOpen(false);
                    }}
                  />
                ) : null}

                {error ? (
                  <p className={`form-error ${styles.errorText}`} role="alert" data-merchant-v2="m34-reject-error">
                    {error}
                  </p>
                ) : null}

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor={sheetReasonId}>
                    {copy.reason}
                  </label>
                  <textarea
                    id={sheetReasonId}
                    className={styles.fieldControl}
                    aria-describedby={sheetReasonHintId}
                    rows={3}
                    maxLength={300}
                    minLength={3}
                    required
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    disabled={disabled}
                    dir="auto"
                  />
                  <p className={styles.fieldHint} id={sheetReasonHintId}>
                    {copy.reasonHint}
                  </p>
                </div>

                <div className={styles.sheetFooterStack}>
                  <MerchantButton
                    type="submit"
                    variant="destructive"
                    fullWidth
                    disabled={disabled || !gate.online || reason.trim().length < 3}
                    loading={pending === "rejected"}
                    data-merchant-v2="m34-confirm-reject"
                  >
                    {pending === "rejected" ? copy.saving : rejectLabel}
                  </MerchantButton>
                  <MerchantButton
                    type="button"
                    variant="secondary"
                    fullWidth
                    disabled={pending !== null}
                    onClick={() => {
                      setRejectSheetOpen(false);
                      gate.setSheetRecoveryOwner(null);
                    }}
                    data-merchant-v2="m34-cancel-reject"
                  >
                    {v2Copy.rejectSheetCancel}
                  </MerchantButton>
                </div>
              </form>
              ) : null}
            </MerchantBottomSheet>
          ) : null}
        </>
      ) : null}

      {error && !isRejectSheetOpen ? (
        <p className={`form-error ${styles.errorText}`} role="alert" data-merchant-v2="m33-review-error">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className={`form-success ${styles.successText}`} role="status" data-merchant-v2="m33-review-status">
          {status}
        </p>
      ) : null}
    </div>
  );
}
