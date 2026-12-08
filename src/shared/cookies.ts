export const SESSION_COOKIE =
  process.env.NODE_ENV === "production" ? "__Host-nokmel_session" : "nokmel_session";
export const CSRF_COOKIE =
  process.env.NODE_ENV === "production" ? "__Host-nokmel_csrf" : "nokmel_csrf";
export const PREAUTH_COOKIE =
  process.env.NODE_ENV === "production" ? "__Host-nokmel_preauth" : "nokmel_preauth";
export const MFA_PENDING_COOKIE =
  process.env.NODE_ENV === "production" ? "__Host-nokmel_mfa_pending" : "nokmel_mfa_pending";
export const CSRF_HEADER = "x-nokmel-csrf";

export function sessionCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export function csrfCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export function preauthCookieOptions() {
  return {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 60 * 60,
  };
}
