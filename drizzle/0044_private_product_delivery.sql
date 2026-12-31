ALTER TABLE "stores" ADD COLUMN "automatic_delivery_default" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "automatic_delivery" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "product_delivery_content" (
  "product_id" uuid PRIMARY KEY NOT NULL,
  "store_id" uuid NOT NULL,
  "message" text NOT NULL,
  "url" text,
  "file_name" text,
  "file_bytes" bytea,
  "revision" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_delivery_content_product_store_fk" FOREIGN KEY ("product_id", "store_id") REFERENCES "products"("id", "store_id") ON DELETE cascade,
  CONSTRAINT "product_delivery_content_message_valid" CHECK (length(trim("message")) between 1 and 1000),
  CONSTRAINT "product_delivery_content_url_valid" CHECK ("url" is null or length("url") between 1 and 2048),
  CONSTRAINT "product_delivery_content_file_valid" CHECK (("file_name" is null and "file_bytes" is null) or ("file_name" is not null and "file_bytes" is not null and length("file_name") between 1 and 120 and octet_length("file_bytes") between 1 and 2097152)),
  CONSTRAINT "product_delivery_content_revision_valid" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE INDEX "product_delivery_content_store_idx" ON "product_delivery_content" ("store_id");

--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_id_store_unique" UNIQUE ("id", "store_id");
--> statement-breakpoint
CREATE TABLE "order_delivery_snapshots" (
  "order_line_id" uuid PRIMARY KEY NOT NULL,
  "store_id" uuid NOT NULL,
  "message" text NOT NULL,
  "url" text,
  "file_name" text,
  "file_bytes" bytea,
  "released_at" timestamp with time zone,
  CONSTRAINT "order_delivery_snapshots_line_store_fk" FOREIGN KEY ("order_line_id", "store_id") REFERENCES "order_lines"("id", "store_id") ON DELETE cascade,
  CONSTRAINT "order_delivery_snapshots_message_valid" CHECK (length(trim("message")) between 1 and 1000),
  CONSTRAINT "order_delivery_snapshots_file_valid" CHECK (("file_name" is null and "file_bytes" is null) or ("file_name" is not null and "file_bytes" is not null and octet_length("file_bytes") between 1 and 2097152))
);

--> statement-breakpoint
ALTER TYPE "notification_intent_kind" ADD VALUE 'digital_delivery';
--> statement-breakpoint
ALTER TABLE "notification_intents" DROP CONSTRAINT "notification_intents_order_kind_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX "notification_intents_order_kind_delivery_unique" ON "notification_intents" ("order_id", "kind", (coalesce("payload"->>'deliveryLineId', '')));
--> statement-breakpoint
ALTER TABLE "notification_intents" ADD CONSTRAINT "notification_intents_delivery_payload" CHECK (
  ("kind"::text = 'digital_delivery' AND jsonb_typeof("payload") = 'object'
    AND coalesce("payload"->>'deliveryLineId', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND "payload" = jsonb_build_object('deliveryLineId', "payload"->>'deliveryLineId'))
  OR ("kind"::text <> 'digital_delivery' AND NOT ("payload" ? 'deliveryLineId'))
);
