"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

type Result = { store: { id: string }; inviteUrl: string | null; replayed: boolean };
export function DiscoveryInviteOwner({ locale, csrf, errors }: { locale: "ar" | "en"; csrf: string; errors: IdentityCopy["errors"] }) {
  const ar = locale === "ar", router = useRouter();
  const [key, setKey] = useState(()=>crypto.randomUUID());
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [result, setResult] = useState<Result|null>(null);
  const trigger = useRef<HTMLButtonElement>(null), stepUp = useFounderStepUp(trigger);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || result) return;
    setPending(true); setError(""); stepUp.reset();
    try {
      setResult(await postJson<Result>("/api/admin/stores", { intent:"invite-owner", operationKey:key, locale }, {csrf}));
      router.refresh();
    } catch(e) {
      if (!stepUp.handleError(e)) setError(errorMessage(errors,e instanceof Error?e.message:"internal"));
    } finally {setPending(false);}
  }
  return <div className="admin-stack">
    <form className="form-card" onSubmit={submit}>
      <h2>{ar?"دعوة تاجر":"Invite a merchant"}</h2>
      <p>{ar?"أرسل الدعوة، والتاجر يختار اسم متجره ويكمل الإعداد بنفسه.":"Invite the merchant to name and set up their own store."}</p>
      {error&&<p role="alert" className="form-error">{error}</p>}
      {!result&&<button ref={trigger} type="submit" className="button" disabled={pending}>{ar?"إنشاء الدعوة":"Create invitation"}</button>}
      {result&&<div className="field">
        {result.inviteUrl ? <>
          <label htmlFor="discovery-invite-link">{ar?"رابط الدعوة":"Invitation link"}</label>
          <input id="discovery-invite-link" dir="ltr" readOnly value={result.inviteUrl} onFocus={event=>event.target.select()} />
          <p>{ar?"شارك الرابط مع التاجر بشكل خاص؛ يُستخدم مرة واحدة ويختار التاجر بريده بنفسه.":"Share the single-use link privately. The merchant chooses their own email."}</p>
        </>:<a href={`/${locale}/admin/stores/${result.store.id}`}>{ar?"الدعوة موجودة؛ افتح المتجر لإعادة إصدارها عند الحاجة.":"Invitation already exists; open the store to reissue if needed."}</a>}
        <button type="button" className="button button-secondary" onClick={()=>{setResult(null);setKey(crypto.randomUUID());}}>{ar?"دعوة أخرى":"Another invitation"}</button>
      </div>}
    </form>
    {stepUp.required&&<FounderStepUp locale={locale} csrf={csrf} errors={errors} onVerified={stepUp.verified} onCancel={stepUp.cancelled}/>}
    {stepUp.notice&&<FounderStepUpNotice locale={locale} notice={stepUp.notice}/>}
  </div>;
}
