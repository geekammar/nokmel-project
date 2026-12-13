"use client";

import type { FounderConsoleCopy } from "@/i18n/founder-console";
import type { IdentityCopy } from "@/i18n/identity";
import type { Locale } from "@/i18n/locale";
import { FounderConfirmAction } from "./founder-confirm-action";

export function RevokeInvitationButton({
  invitationId,
  targetEmail,
  targetRoleLabel,
  locale,
  csrf,
  copy,
  teamCopy,
  errors,
}: {
  invitationId: string;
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
      endpoint={`/api/admin/invitations/${invitationId}/revoke`}
      locale={locale}
      csrf={csrf}
      triggerLabel={copy.revoke}
      pendingLabel={copy.revoking}
      dialogTitle={teamCopy.revokeTitle}
      dialogBody={teamCopy.revokeBody}
      confirmLabel={teamCopy.revokeConfirm}
      cancelLabel={teamCopy.cancel}
      targetEmail={targetEmail}
      targetRoleLabel={targetRoleLabel}
      errors={errors}
      restoreFallbackId="invitations-title"
      danger
    />
  );
}
