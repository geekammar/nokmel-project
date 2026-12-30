"use client";

import type { Locale } from "@/i18n/locale";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import { MerchantButton } from "../components/button";
import { MerchantIcon } from "../components/icons";
import styles from "./platform.module.css";

/**
 * M85 (Offline / Reconnecting) & M89 (Safe Update) sticky status banner.
 * Zero window.alert / window.confirm calls, zero automatic reload or retry.
 */
export function PlatformStatusBannerV2({
  locale,
  online,
  updateAvailable,
  reconnected,
  onOpenUpdate,
  onDeferUpdate,
  onDismissReconnected,
}: {
  locale: Locale;
  online: boolean;
  updateAvailable: boolean;
  reconnected: boolean;
  onOpenUpdate: () => void;
  onDeferUpdate: () => void;
  onDismissReconnected: () => void;
}) {
  const copy = merchantV2PlatformCopy[locale];

  if (online && !updateAvailable && !reconnected) return null;

  const isOffline = !online;
  const isUpdate = online && updateAvailable;

  return (
    <aside
      role="status"
      aria-live="polite"
      data-merchant-v2-scope=""
      data-merchant-v2={
        isOffline
          ? "m85-offline-banner"
          : isUpdate
            ? "m89-update-banner"
            : "m85-reconnected-banner"
      }
      className={[styles.banner, isOffline ? "" : styles.bannerInfo].filter(Boolean).join(" ")}
    >
      <span className={styles.bannerBody}>
        <span className={styles.bannerIcon} aria-hidden="true">
          <MerchantIcon name={isOffline ? "warning" : isUpdate ? "refresh" : "checkCircle"} size={18} />
        </span>
        <span>
          {isOffline
            ? copy.network.offline
            : isUpdate
              ? copy.update.banner
              : copy.network.restored}
        </span>
      </span>

      {isUpdate ? (
        <span className={styles.bannerActions}>
          <MerchantButton
            type="button"
            variant="secondary"
            compact
            onClick={onOpenUpdate}
            data-merchant-v2="m89-reopen-trigger"
          >
            {copy.update.reopenButton}
          </MerchantButton>
          <MerchantButton
            type="button"
            variant="ghost"
            compact
            onClick={onDeferUpdate}
            data-merchant-v2="m89-defer-update"
          >
            {copy.update.laterButton}
          </MerchantButton>
        </span>
      ) : !isOffline ? (
        <span className={styles.bannerActions}>
          <MerchantButton
            type="button"
            variant="secondary"
            compact
            onClick={onDismissReconnected}
            data-merchant-v2="m85-dismiss-reconnected"
          >
            {copy.network.dismiss}
          </MerchantButton>
        </span>
      ) : null}
    </aside>
  );
}
