/** Readable, provider-compatible suggestions, not reservations on Telegram.
 * Prefer the merchant's own English spelling. For Arabic-only names, use
 * conservative local transliteration and a small set of common trade terms.
 * The provider remains the authority on availability; no paid translation API.
 */
const arabicTerms: Readonly<Record<string, string>> = {
  "للعطور": "perfumes", "عطور": "perfumes", "العطور": "perfumes",
  "للملابس": "clothing", "ملابس": "clothing", "الملابس": "clothing",
  "للهدايا": "gifts", "هدايا": "gifts", "الهدايا": "gifts",
  "للزهور": "flowers", "زهور": "flowers", "الزهور": "flowers",
  "للحلويات": "sweets", "حلويات": "sweets", "الحلويات": "sweets",
  "متجر": "store", "المتجر": "store", "و": "and",
};
const arabicLetters: Readonly<Record<string, string>> = {
  "ا": "a", "أ": "a", "إ": "i", "آ": "a", "ٱ": "a", "ب": "b", "ت": "t",
  "ث": "th", "ج": "j", "ح": "h", "خ": "kh", "د": "d", "ذ": "dh",
  "ر": "r", "ز": "z", "س": "s", "ش": "sh", "ص": "s", "ض": "d",
  "ط": "t", "ظ": "z", "ع": "a", "غ": "gh", "ف": "f", "ق": "q",
  "ك": "k", "ل": "l", "م": "m", "ن": "n", "ه": "h", "و": "w",
  "ي": "y", "ى": "a", "ة": "a", "ؤ": "w", "ئ": "y", "ء": "",
  "پ": "p", "چ": "ch", "گ": "g", "ڤ": "v",
};
function latinStem(value: string): string {
  // Remove Arabic vocalisation before transliteration, retaining hamza letters.
  const clean = value.normalize("NFKC").replace(/[\u064B-\u065F\u0670\u0640]/g, "");
  return clean.split(/[^\p{L}\p{N}]+/u).map(word => {
    if (Object.hasOwn(arabicTerms, word)) return arabicTerms[word];
    return Array.from(word).map(letter => Object.hasOwn(arabicLetters, letter)
      ? arabicLetters[letter] : letter.normalize("NFKD").replace(/[^a-zA-Z0-9]/g, "")).join("");
  }).join("").toLowerCase().replace(/^[^a-z]+/, "");
}

/** Exact lowercase storage matches normalized Telegram events.
 * Prefer name+bot, then name+storebot on a local conflict. A short
 * discriminator is needed only after both readable suggestions conflict.
 * Telegram remains the authority on actual username availability.
 */
export function suggestedStoreBotUsername(name: string, nameEn?: string | null, retry = 0, discriminator = ""): string {
  const stem = (nameEn ? latinStem(nameEn) : "") || latinStem(name) || "nokmel";
  const suffix = retry === 0 && stem.length >= 2 ? "bot" : "storebot";
  const tail = retry >= 2 ? discriminator.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) : "";
  const prefix = stem.slice(0, 32 - suffix.length - tail.length);
  return prefix + tail + suffix;
}

/** Keep the Telegram bot suffix intact as local conflicts add digits. */
export function suggestedAssistantUsername(name: string, nameEn?: string | null, digits = ""): string {
  const stem = (nameEn ? latinStem(nameEn) : "") || latinStem(name) || "nokmel";
  const tail = digits.replace(/\D/g, "").slice(0, 4);
  return stem.slice(0, 16 - tail.length) + tail + "agentbot";
}
