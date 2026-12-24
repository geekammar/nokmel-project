-- Dormant by default: no grant to any application role, no permit, no backfill.
-- This singular acceptance is not a general-purpose exception to order intake.
CREATE TABLE public.staging_cod_permits (
    id uuid PRIMARY KEY NOT NULL,
    store_id uuid NOT NULL CONSTRAINT staging_cod_permits_store_id_unique UNIQUE
        CONSTRAINT staging_cod_permits_store_id_stores_id_fk REFERENCES public.stores(id) ON DELETE RESTRICT,
    owner_id uuid NOT NULL CONSTRAINT staging_cod_permits_owner_id_users_id_fk REFERENCES public.users(id) ON DELETE RESTRICT,
    approved_by uuid NOT NULL CONSTRAINT staging_cod_permits_approved_by_users_id_fk REFERENCES public.users(id) ON DELETE RESTRICT,
    buyer_id uuid NOT NULL,
    sku_id uuid NOT NULL,
    zone_id uuid NOT NULL,
    unit_price_minor integer NOT NULL,
    shipping_fee_minor integer NOT NULL,
    service_id text NOT NULL,
    release_sha text NOT NULL,
    storefront_connection_id uuid NOT NULL,
    storefront_activated_at timestamptz NOT NULL,
    notification_target_id uuid NOT NULL,
    target_generation integer NOT NULL,
    enrollment_approved_at timestamptz NOT NULL,
    approved_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    bound_quote_id uuid CONSTRAINT staging_cod_permits_bound_quote_id_unique UNIQUE,
    consumed_at timestamptz,
    consumed_order_id uuid CONSTRAINT staging_cod_permits_consumed_order_id_unique UNIQUE,
    CONSTRAINT staging_cod_permit_scope CHECK (
        store_id = '58b86706-ffac-446d-9d2f-c79896bf08df'::uuid
        AND service_id = 'srv-dcj6akuc6qcc73af6skg'
        AND release_sha COLLATE pg_catalog."C" ~ '^[0-9a-f]{40}$'
    ),
    CONSTRAINT staging_cod_permit_window CHECK (
        isfinite(approved_at) AND isfinite(expires_at)
        AND expires_at > approved_at AND expires_at <= approved_at + interval '4 hours'
    ),
    CONSTRAINT staging_cod_permit_money CHECK (
        unit_price_minor > 0 AND shipping_fee_minor >= 0
        AND unit_price_minor::bigint + shipping_fee_minor <= 2147483647
    ),
    CONSTRAINT staging_cod_permit_generation CHECK (target_generation > 0),
    CONSTRAINT staging_cod_permit_spent_pair CHECK (
        (consumed_at IS NULL) = (consumed_order_id IS NULL)
        AND (consumed_at IS NULL OR
            (bound_quote_id IS NOT NULL AND approved_at <= consumed_at AND consumed_at < expires_at))
    ),
    CONSTRAINT staging_cod_permit_buyer_fk FOREIGN KEY(store_id,buyer_id)
        REFERENCES public.channel_buyers(store_id,id) ON DELETE RESTRICT,
    CONSTRAINT staging_cod_permit_sku_fk FOREIGN KEY(store_id,sku_id)
        REFERENCES public.product_skus(store_id,id) ON DELETE RESTRICT,
    CONSTRAINT staging_cod_permit_zone_fk FOREIGN KEY(store_id,zone_id)
        REFERENCES public.store_shipping_zones(store_id,id) ON DELETE RESTRICT,
    CONSTRAINT staging_cod_permit_connection_fk FOREIGN KEY(store_id,storefront_connection_id)
        REFERENCES public.channel_connections(store_id,id) ON DELETE RESTRICT,
    CONSTRAINT staging_cod_permit_target_fk FOREIGN KEY(store_id,notification_target_id)
        REFERENCES public.notification_targets(store_id,id) ON DELETE RESTRICT,
    CONSTRAINT staging_cod_permit_quote_fk FOREIGN KEY(store_id,bound_quote_id)
        REFERENCES public.checkout_quotes(store_id,id) ON DELETE RESTRICT,
    CONSTRAINT staging_cod_permit_order_fk FOREIGN KEY(store_id,consumed_order_id)
        REFERENCES public.orders(store_id,id) ON DELETE RESTRICT
);
--> statement-breakpoint
REVOKE ALL ON TABLE public.staging_cod_permits FROM PUBLIC;
--> statement-breakpoint
-- If creator default privileges would expose new tables to another role,
-- refuse the migration atomically instead of silently adding broad DML.
DO $acl$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c,
        LATERAL pg_catalog.aclexplode(c.relacl) a
        WHERE c.oid = 'public.staging_cod_permits'::regclass AND a.grantee <> c.relowner
    ) THEN
        RAISE EXCEPTION 'Unexpected default grants on staging COD permit table';
    END IF;
