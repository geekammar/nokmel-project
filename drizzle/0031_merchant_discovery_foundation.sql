CREATE TYPE "public"."commercial_currency" AS ENUM('EGP', 'SAR');--> statement-breakpoint
CREATE TYPE "public"."commercial_evidence_type" AS ENUM('offer', 'response', 'payment', 'renewal');--> statement-breakpoint
CREATE TYPE "public"."commercial_interval" AS ENUM('one_time', 'monthly', 'annual');--> statement-breakpoint
CREATE TYPE "public"."commercial_response" AS ENUM('interested', 'accepted', 'declined', 'considering', 'no_response');--> statement-breakpoint
CREATE TYPE "public"."discovery_channel" AS ENUM('telegram', 'whatsapp', 'instagram', 'facebook', 'marketplace', 'web_store', 'in_person', 'other');--> statement-breakpoint
CREATE TYPE "public"."discovery_complexity" AS ENUM('none', 'simple', 'complex');--> statement-breakpoint
CREATE TYPE "public"."discovery_device" AS ENUM('phone', 'desktop', 'mixed', 'other');--> statement-breakpoint
CREATE TYPE "public"."discovery_evidence_source" AS ENUM('founder_observed', 'merchant_reported', 'manual_record');--> statement-breakpoint
CREATE TYPE "public"."discovery_journey_key" AS ENUM('first_real_order', 'first_completed_real_sale', 'independent_merchant_use');--> statement-breakpoint
CREATE TYPE "public"."discovery_merchant_activity" AS ENUM('order_entry', 'order_management', 'payment_handling', 'fulfillment');--> statement-breakpoint
CREATE TYPE "public"."discovery_metric" AS ENUM('order_entry_duration', 'order_admin_duration', 'lost_orders', 'operational_errors', 'tool_count', 'manual_steps', 'perceived_value');--> statement-breakpoint
CREATE TYPE "public"."discovery_metric_unit" AS ENUM('seconds', 'count');--> statement-breakpoint
CREATE TYPE "public"."discovery_note_kind" AS ENUM('interview', 'friction', 'feature_request', 'support', 'positive_value', 'stop_reason', 'general', 'follow_up', 'journey', 'pilot_history');--> statement-breakpoint
CREATE TYPE "public"."discovery_phase" AS ENUM('before', 'during', 'after');--> statement-breakpoint
CREATE TYPE "public"."discovery_pilot_state" AS ENUM('proposed', 'participating', 'completed', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."discovery_pilot_type" AS ENUM('free', 'paid', 'other');--> statement-breakpoint
CREATE TYPE "public"."discovery_research_state" AS ENUM('prospect', 'interviewed');--> statement-breakpoint
CREATE TYPE "public"."discovery_segment" AS ENUM('S1', 'S2', 'S3', 'S4');--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.link';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.unlink';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.archive';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.restore';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.commercial.offer';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.commercial.response';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.commercial.payment';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.commercial.renewal';--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'discovery.commercial.correct';--> statement-breakpoint
CREATE TABLE "commercial_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"store_id" uuid,
	"record_type" "commercial_evidence_type" NOT NULL,
	"offer_id" uuid,
	"amount_minor" integer,
	"currency" "commercial_currency",
	"billing_interval" "commercial_interval",
	"offer_terms" varchar(1000),
	"response_state" "commercial_response",
	"source" "discovery_evidence_source" NOT NULL,
	"reference" varchar(240),
	"notes" varchar(1000),
	"observed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"supersedes_id" uuid,
	"retraction_reason" varchar(500),
	CONSTRAINT "commercial_evidence_supersedes_unique" UNIQUE("supersedes_id"),
	CONSTRAINT "commercial_evidence_retraction" CHECK ("commercial_evidence"."retraction_reason" is null or
    ("commercial_evidence"."supersedes_id" is not null and "commercial_evidence"."retraction_reason" ~ '[^[:space:]]')),
	CONSTRAINT "commercial_evidence_amount" CHECK (("commercial_evidence"."amount_minor" is null) = ("commercial_evidence"."currency" is null)
    and "commercial_evidence"."amount_minor" > 0),
	CONSTRAINT "commercial_evidence_record" CHECK (
    ("commercial_evidence"."record_type" = 'offer') = ("commercial_evidence"."offer_id" is null)
    and ("commercial_evidence"."record_type" = 'offer') = ("commercial_evidence"."offer_terms" is not null)
    and ("commercial_evidence"."offer_terms" is null or btrim("commercial_evidence"."offer_terms") <> '')
    and ("commercial_evidence"."record_type" in ('offer', 'renewal')) = ("commercial_evidence"."billing_interval" is not null)
    and ("commercial_evidence"."record_type" <> 'renewal' or "commercial_evidence"."billing_interval" <> 'one_time')
    and ("commercial_evidence"."record_type" = 'response') = ("commercial_evidence"."response_state" is not null)
    and case "commercial_evidence"."record_type"
      when 'response' then "commercial_evidence"."amount_minor" is null
      when 'renewal' then true
      else "commercial_evidence"."amount_minor" is not null
    end)
);
--> statement-breakpoint
CREATE TABLE "discovery_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"store_id" uuid,
	"kind" "discovery_note_kind" NOT NULL,
	"body" varchar(2000) NOT NULL,
	"source" "discovery_evidence_source" NOT NULL,
	"reference" varchar(240),
	"hypotheses" varchar(3)[],
	"duration_minutes" integer,
	"task_context" varchar(500),
	"independently_completed" boolean,
	"journey_key" "discovery_journey_key",
	"real_commerce" boolean,
	"merchant_activity" "discovery_merchant_activity",
	"pilot_state" "discovery_pilot_state",
	"pilot_type" "discovery_pilot_type",
	"pilot_start_date" date,
	"pilot_end_date" date,
	"pilot_review_date" date,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"supersedes_id" uuid,
	"retraction_reason" varchar(500),
	CONSTRAINT "discovery_notes_supersedes_unique" UNIQUE("supersedes_id"),
	CONSTRAINT "discovery_notes_retraction" CHECK ("discovery_notes"."retraction_reason" is null or
    ("discovery_notes"."supersedes_id" is not null and "discovery_notes"."retraction_reason" ~ '[^[:space:]]')),
	CONSTRAINT "discovery_notes_body" CHECK (btrim("discovery_notes"."body") <> ''),
	CONSTRAINT "discovery_notes_duration" CHECK ("discovery_notes"."duration_minutes" is null or
    ("discovery_notes"."kind" in ('support', 'interview') and "discovery_notes"."duration_minutes" between 0 and 1440)),
	CONSTRAINT "discovery_notes_task" CHECK ("discovery_notes"."independently_completed" is null or
    ("discovery_notes"."task_context" is not null and btrim("discovery_notes"."task_context") <> '') or "discovery_notes"."merchant_activity" is not null),
	CONSTRAINT "discovery_notes_journey" CHECK (
    case when "discovery_notes"."kind" = 'journey' then
      "discovery_notes"."journey_key" is not null and "discovery_notes"."store_id" is not null and "discovery_notes"."real_commerce" is true
      and isfinite("discovery_notes"."occurred_at") and isfinite("discovery_notes"."created_at") and "discovery_notes"."occurred_at" <= "discovery_notes"."created_at"
      and case when "discovery_notes"."journey_key" = 'independent_merchant_use' then
        "discovery_notes"."merchant_activity" is not null and "discovery_notes"."independently_completed" is true
      else "discovery_notes"."merchant_activity" is null and "discovery_notes"."independently_completed" is null end
    else "discovery_notes"."journey_key" is null and "discovery_notes"."real_commerce" is null and "discovery_notes"."merchant_activity" is null end),
	CONSTRAINT "discovery_notes_hypotheses" CHECK (cardinality("discovery_notes"."hypotheses") <= 12 and "discovery_notes"."hypotheses" <@
    array['H1','H2','H3','H4','H5','H6','H7','H8','H9','H10','H11','H12']::varchar[]),
	CONSTRAINT "discovery_notes_pilot_history" CHECK (("discovery_notes"."kind" = 'pilot_history') = ("discovery_notes"."pilot_state" is not null)
    and ("discovery_notes"."pilot_state" is not null or ("discovery_notes"."pilot_type" is null and "discovery_notes"."pilot_start_date" is null
      and "discovery_notes"."pilot_end_date" is null and "discovery_notes"."pilot_review_date" is null))
    and ("discovery_notes"."pilot_end_date" is null or "discovery_notes"."pilot_state" in ('completed', 'stopped'))
    and "discovery_notes"."pilot_start_date" <= "discovery_notes"."pilot_end_date"
    and ("discovery_notes"."kind" <> 'pilot_history' or "discovery_notes"."supersedes_id" is null))
);
--> statement-breakpoint
CREATE TABLE "discovery_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid,
	"display_name" varchar(160) NOT NULL,
	"business_name" varchar(160),
	"market" varchar(80),
	"country" varchar(2),
	"category" varchar(100),
	"segment" "discovery_segment",
	"primary_channel" "discovery_channel",
	"other_channels" "discovery_channel"[],
	"weekly_orders_min" integer,
	"weekly_orders_max" integer,
	"catalog_size_min" integer,
	"catalog_size_max" integer,
	"variant_complexity" "discovery_complexity",
	"tools" varchar(500),
	"team_size" integer,
	"device_context" "discovery_device",
	"payment_workflow" varchar(500),
	"shipping_workflow" varchar(500),
	"recruitment_source" varchar(160),
	"primary_problem" varchar(1000),
	"reason_for_interest" varchar(1000),
	"evidence_context" varchar(1000),
	"research_state" "discovery_research_state" DEFAULT 'prospect' NOT NULL,
	"interview_date" date,
	"pilot_state" "discovery_pilot_state",
	"pilot_type" "discovery_pilot_type",
	"pilot_start_date" date,
	"pilot_end_date" date,
	"pilot_review_date" date,
	"follow_up_date" date,
	"next_action" varchar(500),
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "discovery_profiles_store_unique" UNIQUE("store_id"),
	CONSTRAINT "discovery_profiles_name_country" CHECK (btrim("discovery_profiles"."display_name") <> ''
    and ("discovery_profiles"."business_name" is null or btrim("discovery_profiles"."business_name") <> '')
    and ("discovery_profiles"."country" is null or "discovery_profiles"."country" ~ '^[A-Z]{2}$')),
	CONSTRAINT "discovery_profiles_counts" CHECK ("discovery_profiles"."weekly_orders_min" >= 0 and "discovery_profiles"."weekly_orders_max" >= 0
    and "discovery_profiles"."catalog_size_min" >= 0 and "discovery_profiles"."catalog_size_max" >= 0 and "discovery_profiles"."team_size" >= 0
    and "discovery_profiles"."weekly_orders_min" <= "discovery_profiles"."weekly_orders_max" and "discovery_profiles"."catalog_size_min" <= "discovery_profiles"."catalog_size_max"),
	CONSTRAINT "discovery_profiles_channels" CHECK (cardinality("discovery_profiles"."other_channels") <= 7
    and array_position("discovery_profiles"."other_channels", null) is null
    and ("discovery_profiles"."primary_channel" is null or not ("discovery_profiles"."primary_channel" = any("discovery_profiles"."other_channels")))),
	CONSTRAINT "discovery_profiles_archive" CHECK (("discovery_profiles"."archived_at" is null) = ("discovery_profiles"."archived_by" is null)),
	CONSTRAINT "discovery_profiles_research" CHECK (("discovery_profiles"."research_state" = 'interviewed') = ("discovery_profiles"."interview_date" is not null)
    and ("discovery_profiles"."interview_date" is null or isfinite("discovery_profiles"."interview_date"))),
	CONSTRAINT "discovery_profiles_pilot" CHECK (("discovery_profiles"."pilot_state" is not null or
    ("discovery_profiles"."pilot_type" is null and "discovery_profiles"."pilot_start_date" is null and "discovery_profiles"."pilot_end_date" is null and "discovery_profiles"."pilot_review_date" is null))
    and ("discovery_profiles"."pilot_end_date" is null or "discovery_profiles"."pilot_state" in ('completed', 'stopped'))
    and "discovery_profiles"."pilot_start_date" <= "discovery_profiles"."pilot_end_date"),
	CONSTRAINT "discovery_profiles_revision" CHECK ("discovery_profiles"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "value_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"store_id" uuid,
	"metric" "discovery_metric" NOT NULL,
	"phase" "discovery_phase" NOT NULL,
	"numeric_value" numeric,
	"unit" "discovery_metric_unit",
	"qualitative_text" varchar(1000),
	"period_start" date,
	"period_end" date,
	"comparison_context" varchar(500) NOT NULL,
	"limitations" varchar(500),
	"source" "discovery_evidence_source" NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"supersedes_id" uuid,
	"retraction_reason" varchar(500),
	CONSTRAINT "value_observations_supersedes_unique" UNIQUE("supersedes_id"),
	CONSTRAINT "value_observations_retraction" CHECK ("value_observations"."retraction_reason" is null or
    ("value_observations"."supersedes_id" is not null and "value_observations"."retraction_reason" ~ '[^[:space:]]')),
	CONSTRAINT "value_observations_context" CHECK (btrim("value_observations"."comparison_context") <> ''
    and ("value_observations"."period_start" is null) = ("value_observations"."period_end" is null) and "value_observations"."period_start" <= "value_observations"."period_end"),
	CONSTRAINT "value_observations_measurement" CHECK (
    case when "value_observations"."metric" = 'perceived_value' then "value_observations"."numeric_value" is null and "value_observations"."unit" is null
      and "value_observations"."qualitative_text" is not null and btrim("value_observations"."qualitative_text") <> ''
    else "value_observations"."qualitative_text" is null and "value_observations"."numeric_value" is not null and "value_observations"."unit" is not null
      and "value_observations"."numeric_value" between 0 and 999999999
      and case when "value_observations"."metric" in ('order_entry_duration', 'order_admin_duration')
        then "value_observations"."unit" = 'seconds' and scale("value_observations"."numeric_value") <= 3
        else "value_observations"."unit" = 'count' and scale("value_observations"."numeric_value") = 0 end
    end)
);
--> statement-breakpoint
ALTER TABLE "administrative_audit_events" ADD COLUMN "discovery_store_id" uuid;--> statement-breakpoint
ALTER TABLE "administrative_audit_events" ADD COLUMN "discovery_evidence_id" uuid;--> statement-breakpoint
ALTER TABLE "commercial_evidence" ADD CONSTRAINT "commercial_evidence_profile_id_discovery_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."discovery_profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_evidence" ADD CONSTRAINT "commercial_evidence_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_evidence" ADD CONSTRAINT "commercial_evidence_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_evidence" ADD CONSTRAINT "commercial_evidence_offer_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."commercial_evidence"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_evidence" ADD CONSTRAINT "commercial_evidence_supersedes_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."commercial_evidence"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_profile_id_discovery_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."discovery_profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_supersedes_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."discovery_notes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_profiles" ADD CONSTRAINT "discovery_profiles_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_profiles" ADD CONSTRAINT "discovery_profiles_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_profiles" ADD CONSTRAINT "discovery_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_profiles" ADD CONSTRAINT "discovery_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_observations" ADD CONSTRAINT "value_observations_profile_id_discovery_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."discovery_profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_observations" ADD CONSTRAINT "value_observations_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_observations" ADD CONSTRAINT "value_observations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_observations" ADD CONSTRAINT "value_observations_supersedes_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."value_observations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commercial_evidence_timeline_idx" ON "commercial_evidence" USING btree ("profile_id","observed_at","id");--> statement-breakpoint
CREATE INDEX "commercial_evidence_offer_idx" ON "commercial_evidence" USING btree ("offer_id");--> statement-breakpoint
CREATE INDEX "discovery_notes_timeline_idx" ON "discovery_notes" USING btree ("profile_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "discovery_notes_journey_idx" ON "discovery_notes" USING btree ("profile_id","store_id","journey_key","occurred_at","id") WHERE "discovery_notes"."journey_key" is not null;--> statement-breakpoint
CREATE INDEX "discovery_profiles_created_idx" ON "discovery_profiles" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "discovery_profiles_active_created_idx" ON "discovery_profiles" USING btree ("created_at","id") WHERE "discovery_profiles"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "discovery_profiles_name_prefix_idx" ON "discovery_profiles" USING btree (lower("display_name") text_pattern_ops);--> statement-breakpoint
CREATE INDEX "discovery_profiles_business_prefix_idx" ON "discovery_profiles" USING btree (lower("business_name") text_pattern_ops);--> statement-breakpoint
CREATE INDEX "stores_discovery_name_prefix_idx" ON "stores" USING btree (lower("name") text_pattern_ops);--> statement-breakpoint
CREATE INDEX "discovery_profiles_follow_up_idx" ON "discovery_profiles" USING btree ("follow_up_date","id") WHERE "discovery_profiles"."follow_up_date" is not null;--> statement-breakpoint
CREATE INDEX "discovery_profiles_pilot_review_idx" ON "discovery_profiles" USING btree ("pilot_review_date","id") WHERE "discovery_profiles"."archived_at" is null and "discovery_profiles"."pilot_state" = 'participating';--> statement-breakpoint
CREATE INDEX "value_observations_timeline_idx" ON "value_observations" USING btree ("profile_id","metric","observed_at","id");--> statement-breakpoint
CREATE INDEX "administrative_audit_scope_page_idx" ON "administrative_audit_events" USING btree (coalesce("store_id", "discovery_store_id"),"occurred_at","id");--> statement-breakpoint
ALTER TABLE "administrative_audit_events" ADD CONSTRAINT "administrative_audit_discovery_scope" CHECK (
      ("administrative_audit_events"."discovery_store_id" is not null) = ("administrative_audit_events"."action"::text in ('discovery.link', 'discovery.unlink'))
      and ("administrative_audit_events"."discovery_evidence_id" is not null) = ("administrative_audit_events"."action"::text like 'discovery.commercial.%')
      and ("administrative_audit_events"."action"::text not like 'discovery.%' or "administrative_audit_events"."operation_id" is not null)
    );
--> statement-breakpoint
-- An immediate predecessor lookup rejects self/forward references and cycles,
-- including cycles submitted in one multi-row INSERT. Unique successors fence
-- competing corrections; historical store context is never reattributed.
CREATE FUNCTION public.validate_discovery_evidence_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  predecessor record;
BEGIN
  IF TG_TABLE_NAME = 'discovery_notes' THEN
    IF NEW.kind = 'journey' AND NEW.supersedes_id IS NULL THEN
      -- Lock the association for new evidence. Corrections use the original
      -- record's historical scope even after the profile has been relinked.
      PERFORM 1 FROM public.discovery_profiles p WHERE p.id = NEW.profile_id AND p.store_id = NEW.store_id FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Manual journey evidence requires the linked store' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF NEW.supersedes_id IS NOT NULL THEN
    IF TG_TABLE_NAME = 'discovery_notes' THEN
      SELECT p.* INTO predecessor FROM public.discovery_notes p WHERE p.id = NEW.supersedes_id
        AND p.profile_id = NEW.profile_id AND p.store_id IS NOT DISTINCT FROM NEW.store_id AND p.kind = NEW.kind
        AND p.journey_key IS NOT DISTINCT FROM NEW.journey_key AND p.retraction_reason IS NULL;
    ELSIF TG_TABLE_NAME = 'value_observations' THEN
      SELECT p.* INTO predecessor FROM public.value_observations p WHERE p.id = NEW.supersedes_id
        AND p.profile_id = NEW.profile_id AND p.store_id IS NOT DISTINCT FROM NEW.store_id
        AND p.metric = NEW.metric AND p.phase = NEW.phase AND p.retraction_reason IS NULL;
    ELSE
      SELECT p.* INTO predecessor FROM public.commercial_evidence p WHERE p.id = NEW.supersedes_id
        AND p.profile_id = NEW.profile_id AND p.store_id IS NOT DISTINCT FROM NEW.store_id
        AND p.record_type = NEW.record_type AND p.offer_id IS NOT DISTINCT FROM NEW.offer_id
        AND p.retraction_reason IS NULL;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Incompatible discovery predecessor' USING ERRCODE = '23514';
    END IF;

    -- Keep the original payload constraints for every row. A retraction
    -- receives its factual fields only from the predecessor, never the caller.
    IF NEW.retraction_reason IS NOT NULL THEN
      NEW.source := predecessor.source;
      NEW.created_at := clock_timestamp();
      IF TG_TABLE_NAME = 'discovery_notes' THEN
        NEW.body := predecessor.body;
        NEW.reference := predecessor.reference;
        NEW.hypotheses := predecessor.hypotheses;
        NEW.duration_minutes := predecessor.duration_minutes;
        NEW.task_context := predecessor.task_context;
        NEW.independently_completed := predecessor.independently_completed;
        NEW.real_commerce := predecessor.real_commerce;
        NEW.merchant_activity := predecessor.merchant_activity;
        NEW.occurred_at := predecessor.occurred_at;
      ELSIF TG_TABLE_NAME = 'value_observations' THEN
        NEW.numeric_value := predecessor.numeric_value;
        NEW.unit := predecessor.unit;
        NEW.qualitative_text := predecessor.qualitative_text;
        NEW.period_start := predecessor.period_start;
        NEW.period_end := predecessor.period_end;
        NEW.comparison_context := predecessor.comparison_context;
        NEW.limitations := predecessor.limitations;
        NEW.observed_at := predecessor.observed_at;
      ELSE
        NEW.amount_minor := predecessor.amount_minor;
        NEW.currency := predecessor.currency;
        NEW.billing_interval := predecessor.billing_interval;
        NEW.offer_terms := predecessor.offer_terms;
        NEW.response_state := predecessor.response_state;
        NEW.reference := predecessor.reference;
        NEW.notes := predecessor.notes;
        NEW.observed_at := predecessor.observed_at;
      END IF;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'commercial_evidence' THEN
    IF NEW.offer_id IS NOT NULL THEN
      PERFORM 1 FROM public.commercial_evidence o WHERE o.id = NEW.offer_id AND o.record_type = 'offer'
        AND o.profile_id = NEW.profile_id AND o.store_id IS NOT DISTINCT FROM NEW.store_id AND o.retraction_reason IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Incompatible discovery offer' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.reject_discovery_evidence_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Discovery evidence is append-only' USING ERRCODE = '23514';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER discovery_notes_validate_insert BEFORE INSERT ON public.discovery_notes
  FOR EACH ROW EXECUTE FUNCTION public.validate_discovery_evidence_insert();
--> statement-breakpoint
CREATE TRIGGER value_observations_validate_insert BEFORE INSERT ON public.value_observations
  FOR EACH ROW EXECUTE FUNCTION public.validate_discovery_evidence_insert();
--> statement-breakpoint
CREATE TRIGGER commercial_evidence_validate_insert BEFORE INSERT ON public.commercial_evidence
  FOR EACH ROW EXECUTE FUNCTION public.validate_discovery_evidence_insert();
--> statement-breakpoint
CREATE TRIGGER discovery_notes_append_only BEFORE UPDATE OR DELETE ON public.discovery_notes
  FOR EACH ROW EXECUTE FUNCTION public.reject_discovery_evidence_change();
--> statement-breakpoint
CREATE TRIGGER value_observations_append_only BEFORE UPDATE OR DELETE ON public.value_observations
  FOR EACH ROW EXECUTE FUNCTION public.reject_discovery_evidence_change();
--> statement-breakpoint
CREATE TRIGGER commercial_evidence_append_only BEFORE UPDATE OR DELETE ON public.commercial_evidence
  FOR EACH ROW EXECUTE FUNCTION public.reject_discovery_evidence_change();
