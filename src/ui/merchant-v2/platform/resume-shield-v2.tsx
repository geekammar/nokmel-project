"use client";

import type { Locale } from "@/i18n/locale";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import { MerchantButton } from "../components/button";
import { MerchantCard } from "../components/card";
import { MerchantIcon } from "../components/icons";
import styles from "./platform.module.css";

export type ResumeState = "ready" | "checking" | "offline" | "unverified";

/**
 * M86 — Privacy shield displayed while the mounted workspace is synchronously
 * masked and inert during background/BFCache/reconnect session verification.
 * Reveals zero store, order, account, or message details before HEAD verification.
 */
export function ResumeShieldV2({
  locale,
  state,
  online,
  onRetry,
}: {
  locale: Locale;
  state: Exclude<ResumeState, "ready">;
  online: boolean;
  onRetry: () => void;
}) {
  const copy = merchantV2PlatformCopy[locale].resume;
  const title =
    state === "checking"
      ? copy.checkingTitle
      : state === "offline"
        ? copy.offlineTitle
        : copy.unverifiedTitle;
  const body =
    state === "checking"
      ? copy.checkingBody
      : state === "offline"
        ? copy.offlineBody
        : copy.unverifiedBody;

  return (
    <section
      role="status"
      aria-live="polite"
      data-merchant-v2-scope=""
      data-merchant-v2={`m86-resume-${state}`}
      className={styles.shield}
    >
      <MerchantCard className={styles.shieldCard}>
        <span
          className={[
            styles.shieldIcon,
            state === "checking" ? "" : styles.shieldIconWarning,
          ]
            .filter(Boolean)
            .join(" ")}
          aria-hidden="true"
        >
          <MerchantIcon
            name={state === "checking" ? "lock" : "warning"}
            size={28}
          />
        </span>
        <h2 className={styles.shieldTitle}>{title}</h2>
        <p className={styles.shieldBody}>{body}</p>
        {state !== "checking" ? (
          <MerchantButton
            type="button"
            variant="primary"
            fullWidth
            disabled={!online}
            onClick={onRetry}
            data-merchant-v2="m86-retry-access"
          >
            <MerchantIcon name="refresh" size={18} />
            <span>{copy.retry}</span>
          </MerchantButton>
        ) : null}
      </MerchantCard>
    </section>
  );
}
