"use client";

import type { FounderConsoleCopy } from "@/i18n/founder-console";
import type { IdentityCopy } from "@/i18n/identity";
import type { Locale } from "@/i18n/locale";
import { FounderConfirmAction } from "./founder-confirm-action";

export function DisableUserButton({
  userId,
  targetEmail,
  targetRoleLabel,
  locale,
  csrf,
  copy,
  teamCopy,
  errors,
}: {
  userId: string;
  targetEmail?: string;
  targetRoleLabel?: string;
  locale: Locale;
  csrf: string;
  copy: IdentityCopy["admin"];
  teamCopy: FounderConsoleCopy["team"];
  errors: IdentityCopy["errors"];
}) {
  return (
    <FounderConfirmAction
      endpoint={`/api/admin/users/${userId}/disable`}
      locale={locale}
      csrf={csrf}
      triggerLabel={copy.disable}
      pendingLabel={copy.disabling}
      dialogTitle={teamCopy.disableTitle}
      dialogBody={teamCopy.disableBody}
      confirmLabel={teamCopy.disableConfirm}
      cancelLabel={teamCopy.cancel}
      targetEmail={targetEmail}
      targetRoleLabel={targetRoleLabel}
      errors={errors}
      restoreFallbackId="members-title"
      danger
    />
  );
}
