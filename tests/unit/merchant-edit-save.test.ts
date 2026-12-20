import { expect, test } from "vitest";
import { ApiClientError } from "../../src/ui/api";
import { editIntent, editSaveFailure, isEligibleEditRead, isExactEditResult, needsEditReview } from "../../src/ui/merchant-edit-save";

test("an uncertain edit permits only the original resource, payload and revision", () => {
  const path = "/api/stores/store/categories/row";
  const original = { nameAr: "عطور", enabled: true, expectedRevision: 3 };
  const recovery = { kind: "uncertain", intent: editIntent(path, original), checked: false } as const;
  expect(needsEditReview(recovery, editIntent(path, { ...original }))).toBe(false);
  expect(needsEditReview(recovery, editIntent(path, { ...original, nameAr: "غيرت رأيي" }))).toBe(true);
  expect(needsEditReview(recovery, editIntent(path, { ...original, enabled: false }))).toBe(true);
  expect(needsEditReview(recovery, editIntent(path, { ...original, expectedRevision: 4 }))).toBe(true);
  expect(needsEditReview(recovery, editIntent(path + "-other", original))).toBe(true);
  expect(needsEditReview({ kind: "review" }, editIntent(path, original))).toBe(true);
});

test("a newer or foreign live row returned from a receipt is not an exact success", () => {
  const row = { id: "row", storeId: "store", revision: 4 };
  expect(isExactEditResult(row, "row", "store", 3)).toBe(true);
  expect(isExactEditResult({ ...row, revision: 5 }, "row", "store", 3)).toBe(false);
  expect(isExactEditResult({ ...row, storeId: "other-store" }, "row", "store", 3)).toBe(false);
  expect(isExactEditResult({ ...row, id: "other-row" }, "row", "store", 3)).toBe(false);
  expect(isExactEditResult(undefined, "row", "store", 3)).toBe(false);
});

test("transport ambiguity preserves a command; conflicts require review and a first known-offline tap never queues", () => {
  expect(editSaveFailure(new ApiClientError("network"), false)).toBe("uncertain");
  expect(editSaveFailure(new ApiClientError("internal"), false)).toBe("uncertain");
  expect(editSaveFailure(new ApiClientError("offline_before_send"), false)).toBe("error");
  expect(editSaveFailure(new ApiClientError("offline_before_send"), true)).toBe("uncertain");
  expect(editSaveFailure(new ApiClientError("invalid_input"), false)).toBe("error");
  expect(editSaveFailure(new ApiClientError("forbidden"), true)).toBe("review");
  expect(editSaveFailure(new ApiClientError("stale_revision"), false)).toBe("review");
  expect(editSaveFailure(new ApiClientError("conflict"), false)).toBe("review");
});

test("read-before-retry permits only the original revision or one possible just-committed revision", () => {
  const row = { id: "row", storeId: "store", revision: 3 };
  expect(isEligibleEditRead(row, "row", "store", 3)).toBe(true);
  expect(isEligibleEditRead({ ...row, revision: 4 }, "row", "store", 3)).toBe(true);
  expect(isEligibleEditRead({ ...row, revision: 5 }, "row", "store", 3)).toBe(false);
  expect(isEligibleEditRead({ ...row, revision: 2 }, "row", "store", 3)).toBe(false);
  expect(isEligibleEditRead({ ...row, storeId: "other" }, "row", "store", 3)).toBe(false);
});
