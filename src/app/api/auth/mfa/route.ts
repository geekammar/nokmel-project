import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson, clearSessionCookies, setMfaPendingCookie, setSessionCookies } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, readJsonObject } from "@/http/request";
import {
  AppError, cancelMfaChallenge, finishFounderEnrollment, finishFounderRecovery, recoverFounder,
  startFounderEnrollment, verifyFounderLogin,
} from "@/modules/identity";
import { MFA_PENDING_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const preauthToken = assertPreauthCsrf(request);
    const body = await readJsonObject(request, 1024);
    const token = request.cookies.get(MFA_PENDING_COOKIE)?.value;
    const input = { token, preauthToken, code: body.code };
    const db = database();

    switch (body.action) {
      case "verify": {
        const { session, returnPath } = await verifyFounderLogin(db, input);
        const response = apiJson({ redirectTo: returnPath });
        setMfaPendingCookie(response);
        setSessionCookies(response, session);
        return response;
      }
      case "activate":
      case "recover": {
        const result = body.action === "activate"
          ? await startFounderEnrollment(db, input)
          : await recoverFounder(db, input);
        const response = apiJson({ seed: result.seed });
        clearSessionCookies(response);
        setMfaPendingCookie(response, result.token);
        return response;
      }
      case "confirm-initial":
      case "enroll": {
        const result = body.action === "confirm-initial"
          ? await finishFounderEnrollment(db, input)
          : await finishFounderRecovery(db, input);
        const response = apiJson(result);
        clearSessionCookies(response);
        setMfaPendingCookie(response);
        return response;
      }
      case "cancel": {
        await cancelMfaChallenge(db, token, preauthToken);
        const response = apiJson({ ok: true });
        setMfaPendingCookie(response);
        return response;
      }
      default:
        throw new AppError("invalid_input", 400, { field: "action" });
    }
  } catch (error) {
    return apiError(error);
  }
}
