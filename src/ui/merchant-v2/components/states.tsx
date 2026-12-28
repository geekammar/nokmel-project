import type { ReactNode } from "react";
import { MerchantButton } from "./button";
import { MerchantCard } from "./card";
import { MerchantIcon, type MerchantIconName } from "./icons";
import { MerchantNotice } from "./status-indicator";
import styles from "./states.module.css";

export function MerchantLoadingState({
  label,
  rows = 3,
}: {
  label: string;
  rows?: number;
}) {
  return (
    <MerchantCard role="status" aria-live="polite" aria-label={label}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className={styles.skeletonRow} aria-hidden="true">
          <div className={styles.skeletonTile} />
          <div className={styles.skeletonLines}>
            <div className={styles.skeletonLine} />
            <div className={`${styles.skeletonLine} ${styles.skeletonLineShort}`} />
          </div>
        </div>
      ))}
    </MerchantCard>
  );
}

export function MerchantEmptyState({
  icon = "inbox",
  tone = "neutral",
  title,
  description,
  actions,
}: {
  icon?: MerchantIconName;
  tone?: "neutral" | "success";
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <MerchantCard centered>
      <span
        className={[
          styles.stateIcon,
          tone === "success" ? styles.stateIconSuccess : "",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-hidden="true"
      >
        <MerchantIcon name={icon} size={28} />
      </span>
      <h2 className={styles.stateTitle}>{title}</h2>
      {description ? <p className={styles.stateBody}>{description}</p> : null}
      {actions ? <div className={styles.stateActions}>{actions}</div> : null}
    </MerchantCard>
  );
}

export function MerchantErrorState({
  message,
  retryLabel,
  onRetry,
}: {
  message: ReactNode;
  retryLabel?: string;
  onRetry?: () => void;
}) {
  return (
    <MerchantCard>
      <MerchantNotice tone="error" icon="error" role="alert">
        {message}
      </MerchantNotice>
      {onRetry && retryLabel ? (
        <MerchantButton variant="secondary" compact onClick={onRetry}>
          <MerchantIcon name="refresh" size={18} />
          <span>{retryLabel}</span>
        </MerchantButton>
      ) : null}
    </MerchantCard>
  );
}

export function MerchantAccessState({
  title,
  description,
  variant = "restricted",
}: {
  title: ReactNode;
  description: ReactNode;
  variant?: "empty" | "restricted";
}) {
  const restricted = variant === "restricted";
  return (
    <div
      role={restricted ? "alert" : "status"}
      className={[styles.inlineStateBox, restricted ? styles.inlineStateWarning : ""]
        .filter(Boolean)
        .join(" ")}
    >
      <MerchantIcon
        name={restricted ? "lock" : "inbox"}
        size={20}
        style={{ flex: "none", marginTop: 2 }}
      />
      <div>
        <p className={styles.inlineStateTitle}>{title}</p>
        <p className={styles.inlineStateBody}>{description}</p>
      </div>
    </div>
  );
}
