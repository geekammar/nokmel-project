import Link from "next/link";
import type { ReactNode } from "react";
import { MerchantIcon } from "./icons";
import styles from "./list-row.module.css";

export type LeadingTone = "primary" | "warning" | "info" | "success" | "neutral";

const tileToneClass: Record<LeadingTone, string> = {
  primary: styles.tilePrimary,
  warning: styles.tileWarning,
  info: styles.tileInfo,
  success: styles.tileSuccess,
  neutral: styles.tileNeutral,
};

export function MerchantList({
  as = "ul",
  ariaLabel,
  className,
  children,
}: {
  as?: "ul" | "ol";
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  const Tag = as;
  return (
    <Tag
      aria-label={ariaLabel}
      className={[styles.list, className ?? ""].filter(Boolean).join(" ")}
    >
      {children}
    </Tag>
  );
}

export function MerchantListRow({
  href,
  onClick,
  leading,
  leadingTone,
  title,
  subtitle,
  trailing,
  showChevron = Boolean(href || onClick),
  ariaCurrent,
  className,
  dataTestAttr,
}: {
  href?: string;
  onClick?: () => void;
  leading?: ReactNode;
  leadingTone?: LeadingTone;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  showChevron?: boolean;
  ariaCurrent?: "page" | "step" | true;
  className?: string;
  dataTestAttr?: string;
}) {
  const content = (
    <>
      <span className={styles.main}>
        {leading ? (
          <span
            className={[
              styles.leading,
              leadingTone ? `${styles.leadingTile} ${tileToneClass[leadingTone]}` : "",
            ]
              .filter(Boolean)
              .join(" ")}
            aria-hidden="true"
          >
            {leading}
          </span>
        ) : null}
        <span className={styles.copy}>
          <span className={styles.title}>{title}</span>
          {subtitle ? <span className={styles.subtitle}>{subtitle}</span> : null}
        </span>
      </span>
      {trailing || showChevron ? (
        <span className={styles.trailing}>
          {trailing}
          {showChevron ? (
            <span className={styles.chevron} aria-hidden="true">
              <MerchantIcon name="chevronEnd" size={18} />
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  );

  const rowClass = [
    styles.row,
    href || onClick ? styles.interactive : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li className={styles.item}>
      {href ? (
        <Link
          href={href}
          className={rowClass}
          aria-current={ariaCurrent}
          data-merchant-v2-row={dataTestAttr}
        >
          {content}
        </Link>
      ) : onClick ? (
        <button
          type="button"
          className={rowClass}
          onClick={onClick}
          data-merchant-v2-row={dataTestAttr}
        >
          {content}
        </button>
      ) : (
        <div className={rowClass} data-merchant-v2-row={dataTestAttr}>
          {content}
        </div>
      )}
    </li>
  );
}
