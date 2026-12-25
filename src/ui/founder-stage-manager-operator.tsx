"use client";

import { useState } from "react";
import { postJson } from "./api";
import { FounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

type Plan={status:"planned";mode:"register"|"cleanup";purpose:"storefront"|"merchant";username:string;
  botId:string;sha:string;url:string;expiresAt:string;windowEnd:string;digest:string;nonce:string;confirmation:string};
export function FounderStageManagerOperator({storeId,mode,locale,csrf,errors}:{
  storeId:string;mode:"register"|"cleanup";locale:"ar"|"en";csrf:string;errors:IdentityCopy["errors"];
}) {
  const ar=locale==="ar", [plan,setPlan]=useState<Plan|null>(null),[confirmation,setConfirmation]=useState("");
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[mfa,setMfa]=useState(false);
  const endpoint="/api/admin/stores/"+storeId+"/telegram-operator";
  async function submit(purpose:Plan["purpose"],action:"preflight"|"plan"|"apply") {
    if(busy) return;
    const previous=plan;
    setPlan(null);setConfirmation("");setBusy(true);setNotice("");setMfa(false);
    try {
      if(action==="apply" && (!previous || previous.purpose!==purpose || previous.mode!==mode ||
          confirmation!==previous.confirmation)) return;
      const details=action==="apply" && previous ? {nonce:previous.nonce,digest:previous.digest,confirmation} : {};
      const result=await postJson<Plan|{status:"observed"|"verified";webhook:"expected"|"unset";pending:number}>(
        endpoint,{action,mode,purpose,...details},{csrf});
      if(result.status==="planned") setPlan(result);
      else setNotice((ar?"قراءة Telegram: ":"Provider readback: ")+result.webhook+" · "+result.status+" · "+result.pending);
    } catch(e) {
      const code=e && typeof e==="object" && "code" in e ? e.code : null;
      if(code==="mfa_step_up_required") setMfa(true);
      setNotice(ar?"توقف. افحص حالة المدير قبل أي قرار؛ لا تعد الإرسال تلقائيًا.":"Stopped. Inspect the manager before deciding; do not repeat a write.");
    } finally {setBusy(false);}
  }
  return <section className="panel" aria-labelledby="stage-telegram-ops"><h2 id="stage-telegram-ops">
    {ar?"عمليات مديري Telegram على Staging":"Staging Telegram manager operations"}
  </h2><p>{mode==="register"?(ar?"نافذة تسجيل معتمدة":"Approved registration window"):(ar?"تنظيف فقط؛ الاستقبال مغلق":"Cleanup only; ingress disabled")}</p>
  {(["storefront","merchant"] as const).map(p=><div key={p}><h3>{p==="storefront"?"@Nokmelxyz_bot":"@Nokmelnotif_bot"}</h3>
    <button type="button" disabled={busy} onClick={()=>void submit(p,"preflight")}>{ar?"افحص فقط":"Inspect only"}</button>
    <button type="button" disabled={busy} onClick={()=>void submit(p,"plan")}>{ar?"جهّز خطة دون تنفيذ":"Prepare without applying"}</button>
  </div>)}
  {plan&&<div><p>{ar?"راجع العملية والهدف والنسخة وانتهاء الموافقة:":"Review operation, target, release and approval expiry:"}</p>
    <p dir="ltr">{plan.mode} · @{plan.username} ({plan.botId})<br/>{plan.url}<br/>{plan.sha}<br/>{plan.expiresAt} · {plan.windowEnd}<br/>{plan.digest}</p>
    <label>{ar?"اكتب للتأكيد: ":"Type to confirm: "}<bdi>{plan.confirmation}</bdi>
      <input value={confirmation} autoComplete="off" spellCheck={false} onChange={e=>setConfirmation(e.target.value)}/></label>
    <button type="button" disabled={busy||confirmation!==plan.confirmation} onClick={()=>void submit(plan.purpose,"apply")}>{ar?"اعتمد ونفّذ هذه العملية فقط":"Approve and execute this operation only"}</button>
    <button type="button" onClick={()=>{setPlan(null);setConfirmation("");}}>{ar?"إلغاء":"Cancel"}</button>
  </div>}
  {mfa&&<FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={()=>{setMfa(false);setNotice(ar?"أعد اختيار الإجراء؛ لم تُنفّذ عملية.":"Select the operation again; no automatic replay.");}} onCancel={()=>setMfa(false)}/>}
  {notice&&<p role="status">{notice}</p>}</section>;
}
