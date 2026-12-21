CREATE SCHEMA nokmel_private;
--> statement-breakpoint
REVOKE ALL ON SCHEMA nokmel_private FROM PUBLIC;
--> statement-breakpoint
-- PostgreSQL requires UPDATE privilege even for FOR SHARE. Give the runtime
-- only a scoped locking capability, not the ability to edit memberships.
CREATE FUNCTION nokmel_private.lock_membership(p_store uuid, p_user uuid)
RETURNS TABLE (id uuid, store_id uuid, user_id uuid, role public.membership_role, status public.membership_status)
LANGUAGE sql VOLATILE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT m.id, m.store_id, m.user_id, m.role, m.status
  FROM public.memberships AS m
  WHERE m.store_id = p_store AND m.user_id = p_user
  FOR SHARE OF m
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION nokmel_private.lock_membership(uuid, uuid) FROM PUBLIC;
