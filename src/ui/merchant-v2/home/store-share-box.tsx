"use client";

import { useState } from "react";
import { MerchantButton } from "../components/button";
import { MerchantIcon } from "../components/icons";
import styles from "./home-view.module.css";

export function StoreShareBox({
  locale,
  storeName,
  buyerLink,
}: {
  locale: "ar" | "en";
  storeName: string;
  buyerLink: string;
}) {
  const ar = locale === "ar";
  const [feedback, setFeedback] = useState<string | null>(null);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(buyerLink);
      setFeedback(ar ? "تم نسخ الرابط" : "Link copied");
    } catch {
      setFeedback(ar ? "تعذر نسخ الرابط تلقائيًا. يمكنك نسخه من الحقل أعلاه." : "Could not copy automatically. Copy the link shown above.");
    }
  }

  async function shareLink() {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: storeName, url: buyerLink });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    await copyLink();
  }

  return (
    <div className={styles.shareBox} data-merchant-v2="share-box">
      <div className={styles.shareLinkRow}>
        <span className={styles.shareUrl} dir="ltr" title={buyerLink}>
          {buyerLink}
        </span>
        <span className={styles.shareVerifiedIcon} aria-hidden="true">
          <MerchantIcon name="checkCircle" size={18} />
        </span>
      </div>
      <div className={styles.ctaStack}>
        <MerchantButton variant="primary" fullWidth onClick={() => void shareLink()}>
          <MerchantIcon name="share" size={18} />
          <span>{ar ? "مشاركة رابط المتجر" : "Share store link"}</span>
        </MerchantButton>
        <MerchantButton variant="secondary" fullWidth compact onClick={() => void copyLink()}>
          <MerchantIcon name="copy" size={18} />
          <span>{ar ? "نسخ الرابط" : "Copy link"}</span>
        </MerchantButton>
      </div>
      {feedback ? (
        <p role="status" className={styles.shareFeedback}>
          {feedback}
        </p>
      ) : null}
    </div>
  );
}
