export type ConnectionStateKind = "checking" | "unlinked" | "linking" | "connected";

const tone: Record<ConnectionStateKind, string> = {
  checking: "checking",
  unlinked: "unlinked",
  linking: "pending",
  connected: "connected",
};

function Icon({ kind }: { kind: ConnectionStateKind }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 16,
    height: 16,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  switch (kind) {
    case "connected":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="m8 12.5 2.6 2.6L16 9.5" /></svg>;
    case "linking":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
    case "checking":
      return <svg {...common}><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v4h-4" /></svg>;
    case "unlinked":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" strokeDasharray="3 3" /></svg>;
  }
}

/** A labelled connection state: text + icon, never color alone. */
export function ConnectionState({
  kind,
  label,
  text,
}: {
  kind: ConnectionStateKind;
  label: string;
  text: string;
}) {
  return (
    <p
      className={`connection-state connection-state-${tone[kind]}`}
      data-state={kind}
      role="status"
      aria-busy={kind === "checking" ? true : undefined}
    >
      <Icon kind={kind} />
      <span className="visually-hidden">{label}: </span>
      {text}
    </p>
  );
}
