import Link from "next/link";
import type { FounderConsoleCopy } from "@/i18n/founder-console";
import type { Locale } from "@/i18n/locale";
import { effectiveAcceptance, type StoreLifecycle } from "./founder-console-view";
import { formatFounderDateTime } from "./founder-format";
import { FounderListRow } from "./founder-list";
import { FounderStatusBadge, type FounderStatusTone } from "./founder-status-badges";

export function storeStatusTone(status: StoreLifecycle): FounderStatusTone {
  if (status === "active") return "success";
  if (status === "suspended") return "error";
  return "warning";
}

export function acceptanceTone(acceptance: ReturnType<typeof effectiveAcceptance>): FounderStatusTone {
  if (acceptance === "accepting") return "success";
  if (acceptance === "paused") return "warning";
  if (acceptance === "suspended") return "error";
  return "neutral";
}

export function listAcceptanceLabel(
  founder: FounderConsoleCopy,
  acceptance: ReturnType<typeof effectiveAcceptance>,
): string {
  if (acceptance === "accepting") return founder.list.accepting;
  if (acceptance === "paused") return founder.list.paused;
  if (acceptance === "suspended") return founder.list.suspended;
  return founder.list.notActive;
}

export function FounderStoreRow({
  locale,
  founder,
  store,
  compact = false,
}: {
  locale: Locale;
  founder: FounderConsoleCopy;
  store: {
    id: string;
    name: string;
    status: StoreLifecycle;
    orderIntakeEnabled: boolean;
    createdAt: Date;
  };
  compact?: boolean;
}) {
  const acceptance = effectiveAcceptance(store.status, store.orderIntakeEnabled);
  return (
    <FounderListRow
      compact={compact}
      title={
        <Link className="founder-row-title entity-title" href={`/${locale}/admin/stores/${store.id}`} dir="auto">
          {store.name}
        </Link>
      }
      badges={
        <>
          <FounderStatusBadge
            tone={storeStatusTone(store.status)}
            label={founder.common.storeStatus[store.status]}
          />
          {!compact ? (
            <FounderStatusBadge
              tone={store.orderIntakeEnabled ? "info" : "neutral"}
              label={store.orderIntakeEnabled ? founder.list.intakeOn : founder.list.intakeOff}
            />
          ) : null}
          <FounderStatusBadge
            tone={acceptanceTone(acceptance)}
            label={listAcceptanceLabel(founder, acceptance)}
          />
        </>
      }
      meta={
        <>
          {founder.list.created}{" "}
          <bdi dir="ltr">{formatFounderDateTime(locale, store.createdAt)} UTC</bdi>
        </>
      }
      actions={
        <>
          <Link className="button button-small button-secondary" href={`/${locale}/admin/stores/${store.id}`}>
            {founder.list.open}
          </Link>
          {!compact ? (
            <Link
              className="text-link"
              href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
            >
              {founder.common.activity}
            </Link>
          ) : null}
        </>
      }
    />
  );
}
