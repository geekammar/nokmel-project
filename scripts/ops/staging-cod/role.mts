// Supplemental target/expiry/privilege checks on the same attested lease immediately
// before the exact 0042 routine. The routine still enforces its own full ACL/function/row guards.
export const operatorRoleCheckSQL=`SELECT current_database()='nokmel_staging_clean' AND current_user='nokmel_stage_cod_operator'
 AND session_user=current_user AND NOT pg_is_in_recovery() AND current_setting('transaction_isolation')='serializable'
 AND current_setting('server_version_num')::int BETWEEN 160000 AND 189999
 AND EXISTS (SELECT FROM pg_roles r WHERE r.rolname=session_user AND r.rolcanlogin
   AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
   AND isfinite(r.rolvaliduntil) AND r.rolvaliduntil>clock_timestamp()
   AND r.rolvaliduntil<=clock_timestamp()+interval '4 hours'
   AND ($1::timestamptz IS NULL OR r.rolvaliduntil<=$1::timestamptz))
 AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=session_user::regrole OR roleid=session_user::regrole)
 AND NOT EXISTS(SELECT FROM pg_shdepend WHERE refclassid='pg_catalog.pg_authid'::regclass
   AND refobjid=session_user::regrole::oid AND deptype='o')
 AND NOT has_database_privilege(session_user,current_database(),'CREATE,TEMP,CONNECT WITH GRANT OPTION')
 AND NOT EXISTS(SELECT FROM pg_database d WHERE d.datallowconn AND d.datname<>current_database()
   AND has_database_privilege(session_user,d.oid,'CONNECT,CREATE,TEMP'))
 AND NOT has_parameter_privilege(session_user,'session_replication_role','SET,ALTER SYSTEM')
 AND NOT EXISTS(SELECT FROM pg_namespace n WHERE left(n.nspname,3)<>'pg_'
   AND n.nspname<>'information_schema' AND has_schema_privilege(session_user,n.oid,'CREATE,USAGE WITH GRANT OPTION'))
 AND CASE WHEN current_setting('server_version_num')::int>=170000 THEN NOT EXISTS(
   SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE c.relkind IN ('r','p','v','m','f') AND left(n.nspname,3)<>'pg_'
    AND n.nspname<>'information_schema' AND has_table_privilege(session_user,c.oid,'MAINTAIN')) ELSE TRUE END
 AND has_schema_privilege(session_user,'nokmel_private','USAGE')
 AND EXISTS (SELECT FROM pg_proc p WHERE p.oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure
   AND p.prosecdef AND p.proowner='nokmel_migrator'::regrole
   AND p.prorettype='jsonb'::regtype AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
   AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp','TimeZone=UTC']::text[]
   AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='f4bbd248892606552abfafaabee791dbb790cd3feee9b04d002f0cdbb3f7d216'
   AND has_function_privilege(session_user,p.oid,'EXECUTE')
   AND NOT has_function_privilege(session_user,p.oid,'EXECUTE WITH GRANT OPTION')
   AND EXISTS(SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=session_user::regrole::oid
     AND a.grantor=p.proowner AND a.privilege_type='EXECUTE' AND NOT a.is_grantable)
   AND NOT EXISTS(SELECT FROM aclexplode(p.proacl) a WHERE a.grantee NOT IN(p.proowner,session_user::regrole::oid)))
 AS ok`;
