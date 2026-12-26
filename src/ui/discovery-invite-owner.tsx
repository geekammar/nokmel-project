"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

type Result = { store: { id: string }; inviteUrl: string | null; verificationCode: string | null; replayed: boolean };
export function DiscoveryInviteOwner({ locale, csrf, errors }: { locale: "ar" | "en"; csrf: string; errors: IdentityCopy["errors"] }) {
  const ar = locale === "ar", router = useRouter();
  const [email, setEmail] = useState(""), [key, setKey] = useState(()=>crypto.randomUUID());
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [result, setResult] = useState<Result|null>(null);
  const trigger = useRef<HTMLButtonElement>(null), stepUp = useFounderStepUp(trigger);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || result) return;
    setPending(true); setError(""); stepUp.reset();
    try {
      setResult(await postJson<Result>("/api/admin/stores", { intent:"invite-owner", email, operationKey:key, locale }, {csrf}));
      router.refresh();
    } catch(e) {
      if (!stepUp.handleError(e)) setError(errorMessage(errors,e instanceof Error?e.message:"internal"));
    } finally {setPending(false);}
  }
  return <div className="admin-stack">
    <form className="form-card" onSubmit={submit}>
      <h2>{ar?"دعوة تاجر":"Invite a merchant"}</h2>
      <p>{ar?"أرسل الدعوة، والتاجر يختار اسم متجره ويكمل الإعداد بنفسه.":"Invite the merchant to name and set up their own store."}</p>
      <label htmlFor="discovery-invite-email">{ar?"البريد الإلكتروني":"Email"}</label>
      <input id="discovery-invite-email" type="email" required dir="ltr" value={email} disabled={pending||!!result} onChange={event=>setEmail(event.target.value)} />
      {error&&<p role="alert" className="form-error">{error}</p>}
      {!result&&<button ref={trigger} type="submit" className="button" disabled={pending}>{ar?"إنشاء الدعوة":"Create invitation"}</button>}
      {result&&<div className="field">
        {result.inviteUrl && result.verificationCode ? <>
          <label htmlFor="discovery-invite-link">{ar?"رابط الدعوة":"Invitation link"}</label>
          <input id="discovery-invite-link" dir="ltr" readOnly value={result.inviteUrl} onFocus={event=>event.target.select()} />
          <label htmlFor="discovery-invite-code">{ar?"رمز تحقق المستلم":"Recipient verification code"}</label>
          <input id="discovery-invite-code" dir="ltr" readOnly value={result.verificationCode} onFocus={event=>event.target.select()} />
          <p>{ar?"شارك الرابط والرمز مع التاجر بشكل خاص. لا تحتاج إلى أي موافقة أخرى.":"Share the link and code privately. No further approval is required."}</p>
        </>:<a href={`/${locale}/admin/stores/${result.store.id}`}>{ar?"الدعوة موجودة؛ افتح المتجر لإعادة إصدارها عند الحاجة.":"Invitation already exists; open the store to reissue if needed."}</a>}
        <button type="button" className="button button-secondary" onClick={()=>{setResult(null);setEmail("");setKey(crypto.randomUUID());}}>{ar?"دعوة أخرى":"Another invitation"}</button>
      </div>}
    </form>
    {stepUp.required&&<FounderStepUp locale={locale} csrf={csrf} errors={errors} onVerified={stepUp.verified} onCancel={stepUp.cancelled}/>}
    {stepUp.notice&&<FounderStepUpNotice locale={locale} notice={stepUp.notice}/>}
  </div>;
}
