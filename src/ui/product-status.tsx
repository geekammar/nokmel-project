import type { CatalogCopy } from "@/i18n/catalog";

type ProductStatus = "draft" | "published" | "archived";

function StatusIcon({ status }: { status: ProductStatus }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 15,
    height: 15,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  if (status === "published") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="m8.2 12.4 2.5 2.5 5.2-5.2" />
      </svg>
    );
  }
  if (status === "archived") {
    return (
      <svg {...common}>
        <path d="M4.5 7.5h15" />
        <path d="M6.5 7.5v11h11v-11" />
        <path d="M9 4.5h6l1.5 3h-9z" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M5 19h14" />
      <path d="M7 15.5 15.8 6.7a2 2 0 0 1 2.8 2.8L9.8 18.3H5z" />
      <path d="m14 8.5 2.8 2.8" />
    </svg>
  );
}

export function ProductStatusBadge({
  status,
  labels,
}: {
  status: ProductStatus;
  labels: CatalogCopy["labels"];
}) {
  return (
    <span className={`badge badge-${status}`}>
      <StatusIcon status={status} />
      <span>{labels.productStatus[status]}</span>
    </span>
  );
}
