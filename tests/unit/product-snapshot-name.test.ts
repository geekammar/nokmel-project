import { expect, it } from "vitest";
import { displaySnapshotName, quoteNameSnapshot, snapshotProductName } from "../../src/shared/product-name-snapshot";
import { contextLabel } from "../../src/modules/channels/conversations/relay-copy";

it("reads an original without inventing another translation and marks cross-language display", () => {
  const name = snapshotProductName({ name: "شاي", nameLocale: "ar", nameAr: "قديم", nameEn: "Old" });
  expect(name).toEqual({ name: "شاي", nameLocale: "ar" });
  expect(displaySnapshotName(name, "ar")).toBe("شاي");
  expect(contextLabel({ kind: "product", ...name }, "en")).toBe("شاي (Arabic)");
});
it("keeps both genuine historic labels, does not guess the author language and refuses broken shapes", () => {
  const old = { nameAr: "ياسمين", nameEn: "Jasmine" };
  expect(snapshotProductName(old)).toEqual(old);
  expect(contextLabel({ kind: "product", ...old }, "en")).toBe("Jasmine");
  expect(contextLabel({ kind: "product", ...old }, "ar")).toBe("ياسمين");
  expect(() => snapshotProductName({ name: "No locale" })).toThrow();
});

it("only nameless old quotes fall back to the matching product; malformed partial titles fail closed", () => {
  const fallback = {name: "Tea", nameLocale: "en" as const};
  expect(quoteNameSnapshot({}, fallback)).toEqual(fallback);
  expect(quoteNameSnapshot({})).toBeNull();
  expect(() => quoteNameSnapshot({name: "No locale"}, fallback)).toThrow();
});
