-- Upgrade only the authorization predicate on the existing 0042 entry point.
-- Do not grant capabilities, create logins, edit ANY database ACL or touch tenant data.
-- Existing function OID, owner, grants, SECURITY DEFINER settings and COD body are preserved.
DO $migration$
DECLARE
    original text;
    revised text;
    old_guard constant text := $old$EXISTS (SELECT 1 FROM pg_auth_members am WHERE am.member=session_user::regrole OR am.roleid=session_user::regrole)$old$;
    new_guard constant text := $guard$NOT (WITH actor AS (
      SELECT r.oid FROM pg_roles r WHERE r.rolname=session_user AND r.rolcanlogin AND NOT r.rolinherit
        AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
        AND isfinite(r.rolvaliduntil) AND r.rolvaliduntil>clock_timestamp()
        AND r.rolvaliduntil<=clock_timestamp()+interval '4 hours'
        AND r.rolconfig IS NULL
    ), target AS (
      SELECT d.* FROM pg_database d WHERE d.datname=current_database()
        AND d.datname='nokmel_staging_clean' AND d.datallowconn AND NOT d.datistemplate
    ), edges AS (
      SELECT m.* FROM pg_auth_members m, actor a WHERE a.oid IN (m.roleid,m.member,m.grantor)
    ), siblings AS (
      SELECT d.oid FROM pg_database d,actor a,target t WHERE d.oid<>t.oid
        AND has_database_privilege(a.oid,d.oid,'CONNECT,CREATE,TEMP')
    )
    SELECT EXISTS (SELECT FROM actor a,target t WHERE
      NOT EXISTS (SELECT FROM pg_db_role_setting s WHERE s.setrole=a.oid)
      AND has_database_privilege(a.oid,t.oid,'CONNECT')
      AND NOT has_database_privilege(a.oid,t.oid,'CREATE,TEMP,CONNECT WITH GRANT OPTION')
      AND EXISTS (SELECT FROM aclexplode(t.datacl) acl WHERE acl.grantor=t.datdba AND acl.grantee=a.oid
                    AND acl.privilege_type='CONNECT' AND NOT acl.is_grantable)
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(t.datacl,acldefault('d',t.datdba))) acl WHERE acl.grantee=0)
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
        (NOT EXISTS (SELECT FROM siblings) AND NOT EXISTS (SELECT FROM edges))
        OR (
          NOT EXISTS (SELECT FROM siblings WHERE oid NOT IN (1,4,5))
          AND (SELECT count(*) FROM pg_database d JOIN
            (VALUES (1::oid,'template1',true,true),(4::oid,'template0',true,false),(5::oid,'postgres',false,true))
              AS pin(id,name,tmpl,connectable) ON d.oid=pin.id AND d.datname=pin.name
            WHERE d.datdba=10 AND d.datistemplate=pin.tmpl AND d.datallowconn=pin.connectable
              AND CASE WHEN d.oid=5 THEN d.datacl IS NULL ELSE
                ARRAY(SELECT x::text FROM unnest(d.datacl) x ORDER BY x::text COLLATE "C")
                  =ARRAY['=c/cloud_admin','cloud_admin=CTc/cloud_admin']::text[] END)=3
          AND (SELECT count(*) FROM edges)=1
          AND EXISTS (SELECT FROM edges e,pg_roles custodian,pg_roles provider
            WHERE e.roleid=a.oid AND e.member=custodian.oid AND e.grantor=provider.oid
              AND provider.oid=10 AND provider.rolname='cloud_admin' AND provider.rolsuper
              AND custodian.rolname='nokmel_migrator' AND custodian.rolcreaterole
              AND custodian.oid=t.datdba AND custodian.oid=(
                SELECT proowner FROM pg_proc WHERE oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure)
              AND e.admin_option AND NOT e.inherit_option AND NOT e.set_option
              AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.roleid=custodian.oid AND m.member<>provider.oid))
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
       <> 'da1a39c6b8089831523a487a8505dfa3163a75e65c7a74e1c1b20204eebe917b' THEN
      RAISE EXCEPTION '0043 operator predicate does not match reviewed source';
    END IF;
    EXECUTE pg_catalog.format('CREATE OR REPLACE FUNCTION nokmel_private.stage_cod_operator(mode text,spec jsonb,approved_digest text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET timezone=''UTC'' AS %L',revised);
END;
$migration$;
