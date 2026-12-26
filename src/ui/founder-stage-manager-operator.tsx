"use client";

import { useState } from "react";
import { postJson } from "./api";
import { setupDiscoveryManagers } from "./discovery-manager-setup";
import { FounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

type Plan={status:"planned";mode:"register"|"cleanup"|"child-cleanup";purpose:"storefront"|"merchant";username:string;
  pending:number;botId:string;sha:string;url:string;expiresAt:string;windowEnd:string;digest:string;nonce:string;confirmation:string};
export function FounderStageManagerOperator({storeId,mode,locale,csrf,errors,discoverySetup=false}:{
  storeId:string;mode:"register"|"cleanup"|"child-cleanup"|"status";locale:"ar"|"en";csrf:string;errors:IdentityCopy["errors"];discoverySetup?:boolean;
}) {
  const ar=locale==="ar", [plan,setPlan]=useState<Plan|null>(null),[confirmation,setConfirmation]=useState("");
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[mfa,setMfa]=useState(false);
  const endpoint="/api/admin/stores/"+storeId+"/telegram-operator";
  const simpleSetup=discoverySetup && mode==="register";
  const [verifiedManagers,setVerifiedManagers]=useState<Plan["purpose"][]>([]);
  async function setup() {
    if(busy || !simpleSetup) return;
    setBusy(true);setNotice("");setMfa(false);setVerifiedManagers([]);
    try {
      await setupDiscoveryManagers(input=>postJson(endpoint,input,{csrf}),
        purpose=>setVerifiedManagers(previous=>[...previous,purpose]));
      setNotice(ar?"تمت تهيئة مديري Telegram والتحقق منهما.":"Both Telegram managers are configured and verified.");
    } catch(e) {
      if(e && typeof e==="object" && "code" in e && e.code==="mfa_step_up_required") setMfa(true);
      setNotice(ar?"توقفت التهيئة. افحص الحالة قبل إعادة المحاولة.":"Setup stopped. Inspect status before retrying.");
    } finally {setBusy(false);}
  }
  async function submit(purpose:Plan["purpose"],action:"preflight"|"plan"|"apply") {
    if(busy || mode==="status") return;
    const previous=plan;
    setPlan(null);setConfirmation("");setBusy(true);setNotice("");setMfa(false);
    try {
      if(action==="apply" && (!previous || previous.purpose!==purpose || previous.mode!==mode ||
          confirmation!==previous.confirmation)) return;
      const details=action==="apply" && previous ? {nonce:previous.nonce,digest:previous.digest,confirmation} : {};
      const result=await postJson<Plan|{status:"observed"|"verified";webhook:"expected"|"unset";pending:number;pendingBefore?:number;pendingAfter?:number}>(
        endpoint,{action,mode,purpose,...details},{csrf});
      if(result.status==="planned") setPlan(result);
      else setNotice((ar?"قراءة Telegram: ":"Provider readback: ")+result.webhook+" · "+result.status+" · pending: "+(result.pendingBefore===undefined?result.pending:result.pendingBefore+" → "+result.pendingAfter));
    } catch(e) {
      const code=e && typeof e==="object" && "code" in e ? e.code : null;
      if(code==="mfa_step_up_required") setMfa(true);
      setNotice(ar?"توقف. افحص حالة البوت قبل أي قرار؛ لا تعد الإرسال تلقائيًا.":"Stopped. Inspect the bot before deciding; do not repeat a write.");
    } finally {setBusy(false);}
  }
  async function readStatus(purpose:Plan["purpose"]) {
    if(busy) return;
    setBusy(true);setPlan(null);setConfirmation("");setMfa(false);setNotice("");
    try {
      const r=await postJson<{disabled:boolean;operatorDisarmed:boolean;hosted:string;sha:string;username:string;last:null|{
        outcome:string;operation:string;observedAt:string;release:string;pendingAtClaim:number|null;pendingBefore:number|null;pendingAfter:number|null
      }}>(endpoint,{action:"status",purpose},{csrf});
      const recorded=r.last ? [r.last.operation,r.last.outcome,r.last.observedAt,r.last.release,
        "pending: "+(r.last.pendingBefore??r.last.pendingAtClaim??"?")+" → "+(r.last.pendingAfter??"?")].join(" · ") : (ar?"لا توجد محاولة سابقة":"No previous attempt");
      setNotice((ar?"لم نتصل بـTelegram. آخر سجل: ":"No Telegram call. Last recorded: ")+recorded+" · "+
        (ar?"الحالة الحالية: ":"Current state: ")+r.sha+" · ingress disabled="+r.disabled+" · operator disarmed="+r.operatorDisarmed+" · hosted="+r.hosted);
    } catch(e) {
      if(e && typeof e==="object" && "code" in e && e.code==="mfa_step_up_required") setMfa(true);
      setNotice(ar?"لا توجد نتيجة مؤكدة.":"No verified readback.");
    } finally { setBusy(false); }
  }
  return <section className="panel" aria-labelledby="stage-telegram-ops"><h2 id="stage-telegram-ops">
    {ar?"عمليات مديري Telegram على Staging":"Staging Telegram manager operations"}
  </h2><p>{mode==="status"?(ar?"عرض الحالة فقط":"Status only"):mode==="register"?(simpleSetup?(ar?"تهيئة للمنصة مرة واحدة؛ لا يحتاج كل متجر إلى هذا الإجراء.":"One-time platform setup; not required for each store."):(ar?"نافذة تسجيل معتمدة":"Approved registration window")) :mode==="child-cleanup"?(ar?"تنظيف Webhook البوت الفرعي المحدد فقط؛ الاستقبال مغلق":"Child webhook cleanup only; ingress disabled"):(ar?"تنظيف فقط؛ الاستقبال مغلق":"Cleanup only; ingress disabled")}</p>
  {simpleSetup&&<div>
    <button type="button" disabled={busy||verifiedManagers.length===2} onClick={()=>void setup()}>{busy?(ar?"جارٍ التحقق…":"Verifying…"):(ar?"تهيئة Telegram":"Set up Telegram")}</button>
    {verifiedManagers.length>0&&<p role="status">{ar?"تم التحقق من ":"Verified "}{verifiedManagers.length}/2</p>}
  </div>}
  {(["storefront","merchant"] as const).map(p=><div key={p}><h3>{mode==="child-cleanup"?(p==="storefront"?(ar?"بوت المتجر الفرعي":"Storefront child"):(ar?"بوت مساعد التاجر الفرعي":"Merchant assistant child")):p==="storefront"?"@Nokmelxyz_bot":"@Nokmelnotif_bot"}</h3>
    {mode!=="child-cleanup" && <button type="button" disabled={busy} onClick={()=>void readStatus(p)}>{ar?"الحالة والسجل":"Status and history"}</button>}
    {mode!=="status" && !simpleSetup && <><button type="button" disabled={busy} onClick={()=>void submit(p,"preflight")}>{ar?"افحص فقط":"Inspect only"}</button>
    <button type="button" disabled={busy} onClick={()=>void submit(p,"plan")}>{ar?"جهّز خطة دون تنفيذ":"Prepare without applying"}</button></>}
  </div>)}
  {!simpleSetup&&plan&&<div><p>{ar?"راجع العملية والهدف والنسخة وانتهاء الموافقة:":"Review operation, target, release and approval expiry:"}</p>
    <p dir="ltr">{plan.mode} · @{plan.username} ({plan.botId})<br/>{plan.url}<br/>{plan.sha}<br/>{plan.expiresAt} · {plan.windowEnd} · pending: {plan.pending} · drop pending: false<br/>{plan.digest}</p>
    <label>{ar?"اكتب للتأكيد: ":"Type to confirm: "}<bdi>{plan.confirmation}</bdi>
      <input value={confirmation} autoComplete="off" spellCheck={false} onChange={e=>setConfirmation(e.target.value)}/></label>
    <button type="button" disabled={busy||confirmation!==plan.confirmation} onClick={()=>void submit(plan.purpose,"apply")}>{ar?"اعتمد ونفّذ هذه العملية فقط":"Approve and execute this operation only"}</button>
    <button type="button" onClick={()=>{setPlan(null);setConfirmation("");}}>{ar?"إلغاء":"Cancel"}</button>
  </div>}
  {mfa&&<FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={()=>{setMfa(false);setNotice(ar?"أعد اختيار الإجراء؛ لم تُنفّذ عملية.":"Select the operation again; no automatic replay.");}} onCancel={()=>setMfa(false)}/>}
  {notice&&<p role="status">{notice}</p>}</section>;
}
