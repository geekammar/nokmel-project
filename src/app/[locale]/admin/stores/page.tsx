import "../../../../ui/founder-operations.css";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { AppError } from "@/modules/identity";
import { listStoresForAdmin } from "@/modules/stores";
import { isDiscoveryOnboardingEnabled } from "@/shared/staging-discovery";
import { DiscoveryInviteOwner } from "@/ui/discovery-invite-owner";
import { CreateStoreForm } from "@/ui/create-store-form";
import { FounderList } from "@/ui/founder-list";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderSection } from "@/ui/founder-section";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatePanel } from "@/ui/founder-state-panel";
import { FounderStoreRow } from "@/ui/founder-store-badges";
import { pageCsrfToken, redirectFounderLogin, requireAdminPage } from "../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function AdminStoresPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/stores">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale, `/${locale}/admin/stores`);
  const csrf = await pageCsrfToken(locale, true);
  const query = await searchParams;
  const hasCursorParam = "cursor" in query;
  const rawCursor = typeof query.cursor === "string" && query.cursor.length > 0 ? query.cursor : undefined;
  let invalidCursor = hasCursorParam && !rawCursor;

  const db = database();
  let page: Awaited<ReturnType<typeof listStoresForAdmin>> | null = null;
  let storesUnavailable = false;
  let activeCursor = rawCursor;

  try {
    page = await listStoresForAdmin(db, principal, { limit: 20, cursor: rawCursor });
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin/stores`);
    }
    if (error instanceof AppError && error.code === "invalid_input" && rawCursor) {
      invalidCursor = true;
      activeCursor = undefined;
      try {
        page = await listStoresForAdmin(db, principal, { limit: 20 });
      } catch (retryError) {
        if (retryError instanceof AppError && retryError.code === "forbidden") {
          await redirectFounderLogin(locale, `/${locale}/admin/stores`);
        }
        storesUnavailable = true;
      }
    } else {
      storesUnavailable = true;
    }
  }

  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];

  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        title={founder.list.title}
        subtitle={founder.list.description}
        actions={
          <>
            <a className="button button-small" href="#create-store-panel">
              {isDiscoveryOnboardingEnabled() ? (locale === "ar" ? "دعوة تاجر" : "Invite merchant") : founder.list.newDraftStore}
            </a>
            <Link className="text-link" href={`/${locale}/admin/audit?scope=platform`}>
              {founder.list.auditLink}
            </Link>
          </>
        }
      />

      {invalidCursor ? (
        <p className="form-notice" role="status">
          {founder.list.invalidCursor}
        </p>
      ) : null}

      <div className="founder-stores-grid">
        <FounderSection
          title={founder.list.stores}
          titleId="stores-title"
          footer={
            !storesUnavailable && page && (activeCursor || page.nextCursor) ? (
              <div className="founder-pagination">
                {activeCursor ? (
                  <Link className="text-link" href={`/${locale}/admin/stores`}>
                    {founder.list.firstPage}
                  </Link>
                ) : null}
                {page.nextCursor ? (
                  <Link
                    className="text-link"
                    href={`/${locale}/admin/stores?cursor=${encodeURIComponent(page.nextCursor)}`}
                  >
                    {founder.list.next}
                  </Link>
                ) : null}
              </div>
            ) : undefined
          }
        >
          {storesUnavailable || !page ? (
            <FounderStatePanel
              kind="unavailable"
              title={founder.common.unavailable}
              body={founder.list.unavailableBody}
              action={
                <Link className="button button-secondary" href={`/${locale}/admin/stores`}>
                  {founder.common.retry}
                </Link>
              }
            />
          ) : page.items.length === 0 && activeCursor ? (
            <FounderStatePanel
              kind="empty"
              title={founder.list.emptyCursorTitle}
              body={founder.list.emptyCursorBody}
              action={
                <Link className="button button-secondary" href={`/${locale}/admin/stores`}>
                  {founder.list.firstPage}
                </Link>
              }
            />
          ) : page.items.length === 0 ? (
            <FounderStatePanel
              kind="empty"
              title={founder.list.emptyTitle}
              body={founder.list.emptyBody}
            />
          ) : (
            <FounderList className="store-admin-list">
              {page.items.map((store) => (
                <FounderStoreRow key={store.id} locale={locale} founder={founder} store={store} />
              ))}
            </FounderList>
          )}
        </FounderSection>

        <div id="create-store-panel">
          {isDiscoveryOnboardingEnabled() ? <DiscoveryInviteOwner locale={locale} csrf={csrf} errors={copy.errors}/> : <CreateStoreForm locale={locale} csrf={csrf} copy={copy.admin} errors={copy.errors} />}
        </div>
      </div>
    </FounderShell>
  );
}
