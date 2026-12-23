import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Nokmel Deep Sapphire Brand Kit v2.1 FULL, 01_MASTER_VECTOR and
// 02_APP_ICONS. These are the owner-supplied mark and favicon bytes, not a
// newly generated/retraced logo. PWA icons are separately tested in browser.
const approvedAssets = {
  "nokmel-mark-light-surface.svg": "dc25b6fb3444cac76e278a80adde38a3370768f68c8215b279db87d12e27fc85",
  "nokmel-mark-dark-surface.svg": "eb3cdacf8572ac34787226953fe473f09a82a5029312e19a44913f07c8ee49ab",
  "favicon.ico": "98065cdb3eac2625c2d6622ce2ebd7dd6789a29faae75e20e23ef68b73acc1d5",
};

for (const [name, digest] of Object.entries(approvedAssets)) {
  test(`preserves the supplied brand asset ${name}`, () => {
    const bytes = readFileSync(new URL(`../../public/${name}`, import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
  });
}
