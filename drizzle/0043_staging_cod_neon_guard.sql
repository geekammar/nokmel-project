-- Upgrade only the authorization predicate on the existing 0042 entry point.
-- Do not grant capabilities, create logins, edit ANY database ACL or touch tenant data.
-- Existing function OID, owner, grants, SECURITY DEFINER settings and COD body are preserved.
DO $migration$
DECLARE
    original text;
    revised text;
    old_guard constant text := $old$EXISTS (SELECT 1 FROM pg_auth_members am WHERE am.member=session_user::regrole OR am.roleid=session_user::regrole)$old$;
    new_guard constant text := $guard$NOT (WITH actor AS (
      SELECT actor_role.oid FROM pg_roles actor_role WHERE actor_role.rolname=session_user AND actor_role.rolcanlogin AND NOT actor_role.rolinherit
        AND NOT (actor_role.rolsuper OR actor_role.rolbypassrls OR actor_role.rolcreaterole OR actor_role.rolcreatedb OR actor_role.rolreplication)
        AND isfinite(actor_role.rolvaliduntil) AND actor_role.rolvaliduntil>clock_timestamp()
        AND actor_role.rolvaliduntil<=clock_timestamp()+interval '15 minutes'
        AND actor_role.rolconnlimit=3 AND actor_role.rolconfig IS NULL
    ), target AS (
      SELECT catalog_db.* FROM pg_database catalog_db WHERE catalog_db.datname=current_database()
        AND catalog_db.datname='nokmel_staging_clean' AND catalog_db.oid=311296 AND catalog_db.datallowconn AND NOT catalog_db.datistemplate
    ), edges AS (
      SELECT m.* FROM pg_auth_members m, actor a WHERE a.oid IN (m.roleid,m.member,m.grantor)
    ), siblings AS (
      SELECT catalog_db.oid FROM pg_database catalog_db,actor a,target t WHERE catalog_db.oid<>t.oid
        AND has_database_privilege(a.oid,catalog_db.oid,'CONNECT,CREATE,TEMP')
    )
    SELECT EXISTS (SELECT FROM actor a,target t WHERE
      NOT EXISTS (SELECT FROM pg_db_role_setting s WHERE s.setrole=a.oid)
      AND has_database_privilege(a.oid,t.oid,'CONNECT')
      AND NOT has_database_privilege(a.oid,t.oid,'CREATE,TEMP,CONNECT WITH GRANT OPTION')
      AND EXISTS (SELECT FROM aclexplode(t.datacl) acl WHERE acl.grantor=t.datdba AND acl.grantee=a.oid
                    AND acl.privilege_type='CONNECT' AND NOT acl.is_grantable)
      AND NOT EXISTS (SELECT FROM aclexplode(t.datacl) acl WHERE acl.grantee=a.oid
          AND (acl.grantor<>t.datdba OR acl.privilege_type<>'CONNECT' OR acl.is_grantable))
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(t.datacl,acldefault('d',t.datdba))) acl WHERE acl.grantee=0)
      AND EXISTS (
        SELECT FROM pg_namespace private_ns,pg_proc fn
        WHERE private_ns.oid='nokmel_private'::regnamespace AND fn.pronamespace=private_ns.oid
          AND fn.oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure
          AND EXISTS (SELECT FROM aclexplode(private_ns.nspacl) x WHERE x.grantee=a.oid AND x.grantor=private_ns.nspowner
                        AND x.privilege_type='USAGE' AND NOT x.is_grantable)
          AND NOT EXISTS (SELECT FROM aclexplode(coalesce(private_ns.nspacl,acldefault('n',private_ns.nspowner))) x
              WHERE x.grantee=0 OR (x.grantee=a.oid AND (x.grantor<>private_ns.nspowner OR x.privilege_type<>'USAGE' OR x.is_grantable)))
          AND EXISTS (SELECT FROM aclexplode(fn.proacl) x WHERE x.grantee=a.oid AND x.grantor=fn.proowner
                        AND x.privilege_type='EXECUTE' AND NOT x.is_grantable)
          AND NOT EXISTS (SELECT FROM aclexplode(coalesce(fn.proacl,acldefault('f',fn.proowner))) x
              WHERE x.grantee<>fn.proowner AND (x.grantee<>a.oid OR x.grantor<>fn.proowner OR x.privilege_type<>'EXECUTE' OR x.is_grantable)))
      -- pg_shdepend is not an effective-PUBLIC privilege census. Inspect the target
      -- application surfaces as the issuer in BOTH the CLI and definer guards.
      AND NOT EXISTS (SELECT FROM pg_class rel JOIN pg_namespace ns ON ns.oid=rel.relnamespace
        WHERE left(ns.nspname,3)<>'pg_' AND ns.nspname<>'information_schema'
          AND ((rel.relkind IN ('r','p','v','m','f') AND (
               has_any_column_privilege(a.oid,rel.oid,'SELECT,INSERT,UPDATE,REFERENCES')
               OR has_table_privilege(a.oid,rel.oid,'DELETE,TRUNCATE,TRIGGER')))
            OR (rel.relkind='S' AND has_sequence_privilege(a.oid,rel.oid,'USAGE,SELECT,UPDATE'))))
      AND NOT EXISTS (SELECT FROM pg_proc routine JOIN pg_namespace ns ON ns.oid=routine.pronamespace
        WHERE left(ns.nspname,3)<>'pg_' AND ns.nspname<>'information_schema'
          AND has_schema_privilege(a.oid,ns.oid,'USAGE') AND has_function_privilege(a.oid,routine.oid,'EXECUTE')
          AND routine.oid<>'nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure)
      AND NOT EXISTS (SELECT FROM pg_foreign_server srv WHERE has_server_privilege(a.oid,srv.oid,'USAGE'))
      AND NOT EXISTS (SELECT FROM pg_foreign_data_wrapper fdw
        WHERE has_foreign_data_wrapper_privilege(a.oid,fdw.oid,'USAGE'))
      AND NOT EXISTS (SELECT FROM pg_parameter_acl pa,LATERAL aclexplode(pa.paracl) grant_entry
        WHERE grant_entry.grantee IN (0,a.oid))
      AND NOT EXISTS (SELECT FROM pg_default_acl defs,LATERAL aclexplode(defs.defaclacl) grant_entry
        WHERE grant_entry.grantee IN (0,a.oid) AND defs.defaclobjtype IN ('r','S','f','n','L'))
      -- Existing business/storage objects are never part of the provider exception.
      AND NOT EXISTS (SELECT FROM pg_largeobject_metadata)
      AND NOT EXISTS (SELECT FROM pg_proc lo WHERE lo.pronamespace='pg_catalog'::regnamespace
        AND lo.proname IN ('lo_import','lo_export') AND has_function_privilege(a.oid,lo.oid,'EXECUTE'))
      AND NOT EXISTS (SELECT FROM pg_shdepend dep WHERE dep.refclassid='pg_catalog.pg_authid'::regclass
        AND dep.refobjid=a.oid AND (dep.deptype='o' OR (dep.deptype IN ('a','i','r') AND NOT (
          (dep.dbid=0 AND dep.classid='pg_catalog.pg_database'::regclass AND dep.objid=t.oid)
          OR (dep.dbid=0 AND dep.classid='pg_catalog.pg_auth_members'::regclass AND dep.objid IN (SELECT oid FROM edges))
          OR (dep.dbid=t.oid AND dep.classid='pg_catalog.pg_namespace'::regclass AND dep.objid='nokmel_private'::regnamespace)
          OR (dep.dbid=t.oid AND dep.classid='pg_catalog.pg_proc'::regclass AND dep.objid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure)
        ))))
      AND NOT EXISTS (SELECT FROM pg_namespace ns WHERE left(ns.nspname,3)<>'pg_' AND ns.nspname<>'information_schema'
        AND has_schema_privilege(a.oid,ns.oid,'CREATE,USAGE WITH GRANT OPTION'))
      AND NOT has_parameter_privilege(a.oid,'session_replication_role','SET,ALTER SYSTEM')
      AND CASE WHEN current_setting('server_version_num')::int>=170000 THEN NOT EXISTS(
        SELECT FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
        WHERE c.relkind IN ('r','p','v','m','f') AND left(ns.nspname,3)<>'pg_' AND ns.nspname<>'information_schema'
          AND has_table_privilege(a.oid,c.oid,'MAINTAIN')) ELSE true END
      AND (
        (NOT EXISTS (SELECT FROM siblings) AND NOT EXISTS (SELECT FROM edges)
         AND NOT EXISTS (SELECT FROM pg_proc lo WHERE lo.pronamespace='pg_catalog'::regnamespace
           AND lo.proname IN ('lo_create','lo_creat','lo_from_bytea') AND has_function_privilege(a.oid,lo.oid,'EXECUTE')))
        OR (
          NOT EXISTS (SELECT FROM siblings WHERE oid NOT IN (1,4,5))
          -- Exact observed Stage target catalog. NULL function ACL means owner + PUBLIC
          -- EXECUTE by default; never accept an expanded custom ACL, a new overload,
          -- a textual look-alike, a definer, or PUBLIC import. System catalogs are
          -- independently fingerprinted on the CLI; no application row is inspected.
          AND (SELECT count(*) FROM pg_proc lo WHERE lo.pronamespace=11
            AND lo.proname IN ('lo_create','lo_creat','lo_from_bytea','lo_import'))=5
          AND (SELECT count(*) FROM pg_proc lo JOIN (VALUES
              (715::oid,'lo_create','26','be_lo_create',true),
              (957::oid,'lo_creat','23','be_lo_creat',true),
              (3457::oid,'lo_from_bytea','26 17','be_lo_from_bytea',true),
              (764::oid,'lo_import','25','be_lo_import',false),
              (767::oid,'lo_import','25 26','be_lo_import_with_oid',false)
            ) AS approved_lo(proc_oid,proc_name,arg_ids,internal_symbol,actor_execute)
              ON lo.oid=approved_lo.proc_oid AND lo.proname=approved_lo.proc_name
               AND lo.proargtypes::text=approved_lo.arg_ids AND lo.prosrc=approved_lo.internal_symbol
            WHERE lo.pronamespace=11 AND lo.proowner=10 AND lo.prolang=12 AND lo.prokind='f'
              AND lo.prorettype=26 AND NOT lo.proretset AND NOT lo.prosecdef AND lo.proconfig IS NULL
              AND lo.proisstrict AND lo.provolatile='v' AND lo.proparallel='u' AND NOT lo.proleakproof
              AND lo.provariadic=0 AND lo.pronargdefaults=0
              AND CASE WHEN approved_lo.actor_execute THEN lo.proacl IS NULL
                   ELSE lo.proacl::text='{cloud_admin=X/cloud_admin}' END
              AND has_function_privilege(a.oid,lo.oid,'EXECUTE')=approved_lo.actor_execute
              AND NOT has_function_privilege(a.oid,lo.oid,'EXECUTE WITH GRANT OPTION'))=5
          AND (SELECT count(*) FROM pg_database catalog_db JOIN
            (VALUES (1::oid,'template1',true,true),(4::oid,'template0',true,false),(5::oid,'postgres',false,true))
              AS pin(id,name,tmpl,connectable) ON catalog_db.oid=pin.id AND catalog_db.datname=pin.name
            WHERE catalog_db.datdba=10 AND catalog_db.datistemplate=pin.tmpl AND catalog_db.datallowconn=pin.connectable
              AND CASE WHEN catalog_db.oid=5 THEN catalog_db.datacl IS NULL ELSE
                ARRAY(SELECT x::text FROM unnest(catalog_db.datacl) x ORDER BY x::text COLLATE "C")
                  =ARRAY['=c/cloud_admin','cloud_admin=CTc/cloud_admin']::text[] END)=3
          AND (SELECT count(*) FROM edges)=1
          AND EXISTS (SELECT FROM edges e,pg_roles custodian,pg_roles provider
            WHERE e.roleid=a.oid AND e.member=custodian.oid AND e.grantor=provider.oid
              AND provider.oid=10 AND provider.rolname='cloud_admin' AND provider.rolsuper
              AND custodian.rolname='nokmel_migrator' AND custodian.rolcreaterole
              AND custodian.oid=t.datdba AND custodian.oid=(
                SELECT proowner FROM pg_proc WHERE oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure)
              AND e.admin_option AND NOT e.inherit_option AND NOT e.set_option
              AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.roleid IN (custodian.oid,provider.oid) AND m.member<>provider.oid))
        )
      )
    ))$guard$;
    fn constant regprocedure := 'nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure;
