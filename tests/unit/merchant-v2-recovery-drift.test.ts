import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  clearAllUncertainOperations,
  clearUncertainOperation,
  getUncertainEpoch,
  hasOtherScopeUncertainOperation,
  hasUncertainOperation,
  setUncertainOperation,
} from "../../src/ui/api";
import { MERCHANT_RECOVERY_OPERATION_MATRIX } from "../../src/ui/merchant-v2/platform/recovery-contracts";

describe("MERCHANT-V2-08B F-003: recovery contract matrix drift checks", () => {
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

  it("verifies recovery hold isolation, other-scope flag, and epoch bump on clearAll", () => {
    clearAllUncertainOperations();
    const epochBefore = getUncertainEpoch();

    setUncertainOperation({ id: "op-a", scope: "store-a", domain: "catalog" });
    expect(hasUncertainOperation("store-a")).toBe(true);
    expect(hasUncertainOperation("store-b")).toBe(false);
    expect(hasOtherScopeUncertainOperation("store-b")).toBe(true);
    expect(hasOtherScopeUncertainOperation("store-a")).toBe(false);

    // Resolving one hold in store-a does not clear a second independent hold.
    setUncertainOperation({ id: "op-a2", scope: "store-a", domain: "settings" });
    clearUncertainOperation("op-a");
    expect(hasUncertainOperation("store-a")).toBe(true);

    clearAllUncertainOperations();
    expect(getUncertainEpoch()).toBeGreaterThan(epochBefore);
    expect(hasUncertainOperation("store-a")).toBe(false);
    expect(hasOtherScopeUncertainOperation("store-b")).toBe(false);
  });
});
