// Accept unambiguous prices from Latin, Arabic-Indic and Persian keyboards.
function asciiDigits(value: string): string {
  return value.trim().replace(/[٠-٩۰-۹]/gu, char =>
    String((char.charCodeAt(0) & 0xf)));
}

export function parseStockInput(value: string): number | null {
  const digits = asciiDigits(value);
  if (!/^\d+$/u.test(digits)) return null;
  const count = Number(digits);
  return Number.isSafeInteger(count) ? count : null;
}

export function parseMoneyInput(value: string): number | null {
  const raw = asciiDigits(value);
  // A lone comma with one or two trailing digits is a decimal separator;
  // do not guess whether '1,234' meant 1234 or a mistyped decimal.
  let digits: string;
  if (/^\d+(?:[.,٫]\d{1,2})?$/u.test(raw)) {
    digits = raw.replace(/[,٫]/u, ".");
  } else if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/u.test(raw)) {
    digits = raw.replaceAll(",", "");
  } else if (/^\d{1,3}(?:٬\d{3})+(?:٫\d{1,2})?$/u.test(raw)) {
    digits = raw.replaceAll("٬", "").replace("٫", ".");
  } else {
    return null;
  }
  const [whole, fraction = ""] = digits.split(".");
  const minor = Number(whole + fraction.padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

export function moneyInputValue(minor: number): string {
  return (minor / 100).toFixed(2);
}

export function formatMoneyMinor(
  minor: number,
  locale: "ar" | "en",
  currency: "EGP",
): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(minor / 100);
}
