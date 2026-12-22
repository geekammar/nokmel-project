"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { postJson } from "./api";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

type Enrollment = { status: "active" | "revoked"; ownerId: string; telegramUserId: string | null } | null;

export function FounderManagedBotEnrollment({ storeId, locale, csrf, enrollment, errors }: {
  storeId: string;
  locale: "ar" | "en";
  csrf: string;
  enrollment: Enrollment;
  errors: IdentityCopy["errors"];
}) {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const stepUp = useFounderStepUp(trigger);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [command, setCommand] = useState<"approve" | "revoke" | "restore" | null>(null);
  const ar = locale === "ar";
  const title = ar ? "بوتات تيليجرام المُدارة" : "Managed Telegram bots";
  const status = enrollment?.status === "active" ? (ar ? "مصرح" : "Approved")
    : enrollment?.status === "revoked" ? (ar ? "ملغى" : "Revoked") : (ar ? "غير مصرح" : "Not approved");
  const submit = async (next: "approve" | "revoke" | "restore") => {
    setPending(true); setError(null); setCommand(null); stepUp.reset();
    try {
      await postJson(`/api/admin/stores/${storeId}/managed-bots`, { command: next, operationKey: crypto.randomUUID() }, { csrf });
      router.refresh();
    } catch (caught) {
      if (stepUp.handleError(caught)) { setCommand(next); return; }
      setError(caught instanceof Error ? caught.message : (ar ? "تعذر تحديث الحالة" : "Could not update enrollment"));
    } finally { setPending(false); }
  };
  return <section className="panel" aria-labelledby="managed-bot-enrollment-title">
    <div className="section-heading-inline">
      <div><h2 id="managed-bot-enrollment-title">{title}</h2><p className="muted">{ar ? "صلاحية محددة بالمتجر والمالك الحالي وتتطلب MFA حديثة." : "Store-scoped authorization bound to the current owner; fresh MFA is required."}</p></div>
      <span className={`badge ${enrollment?.status === "active" ? "badge-tone-success" : "badge-tone-warning"}`}>{status}</span>
    </div>
    {enrollment?.telegramUserId ? <p className="form-note">{ar ? "هوية تيليجرام موثقة: " : "Verified Telegram identity: "}{enrollment.telegramUserId}</p> : null}
    <div className="founder-control-action">
      {!enrollment ? <button ref={trigger} className="button button-primary" disabled={pending} onClick={() => void submit("approve")}>{ar ? "اعتماد المتجر" : "Approve store"}</button> : null}
      {enrollment?.status === "active" ? <button ref={trigger} className="button button-secondary" disabled={pending} onClick={() => void submit("revoke")}>{ar ? "إلغاء الاعتماد" : "Revoke eligibility"}</button> : null}
      {enrollment?.status === "revoked" ? <button ref={trigger} className="button button-primary" disabled={pending} onClick={() => void submit("restore")}>{ar ? "استعادة الاعتماد" : "Restore eligibility"}</button> : null}
    </div>
    {command && stepUp.required ? <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={() => void submit(command)} onCancel={() => setCommand(null)} /> : null}
    {stepUp.notice ? <FounderStepUpNotice locale={locale} notice={stepUp.notice} /> : null}
    {error ? <p className="form-error" role="alert">{error}</p> : null}
  </section>;
}
