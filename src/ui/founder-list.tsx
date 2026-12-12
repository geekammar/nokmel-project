import type { ReactNode } from "react";

/**
 * Compact responsive list container and row primitive for mobile-first Founder views.
 */
export function FounderList({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <ul className={`founder-list${className ? ` ${className}` : ""}`}>
      {children}
    </ul>
  );
}

export function FounderListRow({
  title,
  subtitle,
  badges,
  meta,
  actions,
  compact = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  badges?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}) {
  return (
    <li className={`founder-list-row${compact ? " founder-list-row-compact" : ""}`}>
      <div className="founder-list-main">
        {title}
        {subtitle ? <p className="founder-row-subtitle">{subtitle}</p> : null}
        {badges ? <div className="founder-row-badges">{badges}</div> : null}
        {meta ? <p className="founder-row-meta">{meta}</p> : null}
      </div>
      {actions ? <div className="founder-row-actions">{actions}</div> : null}
    </li>
  );
}
