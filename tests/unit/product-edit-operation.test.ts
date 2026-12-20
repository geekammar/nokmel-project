import { describe, expect, it } from "vitest";
import { productEditFailure, productEditReceipt, startProductEditOperation } from "../../src/ui/product-edit-operation";

describe("existing product operation recovery", () => {
  it("keeps an independent immutable copy of the submitted fields and image IDs", () => {
    const form = { name: "Before reply", priceMinor: 7500 };
    const images = ["first"];
    const attempt = startProductEditOperation("save", 6, "same-key", form, images);
    const request = JSON.stringify(attempt.payload);
    form.name = "Other input";
    images.push("other-image");
    expect(attempt.payload).toEqual({
      name: "Before reply", priceMinor: 7500, imageMediaIds: ["first"], expectedRevision: 6, operationKey: "same-key",
    });
    expect(Object.isFrozen(attempt.payload)).toBe(true);
    expect(Object.isFrozen(attempt.payload.imageMediaIds)).toBe(true);
    expect(JSON.stringify(attempt.payload)).toBe(request);
  });

  it.each([["save", "draft"], ["publish", "published"], ["archive", "archived"]] as const)(
    "%s confirms its exact product revision and never adopts an unrelated or newer product",
    (action, status) => {
      const attempt = startProductEditOperation(action, 6, "same-key");
      const product = { id: "product", revision: 7, status, imageMediaIds: [] };
      expect(productEditReceipt(attempt, "product", product)).toBe("confirmed");
      expect(productEditReceipt(attempt, "product", { ...product, revision: 8 })).toBe("review");
      expect(productEditReceipt(attempt, "other-product", product)).toBe("review");
      expect(productEditReceipt(attempt, "product", undefined)).toBe("unknown");
      if (action !== "save") expect(productEditReceipt(attempt, "product", { ...product, status: "draft" })).toBe("review");
    },
  );

  it("holds tracked save and clean publish on independent stock changes, even at the exact revision", () => {
    const save = startProductEditOperation("save", 6, "save-key", { onHand: 4 });
    const publish = startProductEditOperation("publish", 6, "publish-key");
    const item = { id: "product", revision: 7, status: "published", imageMediaIds: [], onHand: 4 };
    expect(productEditReceipt(save, "product", item)).toBe("confirmed");
    expect(productEditReceipt(save, "product", { ...item, onHand: 3 })).toBe("review");
    expect(productEditReceipt(save, "product", { ...item, onHand: undefined })).toBe("unknown");
    expect(productEditReceipt(publish, "product", item, 4)).toBe("confirmed");
    expect(productEditReceipt(publish, "product", { ...item, onHand: 3 }, 4)).toBe("review");
    expect(productEditReceipt(publish, "product", { ...item, onHand: 3 })).toBe("confirmed");
    expect(publish.payload).not.toHaveProperty("onHand");
  });

  it.each([
    ["network", false, "unknown"], ["internal", false, "unknown"],
    ["offline_before_send", false, "definite"], ["offline_before_send", true, "unknown"],
    ["invalid_input", false, "definite"], ["stale_revision", false, "review"],
    ["conflict", true, "review"], ["unauthorized", true, "review"],
  ] as const)("%s (retrying=%s) → %s", (code, retrying, resolution) => {
    expect(productEditFailure(code, retrying)).toBe(resolution);
  });
});
