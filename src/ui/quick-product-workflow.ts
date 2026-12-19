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

export function explicitQuickIntent(value: unknown): QuickAttempt["intent"] | null {
  return value === "publish" || value === "draft" ? value : null;
}

const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const locale = (v: unknown): v is ContentLocale => v === "en" || v === "ar";
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Parse only this workflow's own stored fields. Corrupt recovery data is never posted. */
export function decodeQuickAttempt(raw: string): QuickAttempt | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!object(value)) return null;
  const {createKey,publishKey,saved,input} = value, intent = explicitQuickIntent(value.intent);
  if (!intent || !uuid(createKey) || !uuid(publishKey) || createKey === publishKey || !object(input)) return null;
  const {name,nameLocale,description,descriptionLocale,categoryId,slug,priceMinor,onHand,imageMediaIds} = input;
  if (typeof name !== "string" || !name.trim() || name.length > 80 || !locale(nameLocale) ||
      typeof description !== "string" || description.length > 1000 || !locale(descriptionLocale) ||
      (categoryId !== undefined && !uuid(categoryId)) || (slug !== undefined && (typeof slug !== "string" || slug.length > 64)) ||
      typeof priceMinor !== "number" || !Number.isSafeInteger(priceMinor) || priceMinor <= 0 ||
      (onHand !== undefined && (typeof onHand !== "number" || !Number.isSafeInteger(onHand) || onHand < 0)) ||
      !Array.isArray(imageMediaIds) || imageMediaIds.length > 6 || !imageMediaIds.every(uuid)) return null;
  if (saved !== undefined && (!object(saved) || !uuid(saved.id) || typeof saved.revision !== "number" ||
      !Number.isSafeInteger(saved.revision) || saved.revision < 0 || intent !== "publish")) return null;
  return { intent, createKey, publishKey, input: {name,nameLocale,description,descriptionLocale,priceMinor,
    ...(categoryId!==undefined && {categoryId}),...(slug!==undefined && {slug}),...(onHand!==undefined && {onHand}),imageMediaIds},
    ...(saved!==undefined && {saved:{id:saved.id as string,revision:saved.revision as number}})};
}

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
