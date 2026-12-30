import { describe, expect, test } from "vitest";
import { normalizeStorefrontLabelOverrides, resolveStorefrontLabels, storefrontLabelKeys, storefrontLabelMaxLength } from "../../src/shared/storefront-labels";
import { matchStorefrontPreset, presetLabelOverrides, storefrontPresets } from "../../src/ui/merchant-v2/settings/storefront-presets";

describe("Merchant V2 text-only storefront presets", () => {
  test("every preset round-trips through the actual server normalizer and preserves all ten semantic keys", () => {
    for (const { id } of storefrontPresets) {
      const overrides = presetLabelOverrides(id);
      expect(normalizeStorefrontLabelOverrides(overrides)).toEqual(overrides);
      expect(matchStorefrontPreset(overrides)).toBe(id);
      for (const locale of ["ar", "en"] as const) {
        const resolved = resolveStorefrontLabels(overrides, locale);
        expect(Object.keys(resolved)).toEqual([...storefrontLabelKeys]);
        expect(Object.values(resolved).every((label) => label.length > 0 && label.length <= storefrontLabelMaxLength)).toBe(true);
      }
    }
  });
  test("manual text and malformed drafts are not falsely marked as matches", () => {
    expect(matchStorefrontPreset({})).toBe("general");
    const courses = presetLabelOverrides("courses");
    expect(matchStorefrontPreset({ ...courses, en: { ...courses.en, browse: "My academy" } })).toBeNull();
    expect(matchStorefrontPreset({ en: { checkoutStart: "Already paid" } })).toBeNull();
    expect(presetLabelOverrides("courses").en?.browse).toBe("All courses");
  });
  test("a preset is freshly normalized and does not mutate another selection", () => {
    const courses = presetLabelOverrides("courses");
    const services = presetLabelOverrides("services");
    courses.en!.browse = "Changed manually";
    expect(presetLabelOverrides("courses").en?.browse).toBe("All courses");
    expect(services.en?.browse).toBe("All services");
    expect(presetLabelOverrides("general")).toEqual({});
  });
});
