import "./founder-shell.css";
import type { ReactNode } from "react";

export type FounderStateKind = "empty" | "loading" | "unavailable" | "error";

function StateIcon({ kind }: { kind: FounderStateKind }) {
  const common = {
    viewBox: "0 0 20 20",
    width: 18,
    height: 18,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;

  switch (kind) {
    case "empty":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="12" height="12" rx="2.5" />
          <path d="M7.5 10h5" />
        </svg>
      );
    case "loading":
      return (
        <svg {...common}>
          <circle cx="10" cy="10" r="7" />
          <path d="M10 6v4l2.5 1.5" />
        </svg>
      );
    case "unavailable":
      return (
        <svg {...common}>
          <path d="M10 3.5 17 16H3L10 3.5Z" />
          <path d="M10 8v4M10 14v.2" />
        </svg>
      );
    case "error":
      return (
        <svg {...common}>
          <circle cx="10" cy="10" r="7" />
          <path d="m7.5 7.5 5 5M12.5 7.5l-5 5" />
        </svg>
      );
  }
}

/**
 * Reusable empty, loading, unavailable, and error state surface for Founder screens.
 */
export function FounderStatePanel({
  kind,
  title,
  body,
  action,
  headingLevel = 3,
}: {
  kind: FounderStateKind;
  title: string;
  body?: string;
  action?: ReactNode;
  headingLevel?: 1 | 2 | 3;
}) {
  const role = kind === "error" ? "alert" : kind === "loading" ? "status" : undefined;
  const HeadingTag = headingLevel === 1 ? "h1" : headingLevel === 2 ? "h2" : "h3";

  return (
    <div
      className={`founder-state-panel founder-state-panel-${kind}`}
      role={role}
      aria-live={kind === "loading" ? "polite" : undefined}
    >
      <div className="founder-state-head">
        <span className="founder-state-icon">
          <StateIcon kind={kind} />
        </span>
        <HeadingTag className="founder-state-title">{title}</HeadingTag>
      </div>
      {body ? <p className="founder-state-body">{body}</p> : null}
      {action ? <div className="founder-state-actions">{action}</div> : null}
    </div>
  );
}

export function FounderLoadingSkeleton({ label }: { label: string }) {
  return (
    <section className="panel founder-section" role="status" aria-live="polite">
      <span className="admin-loading-label">{label}</span>
      <div className="founder-skeleton-group" aria-hidden="true">
        <span className="founder-skeleton founder-skeleton-title" />
        <span className="founder-skeleton" />
        <span className="founder-skeleton founder-skeleton-short" />
      </div>
    </section>
  );
}
