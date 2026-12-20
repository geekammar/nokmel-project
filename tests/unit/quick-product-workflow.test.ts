import { describe, expect, it, vi } from "vitest";
import { decodeQuickAttempt, encodeQuickAttempt, explicitQuickIntent, finishQuickProduct, type QuickAttempt } from "../../src/ui/quick-product-workflow";

const initial: QuickAttempt = {
  intent: "publish",
  createKey: "create-key",
  publishKey: "publish-key",
  input: {
    name: "شاي",
    nameLocale: "ar",
    description: "",
    descriptionLocale: "ar",
    priceMinor: 2400,
    imageMediaIds: [],
  },
};
const created = { id: "p", revision: 0, status: "draft" as const };

describe("quick product workflow", () => {
  it("checkpoints the saved draft before publishing with its revision and a separate key", async () => {
    let saved: QuickAttempt | undefined;
    const create = vi.fn(async () => created);
    const publish = vi.fn(async () => {
      expect(saved?.saved).toEqual({ id: "p", revision: 0 });
    });
    await expect(finishQuickProduct(initial, create, publish, (c) => (saved = c))).resolves.toBe("p");
    expect(create).toHaveBeenCalledWith({ ...initial.input, operationKey: "create-key" });
    expect(publish).toHaveBeenCalledWith("p", 0, "publish-key");
  });
  it("retries a lost create response with exactly the same input and idempotency key", async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(Error("network"))
      .mockResolvedValue({ ...created, replayed: true });
    const publish = vi.fn(),
      checkpoint = vi.fn();
    await expect(finishQuickProduct(initial, create, publish, checkpoint)).rejects.toThrow("network");
    expect(publish).not.toHaveBeenCalled();
    await finishQuickProduct(initial, create, publish, checkpoint);
    expect(create.mock.calls[0]).toEqual(create.mock.calls[1]);
    expect(publish).toHaveBeenCalledOnce();
  });
  it("retries only publish after connection loss and never creates again", async () => {
    const create = vi.fn(async () => created);
    const publish = vi.fn().mockRejectedValueOnce(Error("network")).mockResolvedValueOnce(undefined);
    let saved: QuickAttempt = initial;
    await expect(finishQuickProduct(initial, create, publish, (c) => (saved = c))).rejects.toThrow("network");
    await finishQuickProduct(saved, create, publish, vi.fn());
    expect(create).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]).toEqual(publish.mock.calls[1]);
  });
  it("does not publish on a draft-only save", async () => {
    const publish = vi.fn();
    await finishQuickProduct({ ...initial, intent: "draft" }, async () => created, publish, vi.fn());
    expect(publish).not.toHaveBeenCalled();
  });
  it.each([
    { revision: 2, status: "draft" as const },
    { revision: 1, status: "archived" as const },
    { revision: 1, status: "published" as const },
  ])("doesn't publish an already modified product on replay (%o)", async (existing) => {
    const publish = vi.fn();
    const id = await finishQuickProduct(
      initial,
      async () => ({ ...created, ...existing, replayed: true }),
      publish,
      vi.fn(),
    );
    expect(id).toBe("p");
    expect(publish).not.toHaveBeenCalled();
  });
});


it("requires an explicit action and will not publish on a missing submitter",()=>{
  expect(explicitQuickIntent("publish")).toBe("publish");expect(explicitQuickIntent("draft")).toBe("draft");
  for(const value of [null, undefined, "", "retry"]) expect(explicitQuickIntent(value)).toBeNull();
});
it("rejects broken recovery records and only replays the application field allowlist",()=>{
  const valid={...initial,createKey:"11111111-1111-4111-8111-111111111111",publishKey:"22222222-2222-4222-8222-222222222222"};
  expect(decodeQuickAttempt(JSON.stringify({...valid,input:{...valid.input,unexpected:"drop"}}))).toEqual(valid);
  expect(decodeQuickAttempt("invalid-json")).toBeNull();
  expect(decodeQuickAttempt(JSON.stringify({...valid,saved:{id:"../other",revision:0}}))).toBeNull();
  expect(decodeQuickAttempt(JSON.stringify({...valid, input:{...valid.input,imageMediaIds:["not-an-id"]}}))).toBeNull();
  expect(decodeQuickAttempt(JSON.stringify({...valid,publishKey:valid.createKey}))).toBeNull();
});

it("retains explicit commercial options and does not invent fields on an older recovery record", async () => {
  const old = {
    ...initial,
    createKey: "11111111-1111-4111-8111-111111111111",
    publishKey: "22222222-2222-4222-8222-222222222222",
  };
  expect(encodeQuickAttempt(old)).toBe(old);
  const oldRecovered = decodeQuickAttempt(JSON.stringify(old));
  expect(oldRecovered).toEqual(old);
  const selected = { ...old, input: { ...old.input, saleEnabled: false, featuredOffer: true } };
  const envelope = encodeQuickAttempt(selected);
  expect(envelope).toEqual({ version: 2, attempt: selected });
  expect(envelope).not.toHaveProperty("input");
  const recovered = decodeQuickAttempt(JSON.stringify(envelope));
  expect(recovered).toEqual(selected);
  expect(decodeQuickAttempt(JSON.stringify({ ...selected, input: { ...selected.input, saleEnabled: "false" } }))).toBeNull();
  expect(decodeQuickAttempt(JSON.stringify({ ...selected, input: { ...selected.input, featuredOffer: null } }))).toBeNull();
  const create = vi.fn(async () => ({ ...created, saleEnabled: false, featuredOffer: true }));
  const publish = vi.fn();
  await finishQuickProduct(recovered!, create, publish, vi.fn());
  expect(create).toHaveBeenCalledExactlyOnceWith({ ...selected.input, operationKey: selected.createKey });
  expect(publish).toHaveBeenCalledExactlyOnceWith(created.id, created.revision, selected.publishKey);
  const unsafePublish = vi.fn();
  expect(await finishQuickProduct(recovered!, async () => ({ ...created, saleEnabled: true, featuredOffer: false }),
    unsafePublish, vi.fn())).toBe(created.id);
  expect(unsafePublish).not.toHaveBeenCalled();
});
