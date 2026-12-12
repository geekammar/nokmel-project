import type { ReactNode } from "react";

export type FounderStatusTone = "success" | "warning" | "error" | "info" | "neutral" | "progress";

function ToneIcon({ tone }: { tone: FounderStatusTone }) {
  const common = {
    viewBox: "0 0 16 16",
    width: 14,
    height: 14,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;

  switch (tone) {
    case "success":
      return (
        <svg {...common}>
          <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
        </svg>
      );
    case "warning":
      return (
        <svg {...common}>
          <path d="M8 2.5 14 13H2L8 2.5Z" />
          <path d="M8 6.5v3" />
          <path d="M8 11.2v.1" />
        </svg>
      );
    case "error":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M6 6l4 4M10 6l-4 4" />
        </svg>
      );
    case "info":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 7.5v3.2M8 5.2v.2" />
        </svg>
      );
    case "progress":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5v3l2 1.2" />
        </svg>
      );
    case "neutral":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="3" />
        </svg>
      );
  }
}

/**
 * Semantic status badge pairing tone color with an explicit icon and text label.
 */
export function FounderStatusBadge({
  tone,
  label,
}: {
  tone: FounderStatusTone;
  label: ReactNode;
}) {
  return (
    <span className={`badge founder-badge badge-tone-${tone}`}>
      <ToneIcon tone={tone} />
      <span>{label}</span>
    </span>
  );
}
