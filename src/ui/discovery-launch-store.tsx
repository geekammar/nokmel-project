"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { IdentityCopy } from "@/i18n/identity";

export function DiscoveryLaunchStore({locale,storeId,csrf,errors}: {locale:"ar"|"en";storeId:string;csrf:string;errors:IdentityCopy["errors"]}) {
  const router=useRouter(),ar=locale==="ar";
  const [pending,setPending]=useState(false),[error,setError]=useState(""),[done,setDone]=useState(false);
  const [key]=useState(()=>crypto.randomUUID());
  async function launch() {
    if(pending||done)return;
    setPending(true);setError("");
    try {
      await postJson(`/api/stores/${storeId}/launch`,{operationKey:key},{csrf});setDone(true);router.refresh();
    }catch(e){setError(errorMessage(errors,e instanceof Error?e.message:"internal"));}
    finally{setPending(false);}
  }
  return <div className="panel">
    <button type="button" className="button" disabled={pending||done} onClick={()=>void launch()}>{done?(ar?"تم تشغيل المتجر":"Store launched"):(ar?"شغّل متجرك واستقبل الطلبات":"Launch your store and accept orders")}</button>
    {error&&<p role="alert" className="form-error">{error}</p>}
  </div>;
}
