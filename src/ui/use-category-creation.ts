"use client";

import { useEffect, useRef, useState } from "react";
import { CATEGORY_CREATE_EXPECTED_HEADER, CATEGORY_CREATE_RECEIPT_HEADER, type CategoryCreateInput } from "@/shared/category-create-recovery";
import { ApiClientError, clearUncertainOperation, getJson, postJson } from "./api";
import {
  categoryCreateExpected, categoryCreateProof, categoryCreateScope, checkpointCategoryCreate,
  exactCategoryCreateInput, finishCategoryCreate, freezeCategoryCreate, readCategoryCreateMarker,
  type CategoryCreateMarker, type FrozenCategoryCreate,
} from "./category-create-tab";
import { useWorkspaceSlot } from "./workspace-drafts";

type CreatedCategory = {
  id: string;
  storeId: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  enabled: boolean;
  revision: number;
  automaticLink: boolean;
};
type Step = "loading" | "ready" | "check" | "retry" | "reenter" | "mismatch" | "confirm" | "review" | "storage";
type Result = { kind: "saved"; category: CreatedCategory } | { kind: "error"; error: unknown } | { kind: "ignored" };
const ignore: Result = { kind: "ignored" };

export function isConfirmedCreatedCategory(value: unknown, storeId: string): value is CreatedCategory {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<CreatedCategory>;
  return row.storeId === storeId && typeof row.id === "string" &&
    /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(row.id) &&
    typeof row.slug === "string" && typeof row.nameAr === "string" && typeof row.nameEn === "string" &&
    typeof row.enabled === "boolean" && typeof row.automaticLink === "boolean" && row.revision === 0;
}

export function useCategoryCreation({ enabled, storeId, csrf }: { enabled: boolean; storeId: string; csrf: string }) {
  const endpoint = `/api/stores/${storeId}/categories`;
  const slot = useWorkspaceSlot<FrozenCategoryCreate>("category-creation");
  const scopeRef = useRef<string | null>(null);
  const lock = useRef(false);
  const [step, setStep] = useState<Step>("loading");
  const [pending, setPending] = useState(false);
  const [confirmed, setConfirmed] = useState<CreatedCategory | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let mounted = true;
    categoryCreateScope(storeId, csrf).then(scope => {
      if (!mounted) return;
      scopeRef.current = scope;
      setStep(readCategoryCreateMarker(scope) === null ? "ready" : "check");
    }).catch(() => { if (mounted) setStep("storage"); });
    return () => { mounted = false; scopeRef.current = null; };
  }, [enabled, storeId, csrf]);

  async function run(input: CategoryCreateInput): Promise<Result> {
    const scope = scopeRef.current;
    if (!scope || lock.current || step === "loading" || step === "storage" || step === "review") return ignore;
    const current = () => scopeRef.current === scope;
    let marker: CategoryCreateMarker | null = null;
    let first = false;
    lock.current = true;
    setPending(true);

    const confirmsIntent = async (category: CreatedCategory, receipt: CategoryCreateMarker) => {
      // A restored scope can check the committed row without storing its
      // original labels or leaking an operation's expectation in a URL.
      const originalIntent = { ...category, slug: category.automaticLink ? undefined : category.slug };
      return await categoryCreateProof(csrf, scope, receipt.key, originalIntent) === receipt.proof;
    };

    const holdId = `category-create:${storeId}`;
    const complete = (receipt: CategoryCreateMarker) => {
      finishCategoryCreate(scope, receipt);
      clearUncertainOperation(holdId);
      if (exactCategoryCreateInput(slot.read(), scope, receipt)) slot.clear();
      setConfirmed(null);
      setStep("ready");
    };

    try {
      marker = readCategoryCreateMarker(scope);
      if (!marker) {
        if (step !== "ready") { setStep("review"); return ignore; }
        const key = crypto.randomUUID();
        marker = { key, proof: await categoryCreateProof(csrf, scope, key, input) };
        if (!current()) return ignore;
        try { checkpointCategoryCreate(scope, marker); }
        catch { setStep("storage"); return ignore; }
        slot.write(freezeCategoryCreate(scope, marker, input));
        first = true;
      }

      let savedInput = exactCategoryCreateInput(slot.read(), scope, marker);
      if (step === "reenter" || step === "mismatch") {
        const proof = await categoryCreateProof(csrf, scope, marker.key, input);
        if (!current()) return ignore;
        if (proof !== marker.proof) { setStep("mismatch"); return ignore; }
        slot.write(freezeCategoryCreate(scope, marker, input));
        savedInput = exactCategoryCreateInput(slot.read(), scope, marker);
      }
      if (savedInput && (first || step === "retry")) {
        const response = await postJson<{ category?: unknown }>(endpoint, { ...savedInput, operationKey: marker.key }, {
          csrf,
          timeoutMs: 15_000,
          uncertainHold: { id: holdId, scope: storeId, domain: "catalog" },
        });
        if (!current()) return ignore;
        if (!isConfirmedCreatedCategory(response?.category, storeId) || !await confirmsIntent(response.category, marker)) {
          throw new ApiClientError("conflict");
        }
        if (!current()) return ignore;
        complete(marker);
        return { kind: "saved", category: response.category };
      }

      const headers = { [CATEGORY_CREATE_RECEIPT_HEADER]: marker.key,
        ...(savedInput && { [CATEGORY_CREATE_EXPECTED_HEADER]: await categoryCreateExpected(savedInput) }) };
      if (!current()) return ignore;
      const response = await getJson<{ category?: unknown }>(endpoint, { headers, timeoutMs: 10_000 });
      if (!current()) return ignore;
      if (response?.category === null) {
        setConfirmed(null);
        setStep(step === "confirm" ? "review" : savedInput ? "retry" : "reenter");
        return ignore;
      }
      if (!isConfirmedCreatedCategory(response?.category, storeId) || !await confirmsIntent(response.category, marker)) {
        throw new ApiClientError("conflict");
      }
      if (!current()) return ignore;
      if (!savedInput && step !== "confirm") {
        setConfirmed(response.category);
        setStep("confirm");
        return ignore;
      }
      if (step === "confirm" && response.category.id !== confirmed?.id) throw new ApiClientError("conflict");
      complete(marker);
      return { kind: "saved", category: response.category };
    } catch (error) {
      if (!current()) return ignore;
      if (error instanceof ApiClientError && error.code === "conflict") {
        setConfirmed(null);
        setStep("review"); // Never permit GET to reinterpret a rejected intent.
        return ignore;
      }
      // Only these known first-attempt rejections permit clearing the marker.
      if (first && marker && error instanceof ApiClientError &&
          ["offline_before_send", "invalid_input", "slug_taken"].includes(error.code)) {
        try { complete(marker); }
        catch { setStep("storage"); return ignore; }
        return { kind: "error", error };
      }
      setStep(marker ? "check" : "storage");
      return ignore;
    } finally {
      lock.current = false;
      if (current()) setPending(false);
    }
  }

  return { step, pending, confirmed, run };
}
