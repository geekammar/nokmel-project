import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { AppError, authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { issueDiscoveryLinkInvitation, issueInvitation, prepareInvitationRecipient, reissueInvitation } from "@/modules/stores";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/admin/stores/[storeId]/invitations">,
) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(
      await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value),
    );
    assertSessionCsrf(request, principal);
    requireFreshPlatformAdmin(principal);

    const { storeId } = await context.params;
    const body = await readJsonObject(request);
    const locale = body.locale;
    if (typeof locale !== "string" || !isLocale(locale)) {
      throw new AppError("invalid_input", 400, { field: "locale" });
    }

    const origin = process.env.APP_ORIGIN
      ? URL.parse(process.env.APP_ORIGIN)?.origin
      : new URL(request.url).origin;
    if (!origin) throw new AppError("internal", 500);

    const input = { storeId, ttlHours: body.ttlHours, operationKey: body.operationKey };
    const reissuing = body.previousInvitationId !== undefined;
    const preparing = body.prepareRecipientFor !== undefined;
    if ((reissuing || preparing) && (body.email !== undefined || body.role !== undefined)
      || preparing && (reissuing || input.ttlHours !== undefined)) {
      throw new AppError("invalid_input", 400);
    }
    const linkOnly = body.linkOnly === true;
    if (linkOnly && (!reissuing || preparing || body.email !== undefined || body.role !== undefined)) throw new AppError("invalid_input", 400);
    const result = linkOnly
      ? await issueDiscoveryLinkInvitation(db, principal, { ...input, previousInvitationId: body.previousInvitationId })
      : preparing
      ? await prepareInvitationRecipient(db, principal, { ...input, invitationId: body.prepareRecipientFor })
      : reissuing
        ? await reissueInvitation(db, principal, { ...input, invitationId: body.previousInvitationId })
        : await issueInvitation(db, principal, { ...input, email: body.email, role: body.role });

    return apiJson(
      {
        invitation: result.invitation,
        inviteUrl: result.token ? `${origin}/${locale}/invite#${result.token}` : null,
        verificationCode: result.verificationCode,
        replayed: result.replayed,
      },
      result.replayed ? 200 : 201,
    );
  } catch (error) {
    return apiError(error);
  }
}
