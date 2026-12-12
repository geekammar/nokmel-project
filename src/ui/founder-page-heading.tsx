import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Compact Founder page heading with optional back link, status badges,
 * metadata line, and contextual actions. Renders a single clean <h1>.
 */
export function FounderPageHeading({
  title,
  subtitle,
  backLink,
  badges,
  meta,
  actions,
}: {
  title: string;
  subtitle?: string;
  backLink?: { href: string; label: string };
  badges?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="founder-page-heading">
      {backLink ? (
        <Link className="founder-back-link" href={backLink.href}>
          {backLink.label}
        </Link>
      ) : null}
      <div className="founder-page-heading-top">
        <div className="founder-page-heading-main">
          <h1 className="founder-page-title" dir="auto">
            {title}
          </h1>
          {badges ? <div className="founder-page-badges">{badges}</div> : null}
          {subtitle ? <p className="founder-page-subtitle">{subtitle}</p> : null}
          {meta ? <p className="founder-page-meta">{meta}</p> : null}
        </div>
        {actions ? <div className="founder-page-actions">{actions}</div> : null}
      </div>
    </div>
  );
}