END;
$acl$;
--> statement-breakpoint
CREATE FUNCTION public.staging_cod_permit_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $guard$
DECLARE
    n timestamptz := clock_timestamp();
    transitions text[] := ARRAY['bound_quote_id','consumed_at','consumed_order_id','revoked_at'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Cannot delete staging COD permit history' USING ERRCODE='23514';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW.bound_quote_id IS NOT NULL OR NEW.consumed_order_id IS NOT NULL
           OR NEW.consumed_at IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
            RAISE EXCEPTION 'New staging COD permit must be unused' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;

    IF (to_jsonb(OLD) - transitions) IS DISTINCT FROM (to_jsonb(NEW) - transitions)
       OR OLD.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'Immutable staging COD permit' USING ERRCODE='23514';
    END IF;
    IF NEW.revoked_at IS NOT NULL THEN
        IF (to_jsonb(OLD) - 'revoked_at') IS DISTINCT FROM (to_jsonb(NEW) - 'revoked_at') THEN
            RAISE EXCEPTION 'Revocation cannot change a binding' USING ERRCODE='23514';
        END IF;
        NEW.revoked_at := n;
        RETURN NEW;
    END IF;

    IF OLD.consumed_order_id IS NOT NULL OR n < OLD.approved_at OR n >= OLD.expires_at THEN
        RAISE EXCEPTION 'Staging COD permit closed' USING ERRCODE='23514';
    END IF;

    IF OLD.bound_quote_id IS NULL AND NEW.bound_quote_id IS NOT NULL
       AND NEW.consumed_order_id IS NULL AND NEW.consumed_at IS NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.checkout_quotes q
            WHERE q.id = NEW.bound_quote_id AND q.store_id = OLD.store_id
              AND q.buyer_id = OLD.buyer_id AND q.status = 'pending'
              AND q.created_at >= OLD.approved_at AND q.created_at < OLD.expires_at
              AND q.fulfillment_method = 'delivery' AND q.payment_method = 'cod'
              AND q.zone_id = OLD.zone_id AND NOT q.other_area_selected AND q.inventory_tracking
              AND q.subtotal_minor = OLD.unit_price_minor AND q.shipping_fee_minor = OLD.shipping_fee_minor
              AND q.total_minor = OLD.unit_price_minor + OLD.shipping_fee_minor
              AND jsonb_typeof(q.lines) = 'array' AND jsonb_array_length(q.lines) = 1
              AND q.lines @> jsonb_build_array(jsonb_build_object(
                    'skuId',OLD.sku_id::text,'quantity',1,'unitPriceMinor',OLD.unit_price_minor,
                    'lineTotalMinor',OLD.unit_price_minor))
        ) THEN
            RAISE EXCEPTION 'Staging COD quote mismatch' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.bound_quote_id IS NOT NULL AND NEW.bound_quote_id = OLD.bound_quote_id
       AND NEW.consumed_order_id IS NOT NULL AND NEW.consumed_at IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.orders o JOIN public.checkout_quotes q
              ON (q.store_id,q.id,q.order_id) = (o.store_id,o.quote_id,o.id)
            WHERE (o.store_id,o.id) = (OLD.store_id,NEW.consumed_order_id)
              AND o.quote_id = OLD.bound_quote_id AND q.status = 'confirmed'
              AND o.buyer_id = OLD.buyer_id AND q.buyer_id = OLD.buyer_id
              AND o.payment_method = 'cod' AND o.payment_status = 'cod_pending'
              AND o.fulfillment_method = 'delivery' AND o.fulfillment_status = 'pending'
              AND o.zone_id = OLD.zone_id AND NOT o.other_area_selected AND o.inventory_tracking
              AND o.subtotal_minor = OLD.unit_price_minor AND o.shipping_fee_minor = OLD.shipping_fee_minor
              AND o.total_minor = OLD.unit_price_minor + OLD.shipping_fee_minor
              AND (SELECT count(*) FROM public.order_lines l
                     WHERE (l.store_id,l.order_id)=(o.store_id,o.id)) = 1
              AND EXISTS (SELECT 1 FROM public.order_lines l
                     WHERE (l.store_id,l.order_id,l.sku_id)=(o.store_id,o.id,OLD.sku_id)
                       AND l.quantity=1 AND l.unit_price_minor=OLD.unit_price_minor
                       AND l.line_total_minor=OLD.unit_price_minor)
        ) THEN
            RAISE EXCEPTION 'Staging COD order mismatch' USING ERRCODE='23514';
        END IF;
        NEW.consumed_at := n;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Invalid staging COD permit transition' USING ERRCODE='23514';
