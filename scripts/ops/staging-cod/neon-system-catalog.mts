// Branch-specific reference, not generic Neon defaults or trust on first use.
// Observed on pinned staging branch br-noisy-rice-bd4ou915 (PG 18.7),
// in separate read-only transactions under both runtime and migrator roles.
// Core callable definitions and privileges are included: ownership or counts alone
// do not establish that a provider routine/view has its reviewed implementation.
export const systemCatalogHashes = Object.freeze({
  postgres: "6d9466ba51d81af21e658281145a5f1ed834f793f7c5976316c08a0f765a4d1e",
  template1: "24f33727cf14269309dfaff47328938a6448ebc4eb4888f7e5942dd9555d9dee",
} as const);

// Run only on an independently identity-checked direct connection to a fixed
// provider database. No application rows, statistics text, large object contents,
// foreign credentials, or provider routines are read/executed. Review input is
// catalog metadata only. No runtime parameters or caller-supplied baseline.
// Exclude volatile storage/statistics counters; retain role/ACL, logical surface
// and callable semantics. Any catalog drift or unavailable read blocks the test
// pending independent review; pg_temp namespaces are deliberately *not* skipped.
// The snapshots from two databases are not a distributed atomic transaction.
export const systemCatalogSQL = `
WITH local_db AS (
  SELECT d.oid, d.datname, d.datdba, d.datistemplate, d.datallowconn, d.datacl
    FROM pg_database d WHERE d.datname = current_database()
), inventory(kind, item) AS (
  SELECT 'identity', jsonb_build_array('neon-cod-system-catalog-v1', current_setting('server_version_num'), d.oid, d.datname, d.datdba, d.datistemplate, d.datallowconn, d.datacl) FROM local_db d
  UNION ALL SELECT 'namespace', to_jsonb(n) FROM pg_namespace n
  UNION ALL SELECT 'extension', to_jsonb(e) FROM pg_extension e
  UNION ALL SELECT 'shared-role-reference', to_jsonb(s) FROM pg_shdepend s JOIN local_db d ON d.oid=s.dbid
  UNION ALL SELECT 'relation', jsonb_build_array(c.oid,c.relname,c.relnamespace,c.reltype,c.reloftype,c.relowner,c.relam,c.relpersistence,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relreplident,c.relispartition,c.relacl,c.reloptions) FROM pg_class c
  UNION ALL SELECT 'column', jsonb_build_array(a.attrelid,a.attnum,a.attname,a.atttypid,a.atttypmod,a.attcollation,a.attnotnull,a.attidentity,a.attgenerated,a.attisdropped,a.attacl) FROM pg_attribute a
  UNION ALL SELECT 'routine', to_jsonb(p) FROM pg_proc p
  UNION ALL SELECT 'aggregate', to_jsonb(a) FROM pg_aggregate a
  UNION ALL SELECT 'attr-default', to_jsonb(a) FROM pg_attrdef a
  UNION ALL SELECT 'constraint', to_jsonb(c) FROM pg_constraint c
  UNION ALL SELECT 'index', to_jsonb(i) FROM pg_index i
  UNION ALL SELECT 'opclass', to_jsonb(c) FROM pg_opclass c
  UNION ALL SELECT 'opfamily', to_jsonb(f) FROM pg_opfamily f
  UNION ALL SELECT 'index-operator', to_jsonb(o) FROM pg_amop o
  UNION ALL SELECT 'index-routine', to_jsonb(p) FROM pg_amproc p
  UNION ALL SELECT 'type-transform', to_jsonb(t) FROM pg_transform t
  UNION ALL SELECT 'rewrite', to_jsonb(r) FROM pg_rewrite r
  UNION ALL SELECT 'policy', to_jsonb(p) FROM pg_policy p
  UNION ALL SELECT 'trigger', to_jsonb(t) FROM pg_trigger t
  UNION ALL SELECT 'event-trigger', to_jsonb(e) FROM pg_event_trigger e
  UNION ALL SELECT 'language', to_jsonb(l) FROM pg_language l
  UNION ALL SELECT 'cast', to_jsonb(c) FROM pg_cast c
  UNION ALL SELECT 'operator', to_jsonb(o) FROM pg_operator o
  UNION ALL SELECT 'type', jsonb_build_array(t.oid,t.typnamespace,t.typname,t.typowner,t.typtype,t.typcategory,t.typisdefined,t.typrelid,t.typelem,t.typbasetype,t.typinput,t.typoutput,t.typreceive,t.typsend,t.typmodin,t.typmodout,t.typanalyze,t.typsubscript,t.typacl) FROM pg_type t
  UNION ALL SELECT 'default-acl', to_jsonb(a) FROM pg_default_acl a
  UNION ALL SELECT 'extension-member', jsonb_build_array(d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype) FROM pg_depend d WHERE d.deptype IN ('e','x')
  UNION ALL SELECT 'closed-surfaces', jsonb_build_array(
    (SELECT count(*) FROM pg_largeobject_metadata), (SELECT count(*) FROM pg_foreign_data_wrapper),
    (SELECT count(*) FROM pg_foreign_server), (SELECT count(*) FROM pg_foreign_table), (SELECT count(*) FROM pg_publication))
), fixed_rows AS (
  SELECT encode(sha256(convert_to(jsonb_build_array(kind,item)::text,'UTF8')),'hex') COLLATE "C" AS h FROM inventory
)
SELECT encode(sha256(convert_to(string_agg(h,'' ORDER BY h),'UTF8')),'hex') AS digest FROM fixed_rows
HAVING current_setting('transaction_read_only') = 'on'
   AND current_setting('search_path') = 'pg_catalog'
   AND current_database() IN ('postgres','template1');
`;
