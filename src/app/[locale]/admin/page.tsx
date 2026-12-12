import "../../../ui/founder-operations.css";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { assertFounderDestination } from "@/http/return-path";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { AppError } from "@/modules/identity";
import { DISCOVERY_ATTENTION_LIMIT, listDiscoveryAttention, type DiscoveryAttention } from "@/modules/merchant-discovery";
import { listStoresForAdmin } from "@/modules/stores";
import { currentCairoDate, isPastCairoDate } from "@/ui/founder-console-view";
import { FounderList, FounderListRow } from "@/ui/founder-list";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderSection } from "@/ui/founder-section";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatePanel } from "@/ui/founder-state-panel";
import { FounderStatusBadge } from "@/ui/founder-status-badges";
import { FounderStoreRow } from "@/ui/founder-store-badges";
import { pageCsrfToken, pageSessionToken, redirectFounderLogin, requireAdminPage } from "../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function AdminPage({ params, searchParams }: PageProps<"/[locale]/admin">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale, `/${locale}/admin`);
  const csrf = await pageCsrfToken(locale, true);
  const sessionToken = await pageSessionToken(locale, true);
  const query = await searchParams;

  let invalidLegacyCursor = false;
  if ("cursor" in query) {
    const legacyTarget = typeof query.cursor === "string"
      ? assertFounderDestination(`/${locale}/admin/stores?cursor=${encodeURIComponent(query.cursor)}`, locale)
      : null;
    if (legacyTarget) redirect(legacyTarget);
    invalidLegacyCursor = true;
  }

  const db = database();
  let attention: DiscoveryAttention[] = [];
  let attentionUnavailable = false;
  try {
    attention = await listDiscoveryAttention(db, sessionToken);
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin`);
    }
    attentionUnavailable = true;
  }

  let storesPage: Awaited<ReturnType<typeof listStoresForAdmin>> | null = null;
  let storesUnavailable = false;
  try {
    storesPage = await listStoresForAdmin(db, principal, { limit: 5 });
  } catch {
    storesUnavailable = true;
  }

  const founder = founderConsoleCopy[locale];
  const todayCairo = currentCairoDate();
  const attentionCapped = !attentionUnavailable && attention.length === DISCOVERY_ATTENTION_LIMIT;

  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        title={founder.today.title}
        subtitle={founder.today.subtitle}
        meta={
          <>
            {founder.today.cairoDate}: <bdi dir="ltr">{todayCairo}</bdi>
          </>
        }
        actions={
          <Link className="button button-small" href={`/${locale}/admin/stores`}>
            {founder.today.openStores}
          </Link>
        }
      />

      {invalidLegacyCursor ? (
        <p className="form-notice" role="status">
          {founder.today.invalidLegacyCursor}{" "}
          <Link className="text-link" href={`/${locale}/admin/stores`}>
            {founder.today.openStores}
          </Link>
        </p>
      ) : null}

      <FounderSection
        title={founder.today.attentionTitle}
        titleId="today-attention-title"
        description={founder.today.attentionDescription}
        badge={
          !attentionUnavailable && attention.length > 0 ? (
            <FounderStatusBadge
              tone="neutral"
              label={founder.today.attentionCount.replace("{count}", String(attention.length))}
            />
          ) : undefined
        }
        footer={attentionCapped ? <p className="form-note">{founder.today.attentionCapped}</p> : undefined}
      >
        {attentionUnavailable ? (
          <FounderStatePanel
            kind="unavailable"
            title={founder.common.unavailable}
            body={founder.today.attentionUnavailable}
            action={
              <Link className="button button-secondary" href={`/${locale}/admin`}>
                {founder.common.retry}
              </Link>
            }
          />
        ) : attention.length === 0 ? (
          <FounderStatePanel
            kind="empty"
            title={founder.today.attentionEmptyTitle}
            body={founder.today.attentionEmptyBody}
            action={
              <>
                <Link className="button button-secondary" href={`/${locale}/admin/merchants`}>
                  {founder.today.allMerchants}
                </Link>
                <Link className="text-link" href={`/${locale}/admin/stores`}>
                  {founder.today.openStores}
                </Link>
              </>
            }
          />
        ) : (
          <FounderList className="today-attention-list">
            {attention.map((item) => {
              const overdue = isPastCairoDate(item.dueDate, todayCairo);
              const targetTab = item.reason === "missing_baseline" ? "value" : "overview";
              const href = `/${locale}/admin/merchants/${item.profileId}?tab=${targetTab}`;
              return (
                <FounderListRow
                  key={`${item.profileId}-${item.reason}`}
                  title={
                    <Link className="founder-row-title entity-title" href={href} dir="auto">
                      {item.displayName}
                    </Link>
                  }
                  badges={
                    <>
                      <FounderStatusBadge
                        tone={item.reason === "missing_baseline" ? "warning" : "info"}
                        label={founder.today.reasons[item.reason]}
                      />
                      {item.dueDate ? (
                        <FounderStatusBadge
                          tone={overdue ? "error" : "warning"}
                          label={
                            <>
                              {overdue ? founder.today.overdue : founder.today.due}:{" "}
                              <bdi dir="ltr">{item.dueDate}</bdi>
                            </>
                          }
                        />
                      ) : null}
                    </>
                  }
                  meta={
                    item.nextAction ? (
                      <span className="founder-attention-action" dir="auto">
                        {item.nextAction}
                      </span>
                    ) : (
                      founder.today.noNextAction
                    )
                  }
                  actions={
                    <Link className="button button-small button-secondary" href={href}>
                      {founder.today.openProfile}
                    </Link>
                  }
                />
              );
            })}
          </FounderList>
        )}
      </FounderSection>

      <div className="founder-today-grid">
        <FounderSection title={founder.today.quickLinksTitle} titleId="today-quick-links-title">
          <div className="founder-quick-links">
            <Link className="founder-quick-link" href={`/${locale}/admin/merchants?followUp=due`}>
              <span>{founder.today.dueFollowUps}</span>
            </Link>
            <Link className="founder-quick-link" href={`/${locale}/admin/merchants?pilotState=participating`}>
              <span>{founder.today.activePilots}</span>
            </Link>
            <Link className="founder-quick-link" href={`/${locale}/admin/stores`}>
              <span>{founder.today.allStores}</span>
            </Link>
            <Link className="founder-quick-link" href={`/${locale}/admin/audit?scope=platform`}>
              <span>{founder.today.platformActivity}</span>
            </Link>
          </div>
        </FounderSection>

        <FounderSection
          title={founder.today.latestStoresTitle}
          titleId="today-latest-stores-title"
          description={founder.today.latestStoresSubtitle}
          footer={
            !storesUnavailable && storesPage && storesPage.items.length > 0 ? (
              <div className="founder-pagination">
                {storesPage.nextCursor ? (
                  <p className="form-note">{founder.today.latestStoresMore}</p>
                ) : null}
                <Link className="text-link" href={`/${locale}/admin/stores`}>
                  {founder.today.allStores}
                </Link>
              </div>
            ) : undefined
          }
        >
          {storesUnavailable || !storesPage ? (
            <FounderStatePanel
              kind="unavailable"
              title={founder.common.unavailable}
              body={founder.today.storesUnavailable}
              action={
                <Link className="button button-secondary" href={`/${locale}/admin`}>
                  {founder.common.retry}
                </Link>
              }
            />
          ) : storesPage.items.length === 0 ? (
            <FounderStatePanel
              kind="empty"
              title={founder.today.storesEmptyTitle}
              body={founder.today.storesEmptyBody}
              action={
                <Link className="button button-secondary" href={`/${locale}/admin/stores`}>
                  {founder.today.openStores}
                </Link>
              }
            />
          ) : (
            <FounderList>
              {storesPage.items.map((store) => (
                <FounderStoreRow key={store.id} locale={locale} founder={founder} store={store} compact />
              ))}
            </FounderList>
          )}
        </FounderSection>
      </div>
    </FounderShell>
  );
}
