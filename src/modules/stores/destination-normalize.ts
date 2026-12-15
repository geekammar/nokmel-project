/**
 * Canonical free-text destination normalization shared by the buyer-side
 * shipping-zone search and the merchant-side conflict detection.
 *
 * Normalization is deliberately conservative: it collapses Arabic diacritics,
 * tatweel, letter variants (أإآٱ → ا, ى → ي, ة → ه), the definite article
 * prefix «ال», casing, whitespace and Unicode NFKC differences. It does NOT
 * resolve geographic aliases, translations or hierarchical overlaps
 * (e.g. «القاهرة» vs «مصر» or «Cairo» vs «القاهرة» remain distinct), and it
 * performs no geocoding. Callers must not claim otherwise.
 */
export function normalizeDestination(value: string): string {
  return value.normalize("NFKC").toLowerCase()
    .replace(/[\u0640\u064b-\u065f\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/(?:^| )ال(?=\p{Script=Arabic}{2})/gu, (article) => article.startsWith(" ") ? " " : "");
}
