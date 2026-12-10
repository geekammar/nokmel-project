import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { database } from "@/db/client";
import { authenticateSession, requirePlatformAdmin, type Principal } from "@/modules/identity";
import { CSRF_COOKIE, SESSION_COOKIE } from "@/shared/cookies";
import { assertReturnPath } from "@/http/return-path";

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

export async function requireAdminPage(locale: string, destination = `/${locale}/admin`): Promise<Principal> {
  const principal = await optionalPageSession();
  if (!principal) redirect(`/${locale}/login?next=${encodeURIComponent(destination)}`);
  if (!principal.isPlatformAdmin) redirect(`/${locale}/app`);
  return requirePlatformAdmin(principal);
}

export async function pageCsrfToken(locale: string): Promise<string> {
  const jar = await cookies();
  const token = jar.get(CSRF_COOKIE)?.value;
  if (!token) redirect(`/${locale}/login`);
  return token;
}

/** Server-only request scope. Never pass this token to a client component. */
export async function pageSessionToken(locale: string): Promise<string> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) redirect(`/${locale}/login`);
  return token;
}