BEGIN
    SELECT p.prosrc INTO STRICT original FROM pg_catalog.pg_proc p
      WHERE p.oid=fn AND p.proowner=current_user::regrole AND p.prosecdef
        AND p.prorettype='jsonb'::regtype AND p.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
        AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp','TimeZone=UTC']::text[]
        AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) x
          WHERE x.grantee<>p.proowner AND NOT (x.grantee=coalesce(pg_catalog.to_regrole('nokmel_stage_cod_operator')::oid,0)
            AND x.grantee<>0 AND x.privilege_type='EXECUTE' AND x.grantor=p.proowner AND NOT x.is_grantable));
    IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(original,'UTF8')),'hex')
       <> 'f4bbd248892606552abfafaabee791dbb790cd3feee9b04d002f0cdbb3f7d216' THEN
      RAISE EXCEPTION '0043 requires the exact 0042 operator body';
    END IF;
    revised:=pg_catalog.replace(pg_catalog.replace(original,old_guard,new_guard),
        $prev$ns.nspname NOT LIKE 'pg_%'$prev$,$literal$left(ns.nspname,3)<>'pg_'$literal$);
    IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(revised,'UTF8')),'hex')
       <> 'ed28e23ea224ec53277e094825d9925303ff3a989ca3ed36d243a91e2aa95ddf' THEN
      RAISE EXCEPTION '0043 operator predicate does not match reviewed source';
    END IF;
    EXECUTE pg_catalog.format('CREATE OR REPLACE FUNCTION nokmel_private.stage_cod_operator(mode text,spec jsonb,approved_digest text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET timezone=''UTC'' AS %L',revised);
END;
$migration$;
