import type { ReactNode } from "react";

// Kit state colors rendered with text + icon (never color alone). Keep the
// legacy class names alongside so existing styles and tests stay green.
const KINDS = {
  success: { className: "form-success", role: "status" as const, label: "Success" },
  warning: { className: "form-notice", role: "status" as const, label: "Warning" },
  error: { className: "form-error", role: "alert" as const, label: "Error" },
  info: { className: "form-note", role: "status" as const, label: "Information" },
} as const;

function Icon({ kind }: { kind: keyof typeof KINDS }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 18,
    height: 18,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  switch (kind) {
    case "success":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12.5 2.6 2.6L16 9.5" />
        </svg>
      );
    case "warning":
      return (
        <svg {...common}>
          <path d="M12 4 3.5 19h17z" />
          <path d="M12 10v3.5" />
          <path d="M12 16.8v.2" />
        </svg>
      );
    case "error":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="m9 9 6 6" />
          <path d="m15 9-6 6" />
        </svg>
      );
    case "info":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <path d="M12 8v.2" />
        </svg>
      );
  }
}

export function StateMessage({
  kind,
  children,
}: {
  kind: keyof typeof KINDS;
  children: ReactNode;
}) {
  const tone = KINDS[kind];
  return (
    <p className={`state-message state-message-${kind} ${tone.className}`} role={tone.role}>
      <Icon kind={kind} />
      <span>{children}</span>
    </p>
  );
}
