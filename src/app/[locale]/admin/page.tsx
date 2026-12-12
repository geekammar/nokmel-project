import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { listStoresForAdmin } from "@/modules/stores";
import { CreateStoreForm } from "@/ui/create-store-form";
import { effectiveAcceptance } from "@/ui/founder-console-view";
import { formatFounderDateTime } from "@/ui/founder-format";
import { FounderList, FounderListRow } from "@/ui/founder-list";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderSection } from "@/ui/founder-section";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatePanel } from "@/ui/founder-state-panel";
import { FounderStatusBadge, type FounderStatusTone } from "@/ui/founder-status-badges";
import { pageCsrfToken, requireAdminPage } from "../_lib/page-session";

export const dynamic = "force-dynamic";

function acceptanceTone(acceptance: ReturnType<typeof effectiveAcceptance>): FounderStatusTone {
  if (acceptance === "accepting") return "success";
  if (acceptance === "paused") return "warning";
  if (acceptance === "suspended") return "error";
  return "neutral";
}

function storeStatusTone(status: "draft" | "active" | "suspended"): FounderStatusTone {
  if (status === "active") return "success";
  if (status === "suspended") return "error";
  return "warning";
}

export default async function AdminPage({ params, searchParams }: PageProps<"/[locale]/admin">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale);
  const csrf = await pageCsrfToken(locale, true);
  const query = await searchParams;
  const cursor = typeof query.cursor === "string" ? query.cursor : undefined;

  let page;
  try {
    page = await listStoresForAdmin(database(), principal, { limit: 20, cursor });
  } catch (error) {
    if (error instanceof AppError && error.code === "invalid_input") {
      page = await listStoresForAdmin(database(), principal, { limit: 20 });
    } else {
      throw error;
    }
  }

  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        title={founder.list.title}
        subtitle={founder.list.description}
        meta={founder.list.auditHint}
        actions={
          <>
            <Link className="text-link" href={`/${locale}/admin/merchants`}>
              {merchantDiscoveryCopy[locale].common.merchants}
            </Link>
            <Link className="text-link" href={`/${locale}/admin/audit?scope=platform`}>
              {founder.list.auditLink}
            </Link>
          </>
        }
      />
      <div className="admin-grid">
        <FounderSection
          title={founder.list.stores}
          titleId="stores-title"
          footer={
            page.nextCursor ? (
              <Link
                className="text-link"
                href={`/${locale}/admin?cursor=${encodeURIComponent(page.nextCursor)}`}
              >
                {founder.list.next}
              </Link>
            ) : undefined
          }
        >
          {page.items.length === 0 ? (
            <FounderStatePanel
              kind="empty"
              title={founder.list.emptyTitle}
              body={founder.list.emptyBody}
            />
          ) : (
            <FounderList className="store-admin-list">
              {page.items.map((store) => {
                const acceptance = effectiveAcceptance(store.status, store.orderIntakeEnabled);
                const acceptanceLabel = acceptance === "accepting"
                  ? founder.list.accepting
                  : acceptance === "paused"
                    ? founder.list.paused
                    : acceptance === "suspended"
                      ? founder.list.suspended
                      : founder.list.notActive;
                return (
                  <FounderListRow
                    key={store.id}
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
                        <FounderStatusBadge
                          tone={store.orderIntakeEnabled ? "info" : "neutral"}
                          label={store.orderIntakeEnabled ? founder.list.intakeOn : founder.list.intakeOff}
                        />
                        <FounderStatusBadge
                          tone={acceptanceTone(acceptance)}
                          label={acceptanceLabel}
                        />
                      </>
                    }
                    meta={`${founder.list.created} ${formatFounderDateTime(locale, store.createdAt)} UTC`}
                    actions={
                      <>
                        <Link className="button button-small button-secondary" href={`/${locale}/admin/stores/${store.id}`}>
                          {founder.list.open}
                        </Link>
                        <Link
                          className="text-link"
                          href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
                        >
                          {founder.common.activity}
                        </Link>
                      </>
                    }
                  />
                );
              })}
            </FounderList>
          )}
        </FounderSection>
        <CreateStoreForm locale={locale} csrf={csrf} copy={copy.admin} errors={copy.errors} />
      </div>
    </FounderShell>
  );
}
