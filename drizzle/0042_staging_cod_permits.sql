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
--> statement-breakpoint
-- Only a future separately provisioned operator can call this bounded routine.
-- It neither returns sensitive bindings nor grants caller access to the tables.
CREATE FUNCTION nokmel_private.stage_cod_operator(mode text, spec jsonb, approved_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET timezone = 'UTC'
AS $op$
DECLARE
    pin_store constant uuid := '58b86706-ffac-446d-9d2f-c79896bf08df';
    pin_service constant text := 'srv-dcj6akuc6qcc73af6skg';
    origin constant text := 'https://nokmel-rnd02c-staging.onrender.com';
    op text; planning boolean; r public.staging_cod_permits%ROWTYPE;
    old_row public.staging_cod_permits%ROWTYPE; present boolean; d text; witness jsonb;
    n timestamptz := clock_timestamp(); result_state text;
    common_keys text[] := ARRAY['id','store_id','service_id','release_sha','current_sha'];
    issue_keys text[] := ARRAY['owner_id','approved_by','sku_id','zone_id','unit_price_minor',
        'shipping_fee_minor','approved_at','expires_at','owner_telegram_id','buyer_telegram_id','enrollment_operation_id'];
BEGIN
    IF session_user <> 'nokmel_stage_cod_operator' OR current_database() <> 'nokmel_staging_clean'
       OR current_user = session_user OR current_setting('transaction_isolation') <> 'serializable'
       OR mode IS NULL OR mode NOT IN ('plan-issue','issue','plan-revoke','revoke') THEN
        RAISE EXCEPTION 'Invalid Stage operator boundary' USING ERRCODE='42501';
    END IF;
    -- The dedicated login is a capability holder, never a DB reader/writer.
    -- Check effective privileges, including PUBLIC, not just direct table ACLs.
    IF NOT EXISTS (SELECT 1 FROM pg_roles pr WHERE pr.rolname=session_user AND pr.rolcanlogin
           AND NOT (pr.rolsuper OR pr.rolbypassrls OR pr.rolcreaterole OR pr.rolcreatedb OR pr.rolreplication))
       OR EXISTS (SELECT 1 FROM pg_auth_members am WHERE am.member=session_user::regrole OR am.roleid=session_user::regrole)
       -- Owning an object confers ALTER/GRANT power even after revoking one's own DML ACL.
       OR EXISTS (SELECT 1 FROM pg_shdepend sd WHERE sd.refclassid='pg_catalog.pg_authid'::regclass
                    AND sd.refobjid=session_user::regrole::oid AND sd.deptype='o')
       OR has_database_privilege(session_user,current_database(),'CREATE,TEMP')
       OR EXISTS (SELECT 1 FROM pg_namespace ns WHERE ns.nspname NOT LIKE 'pg_%' AND ns.nspname<>'information_schema'
                    AND has_schema_privilege(session_user,ns.oid,'CREATE'))
       OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
                  WHERE ns.nspname NOT LIKE 'pg_%' AND ns.nspname <> 'information_schema'
                    AND c.relkind IN ('r','p','v','m','f') AND (
                      has_any_column_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
                      OR has_table_privilege(session_user,c.oid,'DELETE,TRUNCATE,TRIGGER')))
       OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
                  WHERE ns.nspname NOT LIKE 'pg_%' AND ns.nspname <> 'information_schema' AND c.relkind='S'
                    AND has_sequence_privilege(session_user,c.oid,'USAGE,SELECT,UPDATE'))
       OR EXISTS (SELECT 1 FROM pg_proc fn JOIN pg_namespace ns ON ns.oid=fn.pronamespace
                  WHERE ns.nspname NOT LIKE 'pg_%' AND ns.nspname <> 'information_schema'
                    AND has_schema_privilege(session_user,ns.oid,'USAGE')
                    AND fn.oid <> 'nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure
                    AND has_function_privilege(session_user,fn.oid,'EXECUTE'))
       OR has_function_privilege(session_user,'nokmel_private.stage_cod_operator(text,jsonb,text)','EXECUTE WITH GRANT OPTION')
       OR EXISTS (SELECT 1 FROM pg_proc fn, LATERAL aclexplode(fn.proacl) a
                  WHERE fn.oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure
                    AND a.grantee NOT IN (fn.proowner,session_user::regrole::oid)) THEN
        RAISE EXCEPTION 'Operator privileges exceed the approved capability' USING ERRCODE='42501';
    END IF;
    planning := mode LIKE 'plan-%'; op := replace(mode,'plan-','');
    IF planning <> (current_setting('transaction_read_only')='on') THEN
        RAISE EXCEPTION 'Unexpected operator transaction mode' USING ERRCODE='25006';
    END IF;
    IF spec IS NULL OR jsonb_typeof(spec) <> 'object' OR octet_length(spec::text)>4096
       OR NOT (spec ?& common_keys)
       OR spec - (CASE WHEN op='issue' THEN common_keys||issue_keys ELSE common_keys END) <> '{}'::jsonb
       OR EXISTS (SELECT 1 FROM jsonb_each(spec) kv WHERE jsonb_typeof(kv.value) NOT IN ('string','number'))
       OR (op='issue' AND NOT (spec ?& issue_keys)) THEN
        RAISE EXCEPTION 'Invalid operator manifest' USING ERRCODE='22023';
    END IF;
    SELECT * INTO r FROM jsonb_populate_record(NULL::public.staging_cod_permits,spec);
    IF r.id IS NULL OR r.store_id IS DISTINCT FROM pin_store OR r.service_id IS DISTINCT FROM pin_service
       OR r.release_sha COLLATE pg_catalog."C" !~ '^[0-9a-f]{40}$' OR (spec->>'current_sha') COLLATE pg_catalog."C" !~ '^[0-9a-f]{40}$'
       OR (op='issue' AND spec->>'current_sha' <> r.release_sha) THEN
        RAISE EXCEPTION 'Invalid scope or release' USING ERRCODE='22023';
    END IF;
    SELECT * INTO old_row FROM public.staging_cod_permits p WHERE p.store_id = pin_store;
    present := FOUND;
    IF op='revoke' THEN
        IF NOT present OR old_row.id <> r.id OR old_row.release_sha <> r.release_sha
           OR old_row.service_id <> pin_service THEN RAISE EXCEPTION 'Revocation scope not found'; END IF;
        -- No dependency on a live enrollment, stock or an unexpired test window.
        -- Include consumed/bound state in the plan; if checkout wins first, re-plan.
        witness := to_jsonb(old_row) - 'revoked_at';
        result_state := CASE WHEN old_row.revoked_at IS NULL THEN 'revoke' ELSE 'already_revoked' END;
    ELSE
        IF r.approved_at IS NULL OR r.expires_at IS NULL OR NOT isfinite(r.approved_at) OR NOT isfinite(r.expires_at)
           OR r.approved_at>n OR r.expires_at<=n OR r.expires_at>r.approved_at+interval '4 hours'
           OR r.unit_price_minor <= 0 OR r.shipping_fee_minor < 0
           OR spec->>'owner_telegram_id'=spec->>'buyer_telegram_id'
           OR (spec->>'owner_telegram_id') COLLATE pg_catalog."C" !~ '^[1-9][0-9]{0,15}$'
           OR (spec->>'buyer_telegram_id') COLLATE pg_catalog."C" !~ '^[1-9][0-9]{0,15}$' THEN
            RAISE EXCEPTION 'Invalid issue window, actors or amount';
        END IF;
        -- Exact standing Founder approval for managed enrollment + *current*
        -- step-up on the same Founder account. This is NOT COD-specific consent:
        -- the separate protected approval for the exact manifest digest is mandatory.
        IF NOT EXISTS (
          SELECT 1 FROM public.users u JOIN public.founder_mfa_factors f ON f.user_id=u.id
          JOIN public.sessions se ON se.user_id=u.id AND se.mfa_generation=f.generation
          JOIN public.administrative_audit_events a ON a.actor_user_id=u.id
          WHERE u.id=r.approved_by AND u.status='active' AND u.is_platform_admin
            AND f.last_accepted_step IS NOT NULL AND se.revoked_at IS NULL AND se.expires_at>n
            AND se.mfa_verified_at>n-interval '5 minutes' AND se.mfa_verified_at<=n
            AND a.operation_id=(spec->>'enrollment_operation_id')::uuid AND a.outcome='succeeded'
            AND a.store_id=pin_store AND a.target_id=pin_store
            AND a.action IN ('store.managed_bots.approve','store.managed_bots.restore')
            AND NOT EXISTS (SELECT 1 FROM public.administrative_audit_events newer
              WHERE newer.store_id=a.store_id AND newer.action IN ('store.managed_bots.approve','store.managed_bots.restore','store.managed_bots.revoke')
                AND newer.outcome='succeeded' AND newer.id<>a.id AND newer.occurred_at>=a.occurred_at)
        ) THEN RAISE EXCEPTION 'Missing existing Founder evidence'; END IF;
        -- INTO STRICT rejects both absent and ambiguous matches. No caller-supplied
        -- target ID, generation, activation timestamp or enrollment revision is trusted.
        SELECT cb.id,c.id,c.activated_at,t.id,t.generation,e.approved_at,
               jsonb_build_array(ma.id,mb.id,c.provider_bot_id,b.provider_bot_id,
                   pc.claim_nonce,mc.claim_nonce,la.id,na.id,s.order_intake_revision,z.revision,prod.revision)
          INTO STRICT r.buyer_id,r.storefront_connection_id,r.storefront_activated_at,
            r.notification_target_id,r.target_generation,r.enrollment_approved_at,witness
          FROM public.stores s
          JOIN public.memberships m ON m.store_id=s.id AND m.user_id=r.owner_id AND m.role='owner' AND m.status='active'
          JOIN public.users owner_u ON owner_u.id=m.user_id AND owner_u.status='active' AND NOT owner_u.is_platform_admin
          JOIN public.managed_bot_enrollments e ON e.store_id=s.id AND e.owner_id=m.user_id AND e.approved_by=r.approved_by
             AND e.status='active' AND e.revoked_at IS NULL AND e.telegram_user_id=spec->>'owner_telegram_id'
          JOIN public.channel_connections c ON c.store_id=s.id AND c.provider='telegram' AND c.status='active'
             AND c.linked_by_user_id=m.user_id AND c.provider_verified_at<=c.activated_at
             AND c.linked_telegram_user_id=e.telegram_user_id AND c.linked_telegram_chat_id=e.telegram_user_id
             AND c.webhook_url=(origin||'/api/channels/telegram/'||c.id::text||'/webhook')
          JOIN public.channel_buyers cb ON (cb.store_id,cb.connection_id,cb.provider_bot_id)=(s.id,c.id,c.provider_bot_id)
             AND cb.provider_user_id=spec->>'buyer_telegram_id'
          JOIN public.managed_bot_attempts ma ON ma.store_id=s.id AND ma.owner_id=m.user_id AND ma.purpose='storefront'
             AND ma.manager_bot_id='9140192605' AND ma.child_bot_id=c.provider_bot_id AND ma.telegram_user_id=e.telegram_user_id
             AND ma.provisioned_at IS NOT NULL AND ma.revoked_at IS NULL
          JOIN public.channel_link_attempts la ON la.store_id=s.id AND la.connection_id=c.id AND la.state='confirmed'
             AND la.managed_provisioning_id=ma.id AND la.confirmed_by_user_id=m.user_id AND la.confirmed_at=c.activated_at
             AND la.expected_telegram_user_id=e.telegram_user_id AND la.candidate_telegram_user_id=e.telegram_user_id
             AND la.candidate_chat_id=e.telegram_user_id
          JOIN public.provider_bot_claims pc ON pc.store_id=s.id AND pc.target_row_id=c.id AND pc.role='storefront'
             AND pc.provider='telegram' AND pc.provider_bot_id=c.provider_bot_id AND pc.phase='completed'
             AND NOT pc.unresolved_external_effect AND pc.allow_widget_queries IS FALSE AND pc.webhook_url=c.webhook_url AND pc.webhook_secret_hash=c.webhook_secret_hash
          JOIN public.notification_targets t ON t.store_id=s.id AND t.active AND t.provider='telegram' AND t.kind='merchant'
          JOIN public.notification_bots b ON b.store_id=s.id AND b.id=t.bot_id AND b.status='active' AND b.provider='telegram'
             AND b.generation=t.generation AND b.created_by_user_id=m.user_id AND b.provider_verified_at<=b.activated_at
             AND b.linked_telegram_user_id=e.telegram_user_id AND b.linked_telegram_chat_id=e.telegram_user_id
             AND b.last_test_status='sent' AND b.last_test_at>=b.activated_at
             AND b.webhook_url=(origin||'/api/channels/notification/telegram/'||b.id::text||'/webhook')
          JOIN public.managed_bot_attempts mb ON mb.store_id=s.id AND mb.owner_id=m.user_id AND mb.purpose='merchant'
             AND mb.manager_bot_id='9114498103' AND mb.child_bot_id=b.provider_bot_id AND mb.telegram_user_id=e.telegram_user_id
             AND mb.provisioned_at IS NOT NULL AND mb.revoked_at IS NULL
          JOIN public.notification_bot_attempts na ON na.store_id=s.id AND na.bot_id=b.id AND na.state='confirmed'
             AND na.managed_provisioning_id=mb.id AND na.confirmed_by_user_id=m.user_id AND na.confirmed_at=b.activated_at
             AND na.expected_telegram_user_id=e.telegram_user_id AND na.candidate_telegram_user_id=e.telegram_user_id
             AND na.candidate_chat_id=e.telegram_user_id
          JOIN public.provider_bot_claims mc ON mc.store_id=s.id AND mc.target_row_id=b.id AND mc.role='merchant'
             AND mc.provider='telegram' AND mc.provider_bot_id=b.provider_bot_id AND mc.phase='completed'
             AND NOT mc.unresolved_external_effect AND mc.allow_widget_queries IS FALSE AND mc.webhook_url=b.webhook_url AND mc.webhook_secret_hash=b.webhook_secret_hash
          JOIN public.product_skus sku ON sku.store_id=s.id AND sku.id=r.sku_id AND sku.price_minor=r.unit_price_minor
          JOIN public.products prod ON prod.store_id=s.id AND prod.id=sku.product_id AND prod.sale_enabled AND prod.status='published'
          JOIN public.categories cat ON cat.store_id=s.id AND cat.id=prod.category_id AND cat.enabled
          JOIN public.inventory stock ON stock.store_id=s.id AND stock.sku_id=sku.id
          JOIN public.store_shipping_zones z ON z.store_id=s.id AND z.id=r.zone_id AND z.enabled AND z.fee_minor=r.shipping_fee_minor
          WHERE s.id=pin_store AND s.status='active' AND NOT s.order_intake_enabled
            AND s.cash_on_delivery_enabled AND s.fulfillment_method='delivery' AND s.inventory_tracking_enabled
            -- The protected operator also fences stale name-only manager rows before
            -- issuing a permit. Never treat a manager-renamed child as its own actor.
            AND c.bot_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'
            AND b.bot_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'
            AND lower(c.bot_username) NOT IN ('nokmelxyz_bot','nokmelnotif_bot')
            AND lower(b.bot_username) NOT IN ('nokmelxyz_bot','nokmelnotif_bot')
            AND c.provider_bot_id<>b.provider_bot_id AND c.provider_bot_id NOT IN ('9140192605','9114498103')
            AND b.provider_bot_id NOT IN ('9140192605','9114498103')
            AND stock.on_hand > coalesce((SELECT sum(ir.quantity) FROM public.inventory_reservations ir
                WHERE ir.store_id=s.id AND ir.sku_id=sku.id AND ir.status='active'),0);
        IF present AND (to_jsonb(old_row) IS DISTINCT FROM to_jsonb(r)) THEN
            RAISE EXCEPTION 'An incompatible, bound, revoked or spent permit already exists';
        END IF;
        witness := jsonb_build_array(to_jsonb(r),witness);
        result_state := CASE WHEN present THEN 'already_issued' ELSE 'issue' END;
    END IF;
    d := encode(sha256(convert_to(jsonb_build_array('nokmel.cod.operator.v1',op,spec,witness)::text,'UTF8')),'hex');
    IF planning THEN
        IF approved_digest IS NOT NULL THEN RAISE EXCEPTION 'Unexpected plan input'; END IF;
        RETURN jsonb_build_object('state',result_state,'digest',d);
    END IF;
    IF approved_digest IS NULL OR approved_digest IS DISTINCT FROM d THEN RAISE EXCEPTION 'Plan differs from approval'; END IF;
    IF op='issue' AND NOT present THEN
        INSERT INTO public.staging_cod_permits SELECT (r).*;
        result_state := 'issued';
    ELSIF op='revoke' AND old_row.revoked_at IS NULL THEN
        UPDATE public.staging_cod_permits SET revoked_at=clock_timestamp()
          WHERE id=r.id AND store_id=pin_store AND revoked_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'Revocation raced; re-plan'; END IF;
        result_state := 'revoked';
    END IF;
    RETURN jsonb_build_object('state',result_state,'digest',d);
END;
$op$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION nokmel_private.stage_cod_operator(text,jsonb,text) FROM PUBLIC;
