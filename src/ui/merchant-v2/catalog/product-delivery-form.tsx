"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { postJson, ApiClientError } from "@/ui/api";
import { DELIVERY_FILE_MAX_BYTES, DELIVERY_MESSAGE_MAX_LENGTH, DELIVERY_URL_MAX_LENGTH, type ProductDeliverySettings } from "@/shared/product-delivery";
import { MerchantButton, MerchantCard } from "@/ui/merchant-v2";
import styles from "./catalog.module.css";

const copy = {
  ar: {
    title: "التسليم التلقائي", enabled: "تسليم رقمي", manual: "التسليم المعتاد",
    notice: "يمكن تجهيز المحتوى الآن. لن يكون المنتج متاحًا للشراء حتى اكتمال وسيلة الدفع الرقمية المدعومة.",
    message: "رسالة التسليم (مطلوبة)", url: "رابط (اختياري)", file: "ملف PDF (اختياري، حتى 2 MB)",
    remove: "إزالة الملف الحالي", save: "حفظ إعدادات التسليم", saved: "تم الحفظ", saving: "جارٍ الحفظ…",
    invalid: "تحقق من الرسالة والرابط (HTTPS) وحجم الملف؛ الحد الإجمالي للمتجر 10 MB.",
    stale: "تغيّرت الإعدادات. أعد تحميل الصفحة قبل التعديل.",
    error: "تعذّر تأكيد الحفظ. أعد تحميل الصفحة للتحقق من الحالة قبل المحاولة مجددًا.",
  },
  en: {
    title: "Automatic delivery", enabled: "Digital delivery", manual: "Standard fulfillment",
    notice: "You can prepare content now. This product cannot be purchased until a supported digital payment method is available.",
    message: "Delivery message (required)", url: "Link (optional)", file: "PDF file (optional, up to 2 MB)",
    remove: "Remove current file", save: "Save delivery settings", saved: "Saved", saving: "Saving…",
    invalid: "Check the message, HTTPS link and file size; the store total is limited to 10 MB.",
    stale: "Settings have changed. Reload before editing.",
    error: "Unable to confirm save. Reload to verify the current settings before trying again.",
  },
};

export function ProductDeliveryForm({ initial, storeId, productId, locale, csrf, disabled, draft, completing = false }: {
  draft: boolean;
  completing?: boolean;
  initial: ProductDeliverySettings; storeId: string; productId: string; locale: "ar" | "en"; csrf: string; disabled: boolean;
}) {
  const c = copy[locale];
  const router = useRouter();
  const [current, setCurrent] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [message, setMessage] = useState(initial.message);
  const [url, setUrl] = useState(initial.url ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [remove, setRemove] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [reloadRequired, setReloadRequired] = useState(false);

  const section = useRef<HTMLDetailsElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const node = section.current;
    if (!node) return;
    const show = () => {
      node.open = true;
      setMissing(!messageField.current?.value.trim());
      requestAnimationFrame(() => {
        messageField.current?.focus();
        node.scrollIntoView({ block: "center" });
      });
    };
    node.addEventListener("delivery-required", show);
    return () => node.removeEventListener("delivery-required", show);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled || reloadRequired) return;
    setFeedback(null);
    if (enabled && !message.trim()) {
      setMissing(true);
      messageField.current?.focus();
      return;
    }
    if (enabled && file && (file.size > DELIVERY_FILE_MAX_BYTES || !file.name.toLowerCase().endsWith(".pdf"))) {
      setFeedback({ text: c.invalid, error: true });
      return;
    }
    setBusy(true);
    try {
      let attachment = {};
      if (enabled && file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        attachment = { fileName: file.name, fileBase64: btoa(binary) };
      }
      const body = enabled ? {
        enabled, expectedRevision: current.revision, message, url: url.trim(),
        fileAction: file ? "replace" : remove ? "remove" : "keep", ...attachment,
      } : { enabled, expectedRevision: current.revision };
      const result = await postJson<{ settings: ProductDeliverySettings }>(
        `/api/stores/${storeId}/products/${productId}/delivery`, body, { csrf, timeoutMs: 30000 },
      );
      setCurrent(result.settings);
      setEnabled(result.settings.enabled);
      setMessage(result.settings.message);
      setUrl(result.settings.url ?? "");
      setFile(null);
      setRemove(false);
      setFileKey((key) => key + 1);
      setFeedback({ text: c.saved, error: false });
      router.refresh();
    } catch (error) {
      const code = error instanceof ApiClientError ? error.code : "";
      setFeedback({ text: code === "invalid_input" ? c.invalid : code === "stale_revision" ? c.stale : c.error, error: true });
      if (code !== "invalid_input") setReloadRequired(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <MerchantCard>
      <details className={styles.delivery} id="delivery" data-saved-revision={initial.revision} ref={section} open={completing}>
        <summary style={{ cursor: "pointer", paddingBlock: 12, fontWeight: 600 }}>
          {c.title}{enabled && !current.message.trim() ? (locale === "ar" ? " · مطلوب قبل النشر" : " · Required before publishing") : ""}
        </summary>
        <form className={styles.compactStack} onSubmit={submit}>
        <fieldset className={styles.fieldsetReset} disabled={busy || disabled || reloadRequired}>
          <div className={styles.compactStack}>
            <select aria-label={c.title} className={styles.fieldControl} value={enabled ? "digital" : "standard"} onChange={(event) => setEnabled(event.target.value === "digital")}>
              <option value="standard">{c.manual}</option>
              <option value="digital">{c.enabled}</option>
            </select>
            {enabled && <>
              <p className={styles.fieldHint}>{c.notice}</p>
              <label className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>{c.message} *</span>
                <textarea ref={messageField} aria-invalid={missing || undefined} onInvalid={() => setMissing(true)} className={styles.fieldControl} required rows={4} maxLength={DELIVERY_MESSAGE_MAX_LENGTH} value={message} onChange={(event) => { setMessage(event.target.value); setMissing(false); }} />
                {missing && <span role="alert" className={styles.fieldError}>{locale === "ar" ? "اكتب ما سيصل للطلاب بعد تأكيد الدفع." : "Enter the message buyers receive after payment."}</span>}
              </label>
              <label className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>{c.url}</span>
                <input className={styles.fieldControl} type="url" dir="ltr" maxLength={DELIVERY_URL_MAX_LENGTH} value={url} onChange={(event) => setUrl(event.target.value)} />
              </label>
              <label className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>{c.file}</span>
                <input key={fileKey} className={styles.fieldControl} type="file" accept=".pdf,application/pdf" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setRemove(false); }} />
              </label>
              {current.fileName && !file && <>
                <p className={styles.fieldHint}><bdi>{current.fileName}</bdi></p>
                <label><input type="checkbox" checked={remove} onChange={(event) => setRemove(event.target.checked)} /> {c.remove}</label>
              </>}
            </>}
            <MerchantButton type="submit" disabled={busy || disabled || reloadRequired}>{busy ? c.saving : c.save}</MerchantButton>
          </div>
        </fieldset>
        {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? styles.fieldError : styles.fieldHint}>{feedback.text}</p>}
        {feedback && !feedback.error && enabled && draft && (
          <button className="button button-secondary" type="button" onClick={() => {
            const target = document.querySelector<HTMLElement>('[data-merchant-v2="m20-publish-button"]');
            target?.scrollIntoView({ block: "center" });
            target?.focus();
          }}>{locale === "ar" ? "انتقل إلى زر النشر" : "Go to publish button"}</button>
        )}
        </form>
      </details>
    </MerchantCard>
  );
}
