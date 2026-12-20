"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useOrderDecisionGate } from "./order-decision-recovery";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import type { PaymentsCopy } from "@/i18n/payments";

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

export function PaymentReviewPanel({
  storeId,
  orderId,
  expectedVersion,
  evidence,
  csrf,
  copy,
  detail,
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
  decisionLabels: PaymentsCopy["labels"]["decision"];
  errors: Record<string, string>;
  canReview: boolean;
  canReject: boolean;
  inventoryTracking: boolean;
}) {
  const router = useRouter();
  const gate = useOrderDecisionGate();
  const keys = useRef<Record<string, string>>({});
  const submission = useRef({ busy: false, blockedVersion: -1 });
  const [blockedVersion, setBlockedVersion] = useState(-1);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<"verified" | "rejected" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  function blockVersion() {
    submission.current.blockedVersion = expectedVersion;
    setBlockedVersion(expectedVersion);
  }

  async function review(decision: "verified" | "rejected") {
    const submittedReason = reason.trim();
    if (!canReview || evidence.review || submittedReason.length < 3 ||
        (decision === "rejected" && !canReject) ||
        submission.current.busy || submission.current.blockedVersion === expectedVersion || !gate.begin()) return;
    submission.current.busy = true;
    setPending(decision);
    setError(null);
    setStatus(null);
    const key = JSON.stringify([expectedVersion, decision, submittedReason]);
    keys.current[key] ??= crypto.randomUUID();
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
        { csrf, timeoutMs: 25_000 },
      );
      blockVersion();
      keys.current = {};
      setReason("");
      setStatus(copy.success);
      router.refresh();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      if (code === "network" || code === "internal") {
        gate.uncertain(() => { void review(decision); });
        return;
      }
      setError(errorMessage(errors, code));
      if (["stale_revision", "payment_already_reviewed", "payment_expired", "payment_not_reviewable"].includes(code)) {
        blockVersion();
        keys.current = {};
        setRejecting(false);
        setReason("");
        router.refresh();
      }
    } finally {
      gate.finish();
      submission.current.busy = false;
      setPending(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void review(rejecting ? "rejected" : "verified");
  }

  const disabled = gate.locked || pending !== null || blockedVersion === expectedVersion;
  const verifyLabel = evidence.late ? detail.verifyLate : copy.verify;
  const rejectLabel = evidence.late ? detail.rejectLate : detail.reject;
  return (
    <div className={`payment-review${evidence.late ? " payment-review-late" : ""}`}>
      <h3>{evidence.late ? copy.lateTitle : detail.evidence}</h3>
      {evidence.late ? (
        <p className="form-notice">{copy.lateBody}</p>
      ) : null}
      <dl className="detail-list">
        <div>
          <dt>{copy.senderPhone}</dt>
          <dd><bdi dir="ltr">{evidence.senderPhone}</bdi></dd>
        </div>
        <div>
          <dt>{evidence.kind === "reference" ? copy.reference : copy.screenshot}</dt>
          <dd>
            {evidence.kind === "reference"
              ? <bdi dir="auto">{evidence.referenceText}</bdi>
              : (
                <a
                  className="text-link"
                  href={`/api/stores/${storeId}/payment-evidence/${evidence.evidenceId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {copy.viewScreenshot}
                </a>
              )}
          </dd>
        </div>
        <div>
          <dt>{copy.submittedAt}</dt>
          <dd>{evidence.submittedAt}</dd>
        </div>
        {evidence.review ? (
          <>
            <div>
              <dt>{evidence.late ? copy.exceptionClosed : copy.decision}</dt>
              <dd>{decisionLabels[evidence.review.decision]}</dd>
            </div>
            <div>
              <dt>{copy.reviewer}</dt>
              <dd><bdi dir="ltr">{evidence.review.reviewerEmail}</bdi></dd>
            </div>
            <div>
              <dt>{copy.reviewedAt}</dt>
              <dd>{evidence.review.reviewedAt}</dd>
            </div>
            <div>
              <dt>{copy.reason}</dt>
              <dd><bdi dir="auto">{evidence.review.reason}</bdi></dd>
            </div>
          </>
        ) : null}
      </dl>
      {!evidence.review && canReview ? (
        <form className="payment-review-actions" onSubmit={submit}>
          <div className="field">
            <label htmlFor={`payment-reason-${evidence.evidenceId}`}>{copy.reason}</label>
            <textarea
              id={`payment-reason-${evidence.evidenceId}`}
              aria-describedby={`payment-reason-hint-${evidence.evidenceId}`}
              rows={3}
              maxLength={300}
              minLength={3}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={disabled}
              dir="auto"
            />
            <p className="form-note" id={`payment-reason-hint-${evidence.evidenceId}`}>{copy.reasonHint}</p>
          </div>
          {!evidence.late ? (
            <p className={rejecting ? "form-notice" : "form-note"}>
              {rejecting ? detail.rejectHint : detail.walletCheck}
              {rejecting && inventoryTracking ? ` ${detail.releaseReservation}` : null}
            </p>
          ) : null}
          <div className="order-secondary-actions">
            <button
              className={`button${rejecting ? " button-secondary" : ""}`}
              type="submit"
              disabled={disabled || !gate.online || reason.trim().length < 3}
            >
              {pending ? copy.saving : rejecting ? rejectLabel : verifyLabel}
            </button>
            {canReject ? (
              <button
                className="button button-secondary"
                type="button"
                disabled={disabled}
                onClick={() => setRejecting(!rejecting)}
              >
                {rejecting ? detail.backToVerification : detail.openRejection}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {status ? <p className="form-success" role="status">{status}</p> : null}
    </div>
  );
}
