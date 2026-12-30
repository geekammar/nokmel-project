import { useEffect, useRef, useState } from "react";
import { MEDIA_CONTENT_TYPES, MEDIA_MAX_BYTES, PRODUCT_IMAGE_LIMIT } from "@/shared/media";
import {
  ApiClientError,
  clearUncertainOperation,
  getUncertainEpoch,
  isUncertainTransportError,
} from "./api";
import { uploadMediaFile } from "./media-upload";

type Transfer = { file: File; operationKey: string } & (
  | { status: "preparing" | "uploading" }
  | { status: "failed"; error: string }
);

type Slot = { key: string; mediaId?: string; transfer?: Transfer };

function storedIds(slots: Slot[]) {
  return slots.flatMap(({ mediaId }) => mediaId ? [mediaId] : []);
}

export function useProductGallery(initialIds: string[], storeId: string, csrf: string, available: boolean, draftImagesKey?: string) {
  const [slots, setSlots] = useState<Slot[]>(() => initialIds.map((mediaId) => ({ key: mediaId, mediaId })));
  const current = useRef(slots);
  const saving = useRef(false);
  const discardedKeys = useRef(new Set<string>());
  const [serverDisabled, setServerDisabled] = useState(false);
  const canUpload = available && !serverDisabled;
  const blocked = slots.some(({ transfer }) => transfer !== undefined);

  // Edits use the server's gallery. New-product drafts retain only confirmed media
  // IDs for this account/store and tab, never files, bytes, or upload credentials.
  useEffect(() => {
    function restore() {
      if (!draftImagesKey || current.current.length) return;
      try {
        const ids: unknown = JSON.parse(sessionStorage.getItem(draftImagesKey) ?? "[]");
        if (!Array.isArray(ids) || !ids.length || ids.length > PRODUCT_IMAGE_LIMIT ||
            new Set(ids).size !== ids.length ||
            !ids.every(id => typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) return;
        const recovered = ids.map(mediaId => ({ key: mediaId, mediaId }));
        current.current = recovered;
        setSlots(recovered);
      } catch { /* Optional tab storage. */ }
    }
    restore();
  }, [draftImagesKey]);

  function commit(next: Slot[]) {
    if (draftImagesKey) {
      const ids = storedIds(next);
      try {
        if (ids.length) sessionStorage.setItem(draftImagesKey, JSON.stringify(ids));
        else sessionStorage.removeItem(draftImagesKey);
      } catch { /* The current tab still has the uploaded images in memory. */ }
    }
    current.current = next;
    setSlots(next);
  }

  function updateSlot(key: string, update: Partial<Slot>) {
    commit(current.current.map((slot) => slot.key === key ? { ...slot, ...update } : slot));
  }

  async function upload(key: string, transfer: Transfer) {
    const { file, operationKey } = transfer;
    const holdId = `media:${storeId}:product_image:${operationKey}`;
    const startEpoch = getUncertainEpoch();
    try {
      if (!MEDIA_CONTENT_TYPES.some((type) => type === file.type) || file.size === 0 || file.size > MEDIA_MAX_BYTES) {
        throw new ApiClientError("media_invalid");
      }
      const mediaId = await uploadMediaFile({
        storeId, csrf, kind: "product_image", file, operationKey,
        timeoutMs: 30_000,
        onSending: () => {
          if (startEpoch !== getUncertainEpoch() || discardedKeys.current.has(operationKey)) return;
          updateSlot(key, { transfer: { file, operationKey, status: "uploading" } });
        },
      });
      if (startEpoch !== getUncertainEpoch()) return;
      clearUncertainOperation(holdId, startEpoch);
      if (discardedKeys.current.has(operationKey)) return;
      updateSlot(key, { mediaId, transfer: undefined });
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      if (discardedKeys.current.has(operationKey)) {
        clearUncertainOperation(holdId, startEpoch);
        return;
      }
      const error = caught instanceof Error ? caught.message : "internal";
      if (!isUncertainTransportError(caught)) {
        clearUncertainOperation(holdId, startEpoch);
      }
      if (error === "upload_disabled") setServerDisabled(true);
      updateSlot(key, { transfer: { file, operationKey, status: "failed", error } });
    }
  }

  function add(files: File[]) {
    if (!canUpload || saving.current) return;
    if (files.length > PRODUCT_IMAGE_LIMIT - current.current.length) return "limit";
    const additions = files.map((file) => {
      const key = crypto.randomUUID();
      return { key, transfer: { file, operationKey: key, status: "preparing" as const } };
    });
    // Reserve every slot before starting requests. Completion only fills its own slot.
    commit([...current.current, ...additions]);
    for (const { key, transfer } of additions) void upload(key, transfer);
  }

  function replace(key: string, file: File) {
    const slot = current.current.find((entry) => entry.key === key);
    if (!canUpload || saving.current || !slot?.mediaId || slot.transfer) return;
    const transfer = { file, operationKey: crypto.randomUUID(), status: "preparing" as const };
    updateSlot(key, { transfer });
    void upload(key, transfer);
  }

  function retry(key: string) {
    const transfer = current.current.find((slot) => slot.key === key)?.transfer;
    if (!canUpload || saving.current || transfer?.status !== "failed") return;
    // The server can replay a write if the response was lost after storage.
    updateSlot(key, { transfer: { file: transfer.file, operationKey: transfer.operationKey, status: "preparing" } });
    void upload(key, transfer);
  }

  function remove(key: string) {
    const slot = current.current.find((entry) => entry.key === key);
    if (saving.current || !slot || (slot.transfer && slot.transfer.status !== "failed")) return;
    if (slot.transfer) {
      discardedKeys.current.add(slot.transfer.operationKey);
      clearUncertainOperation(`media:${storeId}:product_image:${slot.transfer.operationKey}`);
    }
    if (slot.transfer && slot.mediaId) updateSlot(key, { transfer: undefined });
    else commit(current.current.filter((entry) => entry.key !== key));
  }

  function move(key: string, to: number) {
    const next = [...current.current];
    const from = next.findIndex((slot) => slot.key === key);
    if (saving.current || next.some((slot) => slot.transfer) || from === -1 || to < 0 || to >= next.length || from === to) return;
    const [slot] = next.splice(from, 1);
    next.splice(to, 0, slot);
    commit(next);
  }

  function beginSave() {
    // Read and lock synchronously, including before React commits the disabled buttons.
    if (saving.current || current.current.some(({ transfer }) => transfer)) return null;
    saving.current = true;
    return storedIds(current.current);
  }

  function endSave() {
    saving.current = false;
  }

  return { slots, imageIds: storedIds(slots), blocked, canUpload, add, replace, retry, remove, move, beginSave, endSave };
}
