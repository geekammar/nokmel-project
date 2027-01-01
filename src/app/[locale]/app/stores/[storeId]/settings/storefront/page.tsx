import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { channelConnections } from "@/db/schema";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { merchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { myStoreCopy } from "@/i18n/my-store";
import { getTelegramChannelStatus, storefrontPresentation } from "@/modules/channels";
import { conversationsEnabled } from "@/modules/conversations";
import { isMerchantWriter } from "@/modules/identity";
import { mediaUploadsEnabled, usesScopedMediaPolicy } from "@/modules/media";
import { getStoreSettings } from "@/modules/stores";
import { MerchantLinkButton, MerchantNotice } from "@/ui/merchant-v2";
import {
  SettingsHeadingV2,
  StorefrontSettingsV2,
  type SmartStorefrontEligibility,
} from "@/ui/merchant-v2/settings";
import settingsStyles from "@/ui/merchant-v2/settings/settings.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";

export const dynamic = "force-dynamic";

export default async function MerchantStorefrontSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/storefront">) {
  const guided = (await searchParams).guided === "launch";
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const { customize } = await searchParams;
  const quickCustomize = customize === "labels";
  const destination = `/${locale}/app/stores/${storeId}/settings/storefront${quickCustomize ? "?customize=labels" : ""}`;
  const principal = await requireUserPage(locale, destination);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  let viewer: boolean;
  let smartEligibility: SmartStorefrontEligibility = {
    botLinked: false,
    inPilot: false,
    recoveryReady: false,
    richEligible: false,
    widgetEligible: false,
    richFlagEnabled: false,
    widgetFlagEnabled: false,
    readinessKnown: false,
  };
  try {
    const [result, channel] = await Promise.all([
      getStoreSettings(db, principal, storeId),
      getTelegramChannelStatus(db, principal, storeId),
    ]);
    settings = result.settings;
    viewer = !isMerchantWriter(result.access.role);
    const botId = channel.connection?.status === "active" ? channel.connection.providerBotId : null;
    const botLinked = channel.connection?.status === "active" && botId !== null;
    const pilotBots =
      process.env.TELEGRAM_STOREFRONT_PILOT_BOT_IDS?.split(",").map((id) => id.trim()).filter(Boolean) ?? [];
    const inPilot = botLinked && pilotBots.includes(botId!);
    const richFlagEnabled = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED === "true";
    const widgetFlagEnabled = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true";

    let recoveryReady = false;
    let readinessKnown = true;
    if (botLinked && channel.connection?.id) {
      try {
        const [conn] = await db
          .select({ classicCommandsReady: channelConnections.classicCommandsReady })
          .from(channelConnections)
          .where(
            and(
              eq(channelConnections.id, channel.connection.id),
              eq(channelConnections.storeId, storeId),
            ),
          )
          .limit(1);
        if (conn) {
          recoveryReady = conn.classicCommandsReady;
        } else {
          readinessKnown = false;
        }
      } catch {
        readinessKnown = false;
      }
    }

    const presentation = storefrontPresentation({
      merchantMode: "smart",
      buyerClassic: false,
      botId,
      recoveryReady,
    });
    smartEligibility = {
      botLinked,
      inPilot,
      recoveryReady,
      richEligible: readinessKnown && presentation.rich,
      widgetEligible: readinessKnown && presentation.widget,
      richFlagEnabled,
      widgetFlagEnabled,
      readinessKnown,
    };
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const v2Copy = merchantV2SettingsCopy[locale];
  const readOnly = settings.status === "suspended" || viewer;

  return (
    <div className={settingsStyles.workspace} data-merchant-v2="storefront-settings-page">
      {!guided && (<SettingsHeadingV2 locale={locale} storeId={storeId} {...dashboard.pages.storefront}>
        <MerchantLinkButton
          href={`/${locale}/app/stores/${storeId}/preview`}
          variant="secondary"
          compact
        >
          {copy.common.preview}
        </MerchantLinkButton>
      </SettingsHeadingV2>)}

      {!guided && settings.status === "draft" && !readOnly ? (
        <MerchantLinkButton href={`/${locale}/app/stores/${storeId}`} variant="secondary" compact data-merchant-v2="return-to-setup">
          {locale === "ar" ? "العودة إلى تجهيز المتجر" : "Back to store setup"}
        </MerchantLinkButton>
      ) : null}

      {settings.status === "suspended" ? (
        <MerchantNotice className={settingsStyles.noticeIsolate} tone="warning" icon="lock">
          {myStoreCopy[locale].suspended}
        </MerchantNotice>
      ) : null}

      <StorefrontSettingsV2
        guided={guided}
        locale={locale}
        storeId={storeId}
        settings={settings}
        csrf={csrf}
        copy={copy.setup}
        v2Copy={v2Copy}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
        mediaAvailable={!usesScopedMediaPolicy() || mediaUploadsEnabled(storeId)}
        openAdvanced={quickCustomize}
        quickCustomize={quickCustomize}
        conversationsEnabled={conversationsEnabled(storeId)}
        smartEligibility={smartEligibility}
      />
    </div>
  );
}
