import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { apiError, apiJson, setSessionCookies } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, clientIpHash, readJsonObject } from "@/http/request";
import { assertReturnPath } from "@/http/return-path";
import { AppError, signIn } from "@/modules/identity";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertPreauthCsrf(request);
    const body = await readJsonObject(request);
    const locale = body.locale;
    if (typeof locale !== "string" || !isLocale(locale)) {
      throw new AppError("invalid_input", 400, { field: "locale" });
    }
    // The destination is re-validated here: the form value is never trusted.
    const returnTo = assertReturnPath(body.next, locale);

    const result = await signIn(database(), {
      email: body.email,
      password: body.password,
      ipHash: clientIpHash(request),
    });

    const response = apiJson({
      redirectTo: returnTo ?? `/${locale}/${result.user.isPlatformAdmin ? "admin" : "app"}`,
    });
    setSessionCookies(response, result.session);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
