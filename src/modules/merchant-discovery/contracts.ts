import type { commercialEvidence, discoveryJourneyKey, discoveryMerchantActivity, discoveryNotes, valueObservations } from "@/db/schema";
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
// original storeId and supersedesId when presenting history. A non-null
// retractionReason marks a withdrawal; the copied payload is not evidence.
export type DiscoveryNote = typeof discoveryNotes.$inferSelect;
export type ValueObservation = typeof valueObservations.$inferSelect;
export type CommercialEvidence = typeof commercialEvidence.$inferSelect;
export type EvidenceRetractionInput = { supersedesId: string; retractionReason: string };
export type ObservedCommercialResponse = NonNullable<CommercialEvidence["responseState"]>;
/** Projection only: absence of an observation must never be persisted as a response. */
export type CommercialResponseStatus = ObservedCommercialResponse | "not_asked" | "unknown";
export type DiscoveryHypothesis = `H${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`;

export type ManualJourneyKey = (typeof discoveryJourneyKey.enumValues)[number];
export type ManualMerchantActivity = (typeof discoveryMerchantActivity.enumValues)[number];
export type ManualJourneyEvidence = Pick<DiscoveryNote, "id" | "profileId" | "source" | "occurredAt" | "createdAt" | "createdBy" | "supersedesId">
  & { kind: "journey"; storeId: string; realCommerce: true; retractionReason: null }
  & (
    | { journeyKey: "independent_merchant_use"; merchantActivity: ManualMerchantActivity; independentlyCompleted: true }
    | { journeyKey: Exclude<ManualJourneyKey, "independent_merchant_use">; merchantActivity: null; independentlyCompleted: null }
  );

export type DiscoveryMilestone = {
  key: string;
  state: "observed" | "not_yet" | "unknown" | "not_applicable";
  occurredAt: string | null;
  observedAt: string;
  source: "authoritative" | "founder_observed" | "merchant_reported" | "manual_record" | "unknown";
  coverage: { startsAt: string; endsAt: string } | null;
  reason?: string;
};

export type DiscoveryOrderClassification = "real" | "test" | "unknown";
export type DiscoveryAttention = {
  profileId: string;
  displayName: string;
  reason: "follow_up_due" | "review_due" | "missing_baseline";
  evidenceAt: string | null;
  nextAction: string | null;
  dueDate: string | null;
};
