"use client";

import { useRef, useState } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import { postJson } from "./api";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";

type Mode = "plan-issue" | "issue" | "plan-revoke" | "revoke";
type Input = { request: { v: 1; mode: Mode; challenge: string; manifest: Record<string,string|number>; planDigest: string|null }; confirmation: string };
type Receipt = { v: 1; issuedAt: number; expiresAt: number; signature: string };
const hex = /^[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const common = ["id","store_id","service_id","release_sha","current_sha"];
const issue = ["owner_id","approved_by","sku_id","zone_id","unit_price_minor","shipping_fee_minor","approved_at","expires_at",
  "owner_telegram_id","buyer_telegram_id","enrollment_operation_id"];
const object = (x:unknown):x is Record<string,unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const keys = (x:Record<string,unknown>, fields:string[]) => Object.keys(x).length === fields.length && fields.every(f=>Object.hasOwn(x,f));
const modes = ["plan-issue","issue","plan-revoke","revoke"];

// Display only the bounded operation schema. Never print arbitrary file contents,
// parse errors, attachment names or browser credentials on a bad upload.
function parseFile(raw:unknown, storeId:string):Input|null {
  if (!object(raw) || !keys(raw,["request","confirmation"]) || !object(raw.request) || typeof raw.confirmation!=="string") return null;
  const r=raw.request;
  if (!keys(r,["v","mode","challenge","manifest","planDigest"]) || r.v!==1 || typeof r.mode!=="string" || !modes.includes(r.mode)
    || typeof r.challenge!=="string" || !hex.test(r.challenge) || !object(r.manifest)) return null;
  const planning=r.mode.startsWith("plan-"), m=r.manifest;
  if (planning ? r.planDigest!==null : typeof r.planDigest!=="string" || !hex.test(r.planDigest)) return null;
  if (!keys(m,r.mode.endsWith("issue")?[...common,...issue]:common) || m.store_id!==storeId ||
      m.service_id!=="srv-dcj6akuc6qcc73af6skg" || !sha.test(String(m.release_sha)) || !sha.test(String(m.current_sha))) return null;
  for (const [k,v] of Object.entries(m)) {
    if (k==="unit_price_minor" || k==="shipping_fee_minor") { if (typeof v!=="number" || !Number.isSafeInteger(v) || v<0) return null; }
    else if (typeof v!=="string" || v.length>80) return null;
    else if ((k==="id" || k==="approved_by" || k.endsWith("_id")) && !k.endsWith("_telegram_id") && k!=="service_id" && !uuid.test(v)) return null;
    else if (k.endsWith("_telegram_id") && !/^[1-9][0-9]{0,15}$/.test(v)) return null;
    else if (k.endsWith("_at") && (!Number.isFinite(Date.parse(v)) || new Date(v).toISOString()!==v)) return null;
  }
  const tokens=raw.confirmation.split(" ");
  if(tokens.length!==3 || tokens[0]!==r.mode.toUpperCase() || !hex.test(tokens[1]) || tokens[2] !== (r.planDigest??"PLAN")) return null;
  return raw as unknown as Input; // Server independently validates and recalculates the exact phrase.
}

export function FounderCodOperator({storeId,locale,csrf,errors}: {
  storeId:string; locale:"ar"|"en"; csrf:string; errors:IdentityCopy["errors"];
}) {
  const ar=locale==="ar";
  const trigger=useRef<HTMLButtonElement>(null);
  const serial=useRef(0);
  const stepUp=useFounderStepUp(trigger);
  const [file,setFile]=useState<Input|null>(null);
  const [typed,setTyped]=useState("");
  const [err,setErr]=useState("");
  const [busy,setBusy]=useState(false);
  const [receipt,setReceipt]=useState<Receipt|null>(null);
  const rejected=ar?"الملف أو التأكيد غير مطابق. لم يصدر اعتماد.":"Invalid request or confirmation. No receipt issued.";
  async function open(f?:File) {
    const generation=++serial.current;
    setFile(null);setReceipt(null);setTyped("");setErr("");stepUp.reset();
    if(!f)return;
    try {
      if(f.size>6144)throw new Error();
      const parsed=parseFile(JSON.parse(await f.text()),storeId);
      if(!parsed)throw new Error();
      if(generation===serial.current)setFile(parsed);
    } catch {if(generation===serial.current)setErr(rejected);}
  }
  async function submit() {
    if(!file||busy||receipt||typed!==file.confirmation)return;
    setBusy(true);setErr("");
    try {
      const r=await postJson<Receipt>(`/api/admin/stores/${storeId}/cod-operator-attestation`,
        {request:file.request,confirmation:typed},{csrf});
      if(r.v!==1 || !Number.isSafeInteger(r.issuedAt) || !Number.isSafeInteger(r.expiresAt) || typeof r.signature!=="string") throw new Error();
      setReceipt(r);setTyped("");
    } catch (e) { if(!stepUp.handleError(e)) setErr(ar?"تعذر إصدار الإيصال. لا تعد الإرسال تلقائيًا.":"No receipt received. Do not retry automatically."); }
    finally {setBusy(false);}
  }
  function save() {
    if(!receipt)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(receipt)],{type:"application/json"}));
    const a=document.createElement("a"); a.href=url; a.download="cod-operator-receipt.json";
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <section>
    <p>{ar?"اختر ملف الطلب من المُشغِّل الموثوق فقط، وراجع العملية والمستهدف والقيم. التوقيع لا ينفذ عملية قاعدة البيانات.":"Open only a request from your trusted operator. Review its operation, target and values. Signing does not execute it in the database."}</p>
    <label>{ar?"ملف طلب الاعتماد":"Approval request file"} <input type="file" accept=".json,application/json" disabled={busy}
      onChange={e=>void open(e.currentTarget.files?.[0])}/></label>
    {file&&<section aria-label={ar?"تفاصيل الطلب":"Request details"}>
      <h2>{ar?"العملية":"Operation"}: <bdi>{file.request.mode}</bdi></h2>
      <dl><dt>{ar?"تحدي الجلسة":"Session challenge"}</dt><dd><code dir="ltr">{file.request.challenge}</code></dd>
        {Object.entries(file.request.manifest).map(([k,v])=><div key={k}><dt><bdi>{k}</bdi></dt><dd><code dir="ltr">{String(v)}</code></dd></div>)}
        <dt>{ar?"بصمة خطة قاعدة البيانات":"Database plan digest"}</dt><dd><code dir="ltr">{file.request.planDigest??(ar?"لا توجد؛ طلب تخطيط":"None; planning request")}</code></dd>
      </dl>
      <p>{ar?"قارن العبارة بما في شاشة المُشغِّل ثم اكتبها للتأكيد.":"Compare this phrase with your operator screen, then enter it to confirm."}</p>
      <pre dir="ltr">{file.confirmation}</pre>
      <label>{ar?"عبارة التأكيد":"Confirmation phrase"} <input dir="ltr" autoComplete="off" spellCheck={false}
        value={typed} disabled={busy||!!receipt} onChange={e=>setTyped(e.currentTarget.value)}/></label>
      <button ref={trigger} type="button" disabled={busy||!!receipt||stepUp.required||typed!==file.confirmation}
        onClick={()=>void submit()}>{ar?"أوافق وأوقّع هذا الطلب فقط":"Approve and sign this request only"}</button>
    </section>}
    {stepUp.required && <FounderStepUp csrf={csrf} locale={locale} errors={errors} onVerified={stepUp.verified} onCancel={stepUp.cancelled}/>}
    {stepUp.notice && <FounderStepUpNotice locale={locale} notice={stepUp.notice}/>}
    {err && <p role="alert">{err}</p>}
    {receipt && <div><p role="status">{ar?"تم التوقيع. انقل الإيصال إلى المُشغِّل المعتمد فقط.":"Signed. Transfer the receipt only to the approved operator."}</p>
      <button type="button" onClick={save}>{ar?"تنزيل الإيصال الخاص":"Download private receipt"}</button></div>}
  </section>;
}
