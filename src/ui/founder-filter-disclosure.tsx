import Link from "next/link";
import type { ReactNode } from "react";
import { FounderStatusBadge } from "./founder-status-badges";

/**
 * Progressive disclosure wrapper for advanced filters.
 * Uses native <details>/<summary> so keyboard and zero-JS operation stay intact.
 */
export function FounderFilterDisclosure({
  summary,
  activeCount = 0,
  defaultOpen = false,
  resetHref,
  resetLabel,
  children,
}: {
  summary: string;
  activeCount?: number;
  defaultOpen?: boolean;
  resetHref?: string;
  resetLabel?: string;
  children: ReactNode;
}) {
  return (
    <details className="founder-filter-disclosure" open={defaultOpen || undefined}>
      <summary className="founder-filter-summary">
        <span className="founder-filter-summary-label">
          <span>{summary}</span>
          {activeCount > 0 ? (
            <FounderStatusBadge tone="info" label={String(activeCount)} />
          ) : null}
        </span>
      </summary>
      <div className="founder-filter-body">
        {children}
        {resetHref && resetLabel ? (
          <div>
            <Link className="text-link" href={resetHref}>
              {resetLabel}
            </Link>
          </div>
        ) : null}
      </div>
    </details>
  );
}
