"use client";

import { useState, type ReactNode } from "react";
import { FounderList } from "./founder-list";

export const ATTENTION_PREVIEW_LIMIT = 5;

/**
 * Exception-first attention preview. The complete bounded projection is
 * rendered by the server; the client island shows a compact preview and an
 * explicit disclosure to expand the remaining items, so Today stays an
 * operational overview instead of a long scrolling list while the all-items
 * view remains discoverable without a second route.
 */
export function FounderAttentionList({
  rows,
  showAllLabel,
  showFewerLabel,
  previewNote,
}: {
  rows: ReactNode[];
  showAllLabel: string;
  showFewerLabel: string;
  previewNote: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasMore = rows.length > ATTENTION_PREVIEW_LIMIT;
  const visible = expanded ? rows : rows.slice(0, ATTENTION_PREVIEW_LIMIT);
  return (
    <>
      <FounderList className="today-attention-list">{visible}</FounderList>
      {hasMore ? (
        <div className="founder-attention-toggle">
          <p className="form-note" role="status">
            {expanded ? null : previewNote}
          </p>
          <button
            type="button"
            className="button button-small button-secondary"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? showFewerLabel : showAllLabel}
          </button>
        </div>
      ) : null}
    </>
  );
}
