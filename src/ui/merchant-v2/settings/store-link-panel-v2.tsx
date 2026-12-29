"use client";

import { useRef, useState } from "react";
import type { ChannelCopy } from "@/i18n/channel";
import { MerchantButton, MerchantNotice } from "../index";
import styles from "./settings.module.css";

type CopyFeedback = "idle" | "copied" | "failed";

export function StoreLinkPanelV2({ link, copy }: { link: string; copy: ChannelCopy }) {
  const [feedback, setFeedback] = useState<CopyFeedback>("idle");
  const input = useRef<HTMLInputElement>(null);

  async function copyLink() {
    setFeedback("idle");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(link);
      setFeedback("copied");
    } catch {
      setFeedback("failed");
      input.current?.focus();
      input.current?.select();
    }
  }

  return (
    <div className={`link-panel store-link-panel ${styles.linkPanel}`} data-merchant-v2="settings-share-panel">
      <h3 className={styles.sectionTitle}>{copy.storeLinkTitle}</h3>
      <p className={styles.noteText}>{copy.storeLinkHint}</p>
      <div className={styles.field}>
        <label className={styles.fieldLabel} htmlFor="storefront-buyer-link">
          {copy.storeLinkLabel}
        </label>
        <input
          id="storefront-buyer-link"
          ref={input}
          className={styles.input}
          type="url"
          dir="ltr"
          readOnly
          spellCheck={false}
          value={link}
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <div className={styles.actionRow}>
        <MerchantButton variant="primary" onClick={copyLink} data-merchant-v2="settings-copy-link">
          {copy.copyStoreLink}
        </MerchantButton>
      </div>
      {feedback !== "idle" ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone={feedback === "copied" ? "success" : "error"}
          role="status"
          aria-live="polite"
        >
          {feedback === "copied" ? copy.linkCopied : copy.linkCopyFailed}
        </MerchantNotice>
      ) : null}
    </div>
  );
}
