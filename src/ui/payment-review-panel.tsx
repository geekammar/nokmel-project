"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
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
  decisionLabels,
  errors,
  disabled,
  closed = false,
}: {
  storeId: string;
  orderId: string;
  expectedVersion: number;
  evidence: PaymentEvidencePanelView;
  csrf: string;
  copy: PaymentsCopy["review"];
  decisionLabels: PaymentsCopy["labels"]["decision"];
  errors: Record<string, string>;
  disabled: boolean;
  closed?: boolean;
}) {
  const router = useRouter();
  const keys = useRef<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<"verified" | "rejected" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  function keyFor(decision: string): string {
    keys.current[decision] ??= crypto.randomUUID();
    return keys.current[decision];
  }

  async function review(decision: "verified" | "rejected") {
    if (pending || disabled) return;
    setPending(decision);
    setError(null);
    setStatus(null);
    try {
      await postJson(
        `/api/stores/${storeId}/orders/${orderId}/payment/review`,
        {
          evidenceId: evidence.evidenceId,
          decision,
          reason,
          expectedVersion,
          operationKey: keyFor(decision),
        },
        { csrf },
      );
      delete keys.current[decision];
      setReason("");
      setStatus(copy.success);
      router.refresh();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      setError(errorMessage(errors, code));
      if (code === "stale_revision") router.refresh();
    } finally {
      setPending(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, decision: "verified" | "rejected") {
    event.preventDefault();
    void review(decision);
  }

  const reviewed = evidence.review !== null;
  return (
    <div className={`payment-review${evidence.late ? " payment-review-late" : ""}`}>
      {!reviewed && !evidence.late && !closed ? <p className="muted">{copy.pending}</p> : null}
      {!reviewed && closed ? <p className="form-notice">{copy.notReviewable}</p> : null}
      {evidence.late ? (
        <div className="form-notice">
          <strong>{copy.lateTitle}</strong>
          <p>{copy.lateBody}</p>
        </div>
      ) : null}
      <dl className="detail-list">
        <div>
          <dt>{copy.senderPhone}</dt>
          <dd dir="ltr">{evidence.senderPhone}</dd>
        </div>
        <div>
          <dt>{evidence.kind === "reference" ? copy.reference : copy.screenshot}</dt>
          <dd dir="auto">
            {evidence.kind === "reference"
              ? evidence.referenceText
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
              <dt>{copy.decision}</dt>
              <dd>{decisionLabels[evidence.review.decision]}</dd>
            </div>
            <div>
              <dt>{copy.reviewer}</dt>
              <dd dir="ltr">{evidence.review.reviewerEmail}</dd>
            </div>
            <div>
              <dt>{copy.reviewedAt}</dt>
              <dd>{evidence.review.reviewedAt}</dd>
            </div>
            <div>
              <dt>{copy.reason}</dt>
              <dd dir="auto">{evidence.review.reason}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {!reviewed && !disabled && !closed ? (
        <div className="payment-review-actions">
          <div className="field">
            <label htmlFor={`payment-reason-${evidence.evidenceId}`}>{copy.reason}</label>
            <textarea
              id={`payment-reason-${evidence.evidenceId}`}
              rows={3}
              maxLength={300}
              minLength={3}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={pending !== null}
              dir="auto"
            />
          </div>
          <p className="form-note">
            {evidence.late ? copy.lateBody : copy.verifyHint}
          </p>
          <form onSubmit={(event) => submit(event, "verified")} noValidate>
            <button
              className="button"
              type="submit"
              disabled={pending !== null || reason.trim().length < 3}
            >
              {pending === "verified" ? copy.saving : copy.verify}
            </button>
          </form>
          <form onSubmit={(event) => submit(event, "rejected")} noValidate>
            <button
              className="button button-secondary"
              type="submit"
              disabled={pending !== null || reason.trim().length < 3}
            >
              {pending === "rejected" ? copy.saving : copy.reject}
            </button>
            <p className="form-note">{evidence.late ? copy.lateBody : copy.rejectHint}</p>
          </form>
        </div>
      ) : null}
      {reviewed ? (
        <p className="muted">
          {evidence.late ? copy.exceptionClosed : copy.decision}:{" "}
          {evidence.review
            ? decisionLabels[evidence.review.decision]
            : ""}
        </p>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {status ? <p className="form-success" role="status">{status}</p> : null}
    </div>
  );
}
