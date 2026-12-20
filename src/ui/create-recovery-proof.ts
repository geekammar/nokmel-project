const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");

export async function canonicalDigest(canonical: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(canonical)));
}

export async function opaqueTabScope(prefix: string, domain: string, storeId: string, csrf: string) {
  return prefix + await canonicalDigest(JSON.stringify([domain, storeId, csrf]));
}

// Standard Web Crypto HMAC binds re-entered content to the old session/attempt.
// This local commitment is not authentication; don't send it or persist the key.
export async function sessionRecoveryProof(domain: string, scope: string, operationKey: string, canonical: string, csrf: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(csrf), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify([domain, scope, operationKey, canonical]))));
}
