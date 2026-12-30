import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  clearAllUncertainOperations,
  clearUncertainOperation,
  getOtherScopeHoldSignature,
  getUncertainEpoch,
  hasOtherScopeUncertainOperation,
  hasUncertainHoldId,
  hasUncertainOperation,
  setUncertainOperation,
} from "../../src/ui/api";
import { MERCHANT_RECOVERY_OPERATION_MATRIX } from "../../src/ui/merchant-v2/platform/recovery-contracts";

describe("MERCHANT-V2-08B / 08B-R1: recovery contract matrix & lifecycle drift checks", () => {
  it("verifies every declared routeFile and componentPath exists on disk", () => {
    for (const op of MERCHANT_RECOVERY_OPERATION_MATRIX) {
      expect(existsSync(op.routeFile), `missing routeFile for ${op.id}: ${op.routeFile}`).toBe(true);
      expect(existsSync(op.componentPath), `missing componentPath for ${op.id}: ${op.componentPath}`).toBe(true);
    }
  });

  it("matches idempotencyMechanism verbatim against actual API route handlers", () => {
    for (const op of MERCHANT_RECOVERY_OPERATION_MATRIX) {
      const routeSource = readFileSync(op.routeFile, "utf8");
      const routeAcceptsOpKey = /\boperationKey\b/.test(routeSource);
      if (op.idempotencyMechanism === "operationKey") {
        expect(
          routeAcceptsOpKey,
          `DRIFT: ${op.id} declares operationKey but ${op.routeFile} does not accept operationKey`,
        ).toBe(true);
      } else {
        expect(
          routeAcceptsOpKey,
          `DRIFT: ${op.id} declares idempotencyMechanism=none but ${op.routeFile} accepts operationKey`,
        ).toBe(false);
      }
    }
  });

  it("includes previously missing operations and separates managed-bot actions", () => {
    const ids = new Set(MERCHANT_RECOVERY_OPERATION_MATRIX.map((op) => op.id));
    expect(ids.has("conversation_status")).toBe(true);
    expect(ids.has("conversation_pairing")).toBe(true);
    expect(ids.has("managed_bot_status_poll")).toBe(true);
    expect(ids.has("managed_bot_start")).toBe(true);
    expect(ids.has("managed_bot_provision")).toBe(true);
    expect(ids.has("managed_bot_recover_existing")).toBe(true);
    expect(ids.has("managed_bot_resume")).toBe(true);
    expect(ids.has("cod_config")).toBe(true);
    expect(ids.has("wallet_config")).toBe(true);
    expect(ids.has("settings_storefront_save")).toBe(true);
    expect(ids.has("sales_process_save")).toBe(true);
    expect(ids.has("shipping_fulfillment_save")).toBe(true);
  });

  it("proves F-004: managed-bot status polling uses postReadOnlyManagedBotStatus, not postJson", () => {
    const panel = readFileSync("src/ui/merchant-v2/telegram/managed-bot-panel-v2.tsx", "utf8");
    expect(panel).toContain("postReadOnlyManagedBotStatus");
    expect(panel).not.toMatch(/postJson[\s\S]{0,120}action:\s*"status"/);
  });

  it("verifies 08B-R1 FIX 01: cover upload uses single per-operationKey hold identity and discard path", () => {
    const cover = readFileSync("src/ui/merchant-v2/settings/media-cover-field-v2.tsx", "utf8");
    expect(cover).not.toMatch(/const holdId = `media:\$\{storeId\}:store_cover`/);
    expect(cover).not.toContain("setUncertainOperation");
    expect(cover).toContain("m47-discard-upload");
    expect(cover).toContain("getUncertainEpoch");
  });

  it("verifies 08B-R1 FIX 02: product edit sets hold on unknown HTTP receipt and offers abandon action", () => {
    const prodEdit = readFileSync("src/ui/merchant-v2/catalog/product-edit-view.tsx", "utf8");
    expect(prodEdit).toMatch(/receipt === "unknown"[\s\S]{0,220}setUncertainOperation/);
    expect(prodEdit).toContain("product-recovery-abandon");
    const catMgr = readFileSync("src/ui/merchant-v2/catalog/category-manager-view.tsx", "utf8");
    expect(catMgr).toContain("category-move-abandon");
    const editSave = readFileSync("src/ui/merchant-edit-save.tsx", "utf8");
    expect(editSave).toContain("edit-recovery-dismiss");
  });

  it("verifies 08B-R1 FIX 03: all async recovery owners guard against stale recoveryEpoch", () => {
    for (const file of [
      "src/ui/merchant-v2/orders/order-actions-v2.tsx",
      "src/ui/merchant-v2/orders/payment-review-panel-v2.tsx",
      "src/ui/merchant-v2/orders/order-decision-recovery-v2.tsx",
      "src/ui/merchant-v2/settings/media-cover-field-v2.tsx",
      "src/ui/use-product-gallery.ts",
      "src/ui/merchant-v2/telegram/managed-bot-panel-v2.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, `${file} must guard async mutations with getUncertainEpoch()`).toContain("getUncertainEpoch");
    }
    const managed = readFileSync("src/ui/merchant-v2/telegram/managed-bot-panel-v2.tsx", "utf8");
    expect(managed).toContain("canReloadSafely(storeId)");
    expect(managed).not.toContain("window.location.reload");
    expect(managed).toContain("managed-bot-recovery-dismiss");
  });

  it("verifies epoch-guarded hold ops and non-leaking other-scope signature invalidation", () => {
    clearAllUncertainOperations();
    const epoch1 = getUncertainEpoch();

    setUncertainOperation({ id: "op-a", scope: "store-secret-alpha", domain: "catalog" }, epoch1);
    expect(hasUncertainOperation("store-secret-alpha")).toBe(true);
    expect(hasUncertainOperation("store-b")).toBe(false);
    expect(hasOtherScopeUncertainOperation("store-b")).toBe(true);
    expect(hasOtherScopeUncertainOperation("store-secret-alpha")).toBe(false);

    const sig1 = getOtherScopeHoldSignature("store-b");
    expect(sig1).toMatch(/^h\d+$/);
    expect(sig1).not.toContain("store-secret-alpha");
    expect(sig1).not.toContain("catalog");

    // A second independent hold in another store changes the signature so old M89 ack expires.
    setUncertainOperation({ id: "op-a2", scope: "store-secret-alpha", domain: "settings" }, epoch1);
    const sig2 = getOtherScopeHoldSignature("store-b");
    expect(sig2).not.toBe(sig1);
    expect(sig2).not.toContain("settings");

    // Resolving one hold in store-a does not clear the second independent hold.
    clearUncertainOperation("op-a", epoch1);
    expect(hasUncertainOperation("store-secret-alpha")).toBe(true);
    expect(hasUncertainHoldId("op-a")).toBe(false);
    expect(hasUncertainHoldId("op-a2")).toBe(true);

    // Session boundary bumps epoch and clears all holds.
    clearAllUncertainOperations();
    const epoch2 = getUncertainEpoch();
    expect(epoch2).toBeGreaterThan(epoch1);
    expect(hasUncertainOperation("store-secret-alpha")).toBe(false);
    expect(hasOtherScopeUncertainOperation("store-b")).toBe(false);
    expect(getOtherScopeHoldSignature("store-b")).toBe("");

    // Late set/clear using stale epoch1 are atomic no-ops.
    setUncertainOperation({ id: "late-op", scope: "store-secret-alpha", domain: "orders" }, epoch1);
    expect(hasUncertainOperation("store-secret-alpha")).toBe(false);

    setUncertainOperation({ id: "fresh-op", scope: "store-b", domain: "orders" }, epoch2);
    clearUncertainOperation("fresh-op", epoch1);
    expect(hasUncertainHoldId("fresh-op")).toBe(true);

    clearAllUncertainOperations();
  });
});
