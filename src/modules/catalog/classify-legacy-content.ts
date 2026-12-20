// Classification only. Never infer an author's language from the store or UI.
// Empty means truly absent; whitespace and Unicode composition are evidence,
// not something a migration may silently trim/normalize.
type LegacyPair = Readonly<{ ar: string | null; en: string | null }>;
export type FieldAssessment =
  | { kind: "empty" }
  | { kind: "identical"; needsLocaleDecision: true }
  | { kind: "single"; candidate: "ar" | "en" }
  | { kind: "ambiguous" };

export function classifyLegacyField({ ar, en }: LegacyPair): FieldAssessment {
  const hasAr = ar !== null && ar !== "";
  const hasEn = en !== null && en !== "";
  if (!hasAr && !hasEn) return { kind: "empty" };
  if (!hasEn) return { kind: "single", candidate: "ar" };
  if (!hasAr) return { kind: "single", candidate: "en" };
  if (ar === en) return { kind: "identical", needsLocaleDecision: true };
  return { kind: "ambiguous" };
}

export function assessLegacyProduct(input: { name: LegacyPair; description: LegacyPair }) {
  // Deliberately returns no text or identifying data. This is not a resolver.
  return { name: classifyLegacyField(input.name), description: classifyLegacyField(input.description) };
}
