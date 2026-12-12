import type { ReactNode } from "react";

/**
 * Hairline-bordered section surface with consistent spacing, heading,
 * optional badge/actions, and footer.
 */
export function FounderSection({
  title,
  titleId,
  description,
  badge,
  actions,
  footer,
  className = "",
  children,
}: {
  title: string;
  titleId: string;
  description?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`panel founder-section${className ? ` ${className}` : ""}`}
      aria-labelledby={titleId}
    >
      <div className="founder-section-head">
        <div>
          <h2 id={titleId} className="founder-section-title">
            {title}
          </h2>
          {description ? <p className="founder-section-desc">{description}</p> : null}
        </div>
        {badge || actions ? (
          <div className="founder-section-actions">
            {badge}
            {actions}
          </div>
        ) : null}
      </div>
      {children}
      {footer ? <div className="founder-section-footer">{footer}</div> : null}
    </section>
  );
}
