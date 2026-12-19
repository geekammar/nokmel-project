export type ContentLocale = "ar" | "en";
export type QuickCreateInput = {
  name: string;
  nameLocale: ContentLocale;
  description: string;
  descriptionLocale: ContentLocale;
  categoryId?: string;
  slug?: string;
  priceMinor: number;
  onHand?: number;
  imageMediaIds: string[];
};

type Created = {
  id: string;
  revision: number;
  status: "draft" | "published" | "archived";
  replayed?: boolean;
};
export type QuickAttempt = {
  intent: "draft" | "publish";
  createKey: string;
  publishKey: string;
  input: QuickCreateInput;
  saved?: Pick<Created, "id" | "revision">;
};

export async function finishQuickProduct(
  attempt: QuickAttempt,
  create: (input: QuickCreateInput & { operationKey: string }) => Promise<Created>,
  publish: (id: string, revision: number, key: string) => Promise<void>,
  checkpoint: (next: QuickAttempt) => void,
) {
  let saved = attempt.saved;
  if (!saved) {
    const product = await create({ ...attempt.input, operationKey: attempt.createKey });
    saved = { id: product.id, revision: product.revision };
    // Never publish a newer draft or revive an archived product on a late replay.
    if (
      attempt.intent === "draft" ||
      product.status !== "draft" ||
      (product.replayed && product.revision !== 0)
    )
      return product.id;
    checkpoint({ ...attempt, saved });
  }
  await publish(saved.id, saved.revision, attempt.publishKey);
  return saved.id;
}
