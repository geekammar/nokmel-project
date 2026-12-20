import { describe, expect, it } from "vitest";
import { assessLegacyProduct, classifyLegacyField } from "../../src/modules/catalog/classify-legacy-content";

describe("per-field legacy content preflight (no automatic decisions)", () => {
  it.each([
    [null, "", { kind: "empty" }], ["", null, { kind: "empty" }],
    ["اسم", "", { kind: "single", candidate: "ar" }],
    [null, "Name", { kind: "single", candidate: "en" }],
    ["س", "س", { kind: "identical", needsLocaleDecision: true }],
    ["   ", "  ", { kind: "ambiguous" }], ["A", "A ", { kind: "ambiguous" }],
    ["Café", "Cafe\u0301", { kind: "ambiguous" }],
    ["زيت", "Oil", { kind: "ambiguous" }],
  ] as const)("classifies both raw slots exactly", (ar, en, expected) => {
    expect(classifyLegacyField({ ar, en })).toEqual(expected);
  });
  it("independently assesses each field without leaking its content", () => {
    expect(assessLegacyProduct({
      name: { ar: "زيت", en: "Oil" }, description: { ar: null, en: "Private original" },
    })).toEqual({ name: { kind: "ambiguous" }, description: { kind: "single", candidate: "en" } });
  });
});