END;
$guard$;
--> statement-breakpoint
CREATE TRIGGER staging_cod_permit_lifecycle
BEFORE INSERT OR UPDATE OR DELETE ON public.staging_cod_permits
FOR EACH ROW EXECUTE FUNCTION public.staging_cod_permit_transition();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staging_cod_permit_transition() FROM PUBLIC;
--> statement-breakpoint
-- A rollback to older app code must not turn the pilot receipt into a real shipment.
-- No dynamic SQL or caller-controlled relation. Only the indexed read of the marker
-- requires definer rights: otherwise existing merchant roles lacking pilot grants
-- could no longer operate *ordinary* orders within the same store.
CREATE FUNCTION public.staging_cod_order_terminal_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $guard$
DECLARE
    cancel_cols text[] := ARRAY['fulfillment_status','payment_status','cancelled_at',
                                  'cancellation_reason','updated_at','revision'];
BEGIN
    IF TG_RELID <> 'public.orders'::regclass OR TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'Invalid staging COD order guard context' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staging_cod_permits p
                   WHERE p.consumed_order_id = OLD.id AND p.store_id = OLD.store_id) THEN
        RETURN NEW;
    END IF;
    IF OLD.fulfillment_status = 'pending' AND OLD.payment_status = 'cod_pending'
       AND NEW.fulfillment_status = 'cancelled' AND NEW.payment_status = 'cod_cancelled'
       AND NEW.cancelled_at IS NOT NULL AND nullif(btrim(NEW.cancellation_reason), '') IS NOT NULL
       AND NEW.revision = OLD.revision + 1
       AND (to_jsonb(NEW) - cancel_cols) = (to_jsonb(OLD) - cancel_cols) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Staging COD acceptance orders may only be cancelled' USING ERRCODE='23514';
END;
$guard$;
--> statement-breakpoint
CREATE TRIGGER staging_cod_order_no_fulfillment
BEFORE UPDATE ON public.orders
FOR EACH ROW WHEN (OLD.store_id = '58b86706-ffac-446d-9d2f-c79896bf08df'::uuid)
EXECUTE FUNCTION public.staging_cod_order_terminal_guard();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staging_cod_order_terminal_guard() FROM PUBLIC;
