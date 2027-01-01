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

// Telegram alone checks availability. Keep suggestions short and editable.
function storeStem(name: string, nameEn?: string | null) {
  return ((nameEn ? latinStem(nameEn) : "") || latinStem(name) || "nokmel").slice(0, 16);
}

export function suggestedStoreBotUsername(name: string, nameEn?: string | null): string {
  const stem = storeStem(name, nameEn);
  return stem + (stem.length < 2 ? "storebot" : "bot");
}

export function suggestedAssistantUsername(name: string, nameEn?: string | null): string {
  return storeStem(name, nameEn) + "agentbot";
}

// Before proof the unique database key identifies an attempt, not a bot.
// ':' is outside Telegram's alphabet. Older rows and proven identities are plain.
export function creationUsername(key: string): string {
  return key.split(":", 1)[0];
}
