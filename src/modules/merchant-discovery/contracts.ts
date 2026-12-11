import type { commercialEvidence, discoveryNotes, valueObservations } from "@/db/schema";
import type { parseProfileFields } from "./validation";

export type DiscoveryPage<T> = { items: T[]; nextCursor: string | null };
export type ProfileMutationResult = { profileId: string; revision: number; changed: boolean; replayed: boolean };
export type DiscoveryProfileFields = Partial<ReturnType<typeof parseProfileFields>>;
export type CreateDiscoveryProfileInput = {
  operationKey: string;
  fields: DiscoveryProfileFields & { displayName: string };
};
export type ChangeDiscoveryProfileInput = { expectedRevision: number; operationKey: string } & (
  | { command: "edit"; fields: DiscoveryProfileFields }
  | { command: "link"; storeId: string }
  | { command: "unlink" | "archive" | "restore" }
);

// Evidence date/timestamp and numeric columns are strings on the wire. Preserve
// original storeId and supersedesId when presenting historical records.
export type DiscoveryNote = typeof discoveryNotes.$inferSelect;
export type ValueObservation = typeof valueObservations.$inferSelect;
export type CommercialEvidence = typeof commercialEvidence.$inferSelect;
export type DiscoveryHypothesis = `H${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`;

export type DiscoveryMilestone = {
  key: string;
  state: "observed" | "not_yet" | "unknown";
  occurredAt: string | null;
  observedAt: string;
  source: "authoritative" | "founder_observed" | "merchant_reported" | "manual_record" | "unknown";
  coverage: { startsAt: string; endsAt: string } | null;
  reason?: string;
};

export type DiscoveryOrderClassification = "real" | "test" | "unknown";
export type DiscoveryAttention = {
  profileId: string;
  reason: "follow_up_due" | "review_due" | "missing_baseline";
  evidenceAt: string | null;
  nextAction: string | null;
  dueDate: string | null;
};
