import type { HTMLAttributes, ReactNode } from "react";
import { MerchantIcon, type MerchantIconName } from "./icons";
import styles from "./status-indicator.module.css";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "error";

const defaultIcons: Record<StatusTone, MerchantIconName> = {
  neutral: "info",
  info: "info",
  success: "checkCircle",
  warning: "warning",
  error: "error",
};

export function MerchantStatusBadge({
  tone = "neutral",
  icon,
  role,
  className,
  children,
}: {
  tone?: StatusTone;
  icon?: MerchantIconName;
  role?: "status";
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      role={role}
      className={[styles.badge, styles[tone], className ?? ""].filter(Boolean).join(" ")}
    >
      <MerchantIcon name={icon ?? defaultIcons[tone]} size={14} />
      <span>{children}</span>
    </span>
  );
}

export function MerchantCountBadge({
  count,
  tone = "primary",
  label,
}: {
  count: number;
  tone?: "primary" | "warning" | "info" | "sapphire";
  label?: string;
}) {
  const toneClass =
    tone === "warning"
      ? styles.numericWarning
      : tone === "info"
        ? styles.numericInfo
        : tone === "sapphire"
          ? styles.numericSapphire
          : styles.numericPrimary;

  return (
    <span
      dir="ltr"
      aria-label={label ?? String(count)}
      className={`${styles.numeric} ${toneClass}`}
    >
      {count}
    </span>
  );
}

export function MerchantNotice({
  tone = "info",
  icon,
  title,
  children,
  role,
  className,
  ...rest
}: {
  tone?: StatusTone;
  icon?: MerchantIconName;
  title?: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status";
  className?: string;
} & Omit<HTMLAttributes<HTMLDivElement>, "role" | "title" | "className" | "children">) {
  const ariaRole = role ?? (tone === "error" || tone === "warning" ? "alert" : "status");
  return (
    <div
      role={ariaRole}
      className={[styles.notice, styles[tone], className ?? ""].filter(Boolean).join(" ")}
      {...rest}
    >
      <span className={styles.noticeIcon}>
        <MerchantIcon name={icon ?? defaultIcons[tone]} size={20} />
      </span>
      <div className={styles.noticeBody}>
        {title ? <p className={styles.noticeTitle}>{title}</p> : null}
        {children ? <div className={styles.noticeDetail}>{children}</div> : null}
      </div>
    </div>
  );
}
