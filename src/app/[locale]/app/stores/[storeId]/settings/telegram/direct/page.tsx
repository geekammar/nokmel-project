import { randomBytes } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { directCreationCopy } from "@/i18n/direct-creation";
import { isLocale } from "@/i18n/locale";
import { myStoreCopy } from "@/i18n/my-store";
import {
  getNotificationBotStatus,
  getTelegramChannelStatus,
  managedBotPurpose,
  managedBotUsername,
  managedBotsEnabled,
  type ManagedBotPurpose,
} from "@/modules/channels";
import { AppError } from "@/modules/identity";
import {
  directCreationDisplayName,
  directCreationEnabled,
} from "@/shared/direct-creation";
import { getStoreSettings } from "@/modules/stores";
import { DirectCreationForm } from "@/ui/direct-creation-form";
import { StateMessage } from "@/ui/state-message";
import { requireUserPage } from "../../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

function purposeFrom(value: string | string[] | undefined): ManagedBotPurpose {
  try {
    return managedBotPurpose(Array.isArray(value) ? value[0] : value ?? "storefront");
  } catch {
    notFound();
  }
}

export default async function DirectBotCreationPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; storeId: string }>;
  searchParams: Promise<{ purpose?: string | string[]; return?: string | string[] }>;
}) {
  // The experiment has two independent gates: the TG-01 flag and the existing
  // managed-bot configuration. Both stay closed unless an operator opts in.
  if (!directCreationEnabled() || !managedBotsEnabled()) notFound();
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const purpose = purposeFrom(query.purpose ?? query.return);

  const destination =
    `/${locale}/app/stores/${storeId}/settings/telegram/direct?return=${purpose}`;
  const principal = await requireUserPage(locale, destination);
  const db = database();

  let settings;
  try {
    settings = await getStoreSettings(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }
  if (settings.access.role !== "owner") notFound();

  const copy = directCreationCopy[locale];
  const approved = purpose === "storefront"
    ? process.env.TELEGRAM_LINKING_APPROVED === "true"
    : process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";
  const readOnly = settings.access.storeStatus === "suspended";
  const alreadyLinked = approved && !readOnly && (purpose === "storefront"
    ? (await getTelegramChannelStatus(db, principal, storeId)).connection?.status === "active"
    : (await getNotificationBotStatus(db, principal, storeId)).bot?.status === "active");
  const displayName = directCreationDisplayName(
    locale === "ar"
      ? settings.settings.nameAr || settings.settings.name
      : settings.settings.nameEn || settings.settings.name,
  );
  const currentPathHref =
    `/${locale}/app/stores/${storeId}/settings/telegram?return=${purpose}` +
    `#${purpose === "storefront" ? "channel-title" : "notifications-title"}`;

  return (
    <div className="workspace-stack direct-creation-page">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link" href={currentPathHref}>
            {copy.back}
          </Link>
        </p>
        <h1>{copy.title}</h1>
        <p className="muted">{copy.description}</p>
      </div>

      {readOnly ? (
        <StateMessage kind="warning">{copy.readOnly}</StateMessage>
      ) : !approved ? (
        <StateMessage kind="warning">{copy.notApproved}</StateMessage>
      ) : alreadyLinked ? (
        <StateMessage kind="info">{myStoreCopy[locale].directAlreadyLinked}</StateMessage>
      ) : (
        <DirectCreationForm
          suggestedName={displayName}
          suggestedUsername={`nkd_${randomBytes(8).toString("hex")}${purpose === "storefront" ? "s" : "m"}_bot`}
          managerUsername={managedBotUsername(purpose)}
          purpose={purpose}
          currentPathHref={currentPathHref}
          copy={copy}
        />
      )}

      {readOnly || !approved ? (
        <div className="link-panel">
          <p className="form-note">{copy.fallbackNote}</p>
          <p>
            <Link className="text-link" href={currentPathHref}>
              {copy.currentPath}
            </Link>
          </p>
        </div>
      ) : null}
    </div>
  );
}
