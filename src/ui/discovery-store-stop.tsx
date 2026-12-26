"use client";
import { useRef,useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";
import type { FounderStoreControlValue } from "./founder-store-control";
export function DiscoveryStoreStop({store,locale,csrf,errors}:{store:FounderStoreControlValue;locale:"ar"|"en";csrf:string;errors:IdentityCopy["errors"]}){
  const ar=locale==="ar",router=useRouter(),restore=store.lifecycleStatus==="suspended";
  const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[done,setDone]=useState(false);
  const [key]=useState(()=>crypto.randomUUID());
  const trigger=useRef<HTMLButtonElement>(null),stepUp=useFounderStepUp(trigger);
  async function apply(){
    if(busy||done||!confirm)return;
    setBusy(true);setError("");stepUp.reset();
    try{
      await postJson(`/api/admin/stores/${store.storeId}/control`,{command:restore?"restore":"suspend",expectedRevision:store.orderIntakeRevision,operationKey:key},{csrf});
      setDone(true);router.refresh();
    }catch(e){if(!stepUp.handleError(e))setError(errorMessage(errors,e instanceof Error?e.message:"internal"));}
    finally{setBusy(false);}
  }
  const label=restore?(ar?"إعادة إتاحة المتجر":"Restore store access"):(ar?"إيقاف المتجر بالكامل":"Suspend store");
  return <section className="panel"><h2>{ar?"إدارة المتجر":"Store access"}</h2>
    {!confirm&&!done&&<button className="button button-secondary" type="button" onClick={()=>setConfirm(true)}>{label}</button>}
    {confirm&&!done&&<>
      <p>{restore?(ar?"يعود المتجر إلى الإعداد؛ يمكن للمالك تشغيله بعد استكمال جاهزيته.":"Returns to setup; the owner can launch when ready."):(ar?"يتوقف البيع وتُمنع كتابة بيانات المتجر وربط بوتاته. لا تُحذف البيانات.":"Stops sales and blocks merchant writes and managed bot access. No data is deleted.")}</p>
      <button ref={trigger} className="button" type="button" disabled={busy} onClick={()=>void apply()}>{label}</button>
      <button className="button button-secondary" type="button" disabled={busy} onClick={()=>{setConfirm(false);stepUp.reset();}}>{ar?"إلغاء":"Cancel"}</button>
    </>}
    {done&&<p role="status">{ar?"تم تحديث الحالة.":"Store access updated."}</p>}
    {error&&<p role="alert" className="form-error">{error}</p>}
    {stepUp.required&&<FounderStepUp locale={locale} csrf={csrf} errors={errors} onVerified={stepUp.verified} onCancel={stepUp.cancelled}/>}
    {stepUp.notice&&<FounderStepUpNotice locale={locale} notice={stepUp.notice}/>}
  </section>;
}
