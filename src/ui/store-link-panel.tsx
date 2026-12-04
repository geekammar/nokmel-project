"use client";

import { useRef, useState } from "react";
import type { ChannelCopy } from "@/i18n/channel";

type CopyFeedback = "idle" | "copied" | "failed";

export function StoreLinkPanel({ link, copy }: { link: string; copy: ChannelCopy }) {
  const [feedback, setFeedback] = useState<CopyFeedback>("idle");
  const input = useRef<HTMLInputElement>(null);

  async function copyLink() {
    setFeedback("idle");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(link);
      setFeedback("copied");
    } catch {
      // The field is always present; on failure move focus and select it so the
      // merchant can copy manually without hunting for the link.
      setFeedback("failed");
      input.current?.focus();
      input.current?.select();
    }
  }

  return (
    <div className="link-panel store-link-panel">
      <h3>{copy.storeLinkTitle}</h3>
      <p className="form-note">{copy.storeLinkHint}</p>
      <div className="field">
        <label htmlFor="storefront-buyer-link">{copy.storeLinkLabel}</label>
        <input
          id="storefront-buyer-link"
          ref={input}
          type="url"
          dir="ltr"
          readOnly
          spellCheck={false}
          value={link}
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <button className="button" type="button" onClick={copyLink}>
        {copy.copyStoreLink}
      </button>
      {feedback !== "idle" ? (
        <p
          className={feedback === "copied" ? "form-success" : "form-error"}
          role="status"
          aria-live="polite"
        >
          {feedback === "copied" ? copy.linkCopied : copy.linkCopyFailed}
        </p>
      ) : null}
    </div>
  );
}
