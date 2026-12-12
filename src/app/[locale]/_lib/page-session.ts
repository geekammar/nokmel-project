import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { database } from "@/db/client";
import { authenticateSession, requirePlatformAdmin, type Principal } from "@/modules/identity";
import { CSRF_COOKIE, SESSION_COOKIE } from "@/shared/cookies";
import { assertReturnPath, assertFounderDestination, founderLoginHref, FOUNDER_RETURN_CONTEXT_HEADER } from "@/http/return-path";

export async function optionalPageSession(): Promise<Principal | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return authenticateSession(database(), token);
}

export async function requireUserPage(locale: string, destination?: string): Promise<Principal> {
  const principal = await optionalPageSession();
  if (!principal) {
    const next = destination ? assertReturnPath(destination, locale) : null;
    redirect(next ? `/${locale}/login?next=${encodeURIComponent(next)}` : `/${locale}/login`);
  }
  return principal;
}

export async function redirectFounderLogin(locale: string, destination = `/${locale}/admin`): Promise<never> {
  const requested = (await headers()).get(FOUNDER_RETURN_CONTEXT_HEADER);
  redirect(founderLoginHref(locale, assertFounderDestination(requested, locale) ?? destination));
}

export async function requireAdminPage(locale: string, destination = `/${locale}/admin`): Promise<Principal> {
  const principal = await optionalPageSession();
  if (!principal) return redirectFounderLogin(locale, destination);
  if (!principal.isPlatformAdmin) redirect(`/${locale}/app`);
  return requirePlatformAdmin(principal);
}

export async function pageCsrfToken(locale: string, founder = false): Promise<string> {
  const jar = await cookies();
  const token = jar.get(CSRF_COOKIE)?.value;
  if (!token && founder) await redirectFounderLogin(locale);
  if (!token) redirect(`/${locale}/login`);
  return token;
}

/** Server-only request scope. Never pass this token to a client component. */
export async function pageSessionToken(locale: string, founder = false): Promise<string> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token && founder) await redirectFounderLogin(locale);
  if (!token) redirect(`/${locale}/login`);
  return token;
}
