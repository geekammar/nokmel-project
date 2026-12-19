import Link from "next/link";
import type { ReactNode } from "react";

/** Shared merchant page heading. The caller owns localized copy and domain state. */
export function PageHeading({
  title,
  description,
  status,
  actions,
  className = "section-heading store-heading",
}: {
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={className}>
      <div className="page-heading-copy">
        <h1>{title}</h1>
        {description ? <p className="muted">{description}</p> : null}
        {status ? <div className="page-heading-status">{status}</div> : null}
      </div>
      {actions ? <div className="page-heading-actions">{actions}</div> : null}
    </header>
  );
}

/** A full-row destination for the merchant's My Store/settings hub. */
export function SettingsNavigationRow({
  href,
  title,
  description,
}: {
  href: string;
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <Link className="settings-link" href={href}>
      <span className="settings-link-title">{title}</span>
      {description ? <span className="muted">{description}</span> : null}
    </Link>
  );
}
