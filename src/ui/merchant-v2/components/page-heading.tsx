import type { ReactNode } from "react";
import styles from "./page-heading.module.css";

export function MerchantPageHeading({
  title,
  description,
  status,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={[styles.heading, className ?? ""].filter(Boolean).join(" ")}>
      <div className={styles.copy}>
        <h1 className={styles.title}>{title}</h1>
        {description ? <p className={styles.description}>{description}</p> : null}
        {status ? <div className={styles.status}>{status}</div> : null}
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </div>
  );
}
