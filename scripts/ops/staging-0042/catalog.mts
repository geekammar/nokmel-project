// Read-only post-0042 catalog and least-privilege witness. No DDL or row content is returned.
// Call in the operator's pinned target/snapshot, with the immutable, hash-verified migration text.
export type Query = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
type Row = Record<string, unknown>;
type State = "absent" | "ungranted" | "ready";
const fail = (code: string): never => { throw new Error("0042 catalog: " + code); };
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const one = (a: Row[], code: string): Row => a.length === 1 ? a[0]! : fail(code);
const exact = (a: string[], b: string[], code: string) => { if (!eq(a.sort(), b.sort())) fail(code); };
const table = "staging_cod_permits";
const uuid = "58b86706-ffac-446d-9d2f-c79896bf08df";
const attrs = [
  ["id","uuid"],["store_id","uuid"],["owner_id","uuid"],["approved_by","uuid"],["buyer_id","uuid"],
  ["sku_id","uuid"],["zone_id","uuid"],["unit_price_minor","integer"],["shipping_fee_minor","integer"],
  ["service_id","text"],["release_sha","text"],["storefront_connection_id","uuid"],
  ["storefront_activated_at","timestamp with time zone"],["notification_target_id","uuid"],
  ["target_generation","integer"],["enrollment_approved_at","timestamp with time zone"],
  ["approved_at","timestamp with time zone"],["expires_at","timestamp with time zone"],
  ["revoked_at","timestamp with time zone"],["bound_quote_id","uuid"],["consumed_at","timestamp with time zone"],
  ["consumed_order_id","uuid"],
] as const;
const unique: Record<string, string> = {
  staging_cod_permits_pkey:"id", staging_cod_permits_store_id_unique:"store_id",
  staging_cod_permits_bound_quote_id_unique:"bound_quote_id",staging_cod_permits_consumed_order_id_unique:"consumed_order_id",
};
const fks: Record<string, [string,string,string]> = {
  staging_cod_permits_store_id_stores_id_fk:["store_id","stores","id"],
  staging_cod_permits_owner_id_users_id_fk:["owner_id","users","id"],
  staging_cod_permits_approved_by_users_id_fk:["approved_by","users","id"],
  staging_cod_permit_buyer_fk:["store_id,buyer_id","channel_buyers","store_id,id"],
  staging_cod_permit_sku_fk:["store_id,sku_id","product_skus","store_id,id"],
  staging_cod_permit_zone_fk:["store_id,zone_id","store_shipping_zones","store_id,id"],
  staging_cod_permit_connection_fk:["store_id,storefront_connection_id","channel_connections","store_id,id"],
  staging_cod_permit_target_fk:["store_id,notification_target_id","notification_targets","store_id,id"],
  staging_cod_permit_quote_fk:["store_id,bound_quote_id","checkout_quotes","store_id,id"],
  staging_cod_permit_order_fk:["store_id,consumed_order_id","orders","store_id,id"],
};
const checks: Record<string,string> = {
  staging_cod_permit_scope: `store_id = '${uuid}'::uuid AND service_id = 'srv-dcj6akuc6qcc73af6skg' AND release_sha COLLATE "C" ~ '^[0-9a-f]{40}$'`,
  staging_cod_permit_window:"isfinite(approved_at) AND isfinite(expires_at) AND expires_at > approved_at AND expires_at <= approved_at + '04:00:00'::interval",
  staging_cod_permit_money:"unit_price_minor > 0 AND shipping_fee_minor >= 0 AND unit_price_minor::bigint + shipping_fee_minor <= 2147483647",
  staging_cod_permit_generation:"target_generation > 0",
  staging_cod_permit_spent_pair:"(consumed_at IS NULL) = (consumed_order_id IS NULL) AND (consumed_at IS NULL OR (bound_quote_id IS NOT NULL AND approved_at <= consumed_at AND consumed_at < expires_at))",
};

// Parse a deliberately tiny grammar over pg_get_expr's output. Strip redundant
// parentheses only via actual parsing: nested OR/AND, comparisons, casts and
// operator order are meaningful. Never evaluate SQL obtained from the catalog.
function expression(input: string): string {
  const lex = /\s+|'(?:[^']|'')*'|"C"|::|<=|>=|[()~+=<>.]|[A-Za-z_][A-Za-z0-9_]*|[0-9]+/gy;
  const ts: string[] = [];
  for (let i=0;i<input.length;) {
    lex.lastIndex=i; const m=lex.exec(input); if (!m) return fail("expression syntax");
    i=lex.lastIndex; const v=m[0]; if (!v.trim()) continue;
    ts.push(/^[A-Za-z_]/.test(v) ? v.toLowerCase() : v);
  }
  let i=0;
  const eat=(v:string) => ts[i]===v && (++i>0);
  const word=():string => { const v=ts[i++]; return v ?? fail("expression term"); };
  const qualified=():string=>{const v=word(); return v==="pg_catalog"&&eat(".")?word():v;};
  function term():string {
    let a: string;
    if (eat("(")) { a=expr(0); if(!eat(")")) fail("expression closing"); }
    else { a=qualified();
      if(a==="isfinite"&&eat("(")){const arg=expr(0);if(!eat(")"))fail("expression function");a="isfinite("+arg+")";}
    }
    while(true) {
      if(eat("::")){ const t=qualified();
        // pg_get_expr makes coercion of text literals explicit.
        if (!(t==="text" && a.startsWith("'") && a.endsWith("'"))) a="cast("+a+","+t+")";
      } else if(eat("collate")) { a="collate("+a+","+qualified()+")"; }
      else break;
    }
    return a;
  }
  function expr(min:number):string {
    let a=term();
    for(;;){const op=ts[i];
      const rank=op==="or"?1:op==="and"?2:op==="is"?4:["=","<",">","<=",">=","~"].includes(op??"")?3:op==="+"?5:-1;
      if(rank<min) break;
      i++;
      if(op==="is"){const not=eat("not");if(!eat("null"))fail("expression predicate");a=(not?"notnull(":"isnull(")+a+")";}
      else a=op+"("+a+","+expr(rank+1)+")";
    }
    return a;
  }
  const out=expr(0);if(i!==ts.length)fail("expression tail");return out;
}
const funcs = [
  {n:"public",f:"staging_cod_permit_transition",args:"",argnames:"",ret:"trigger",def:false,zone:false,tag:"guard"},
  {n:"public",f:"staging_cod_order_terminal_guard",args:"",argnames:"",ret:"trigger",def:true,zone:false,tag:"guard"},
  {n:"nokmel_private",f:"stage_cod_operator",args:"text, jsonb, text",argnames:"mode,spec,approved_digest",ret:"jsonb",def:true,zone:true,tag:"op"},
] as const;
const trigs = ["staging_cod_permit_lifecycle","staging_cod_order_no_fulfillment"];
const writeColumns = ["bound_quote_id","consumed_at","consumed_order_id"];
function body(src:string, ns:string, name:string, tag:string):string {
  const start="CREATE FUNCTION "+ns+"."+name+"(";
  const entries=src.split("--> statement-breakpoint").filter(s=>s.includes(start));
  const stmt=entries.length===1?entries[0]!:fail("migration function source");
  const part=stmt.split("$"+tag+"$");
  if(part.length!==3||!part[0]!.includes(start)||!part[0]!.trimEnd().endsWith(" AS")&&!part[0]!.trimEnd().endsWith("\nAS")||part[2]!.trim()!==";")fail("migration body delimiter");
  return part[1]!;
}

const neonProviderTopology = `(
  rolname IN ('neon_superuser','neon_service') AND rolcanlogin = (rolname='neon_service')
  AND rolcreaterole AND rolcreatedb AND rolreplication AND rolbypassrls
  AND pg_has_role(oid, 'pg_read_all_data', 'USAGE') AND pg_has_role(oid, 'pg_write_all_data', 'USAGE')
  AND NOT pg_has_role($2::name, rolname, 'MEMBER') AND NOT pg_has_role($2::name, rolname, 'SET')
  AND EXISTS (
    SELECT 1 FROM pg_roles admin_role
    JOIN pg_roles grp ON grp.rolname='neon_superuser'
    JOIN pg_roles svc ON svc.rolname='neon_service'
    JOIN pg_auth_members reader ON reader.roleid='pg_read_all_data'::regrole AND reader.member=grp.oid
      AND reader.grantor=admin_role.oid AND reader.inherit_option AND reader.admin_option
    JOIN pg_auth_members writer ON writer.roleid='pg_write_all_data'::regrole AND writer.member=grp.oid
      AND writer.grantor=admin_role.oid AND writer.inherit_option AND writer.admin_option
    JOIN pg_auth_members service ON service.roleid=grp.oid AND service.member=svc.oid
      AND service.grantor=admin_role.oid AND service.inherit_option AND NOT service.admin_option
    WHERE admin_role.rolname='cloud_admin' AND admin_role.rolsuper AND admin_role.rolcanlogin
  )
)`;

export async function catalog0042(q:Query, runtime:string, migrator:string, sqlSource:string):Promise<State> {
  if(!runtime || !migrator || runtime===migrator) fail("roles");
  const v=Number(one(await q("SELECT current_setting('server_version_num')::int AS v"),"version").v);
  if(!(v>=160000))fail("unsupported catalog version");
  const ts=await q(`SELECT n.nspname AS ns,c.oid::text AS oid,c.relkind,c.relpersistence,c.relispartition,
    pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity,c.relforcerowsecurity,
    (NOT c.relhassubclass AND NOT EXISTS (SELECT 1 FROM pg_inherits h WHERE c.oid IN (h.inhrelid,h.inhparent))
     AND NOT EXISTS (SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid)
     AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)) AS plain
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relname='staging_cod_permits'`);
  const functions=await q(`SELECT n.nspname AS ns,p.proname AS name,p.oid::text AS oid,pg_get_userbyid(p.proowner) AS owner,
    oidvectortypes(p.proargtypes) AS args,coalesce(array_to_string(p.proargnames,','),'') AS argnames,
    format_type(p.prorettype,NULL) AS ret,l.lanname,p.prosecdef AS def,p.prosrc,
    array_to_string(p.proconfig,E'\\n') AS cfg,
    (p.prokind='f' AND NOT p.proisstrict AND NOT p.proretset AND NOT p.proleakproof AND p.proparallel='u'
      AND p.provolatile='v' AND p.pronargdefaults=0 AND p.provariadic=0 AND p.proargmodes IS NULL
      AND p.prosupport=0 AND p.protrftypes IS NULL AND p.prosqlbody IS NULL AND p.probin IS NULL) AS standard,
    (SELECT count(*)=1 AND bool_and(a.grantee=p.proowner AND a.grantor=p.proowner AND a.privilege_type='EXECUTE' AND NOT a.is_grantable)
      FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) AS private_acl
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
    WHERE p.proname=ANY(string_to_array($1,','))`,[funcs.map(f=>f.f).join(",")]);
  const triggers=await q(`SELECT t.tgname AS name,ns.nspname AS ns,r.relname AS rel,t.tgfoid::text AS f,t.tgtype::int AS type,
    pg_get_triggerdef(t.oid,false) AS definition,t.tgqual IS NOT NULL AS conditional,
    (t.tgenabled='O' AND NOT t.tgisinternal AND t.tgconstraint=0 AND t.tgparentid=0 AND t.tgnargs=0
     AND octet_length(t.tgargs)=0 AND t.tgattr::text='' AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL) AS standard
    FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace ns ON ns.oid=r.relnamespace
    WHERE t.tgname=ANY(string_to_array($1,',')) OR (ns.nspname='public' AND r.relname='staging_cod_permits' AND NOT t.tgisinternal)
      OR t.tgfoid IN (SELECT oid FROM pg_proc WHERE proname=ANY(string_to_array($2,',')))`,[trigs.join(","),funcs.map(f=>f.f).join(",")]);
  const artifacts=await q(`SELECT
    (SELECT count(*)::int FROM pg_class WHERE relname=ANY(string_to_array($1,','))) AS indexes,
    (SELECT count(*)::int FROM pg_index WHERE indrelid=to_regclass('public.staging_cod_permits')) AS all_indexes,
    (SELECT count(*)::int FROM pg_type WHERE typname IN ('staging_cod_permits','_staging_cod_permits')) AS types,
    (SELECT count(*)::int FROM pg_constraint WHERE conname=ANY(string_to_array($2,','))) AS constraints`,
    [Object.keys(unique).join(","),[...Object.keys(unique),...Object.keys(fks),...Object.keys(checks)].join(",")]);
  const parts=one(artifacts,"artifact catalog");
  if(!ts.length){
    if(functions.length||triggers.length||Number(parts.indexes)!==0||Number(parts.types)!==0||Number(parts.constraints)!==0)
      fail("orphan 0042 objects");
    return "absent";
  }
  const t=one(ts,"table count");
  if(t.ns!=="public"||t.relkind!=="r"||t.relpersistence!=="p"||t.relispartition!==false||t.owner!==migrator||
    t.relrowsecurity!==false||t.relforcerowsecurity!==false||t.plain!==true||
    Number(parts.indexes)!==4||Number(parts.all_indexes)!==4||Number(parts.types)!==2||
    Number(parts.constraints)!==Object.keys(unique).length+Object.keys(fks).length+Object.keys(checks).length)fail("table shape");
  const oid=t.oid;
  const cols=await q(`SELECT a.attnum::int AS pos,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS nn,
    (NOT a.attisdropped AND a.attislocal AND a.attinhcount=0 AND NOT a.atthasdef AND a.attgenerated=''
      AND a.attidentity='' AND NOT a.atthasmissing AND a.attndims=0 AND a.attcollation=ty.typcollation) AS plain
    FROM pg_attribute a LEFT JOIN pg_type ty ON ty.oid=a.atttypid WHERE a.attrelid=$1::oid AND a.attnum>0 ORDER BY a.attnum`,[oid]);
  if(cols.length!==attrs.length||cols.some((r,i)=>r.pos!==i+1||r.name!==attrs[i]![0]||r.type!==attrs[i]![1]||r.nn!==(i<18)||r.plain!==true))
    fail("columns");
  if(functions.length!==funcs.length)fail("function count");
  const functionOids: Record<string,string>={};
  for(const spec of funcs){const f=one(functions.filter(x=>x.ns===spec.n&&x.name===spec.f),"function identity");
    const cfg="search_path=pg_catalog, pg_temp"+(spec.zone?"\nTimeZone=UTC":"");
    if(f.owner!==migrator||f.args!==spec.args||f.argnames!==spec.argnames||f.ret!==spec.ret||
      f.lanname!=="plpgsql"||f.def!==spec.def||f.standard!==true||f.private_acl!==true||
      String(f.cfg).toLowerCase()!==cfg.toLowerCase()||f.prosrc!==body(sqlSource,spec.n,spec.f,spec.tag))fail("function signature, body or ownership");
    functionOids[spec.f]=String(f.oid);
  }
  if(triggers.length!==2)fail("trigger count");
  for(const [i,name] of trigs.entries()){const tg=one(triggers.filter(x=>x.name===name),"trigger name");
    if(tg.ns!=="public"||tg.rel!==(i===0?table:"orders")||tg.f!==functionOids[funcs[i]!.f]||
       tg.type!==(i===0?31:19)||tg.conditional!==(i===1)||tg.standard!==true)fail("trigger wiring");
    if(i===1){const m=/ FOR EACH ROW WHEN \((.+)\) EXECUTE FUNCTION /.exec(String(tg.definition));
      if(!m||expression(m[1]!.replace(/\bold\.store_id\b/g,"old_store_id"))!==expression("old_store_id = '"+uuid+"'::uuid"))
        fail("order trigger scope");}
  }
  const cons=await q(`SELECT k.conname AS name,k.contype AS type,
    (k.convalidated AND NOT k.condeferrable AND NOT k.condeferred AND k.conislocal AND k.coninhcount=0 AND k.conparentid=0
     AND coalesce((to_jsonb(k)->>'conenforced')::boolean,true) AND NOT coalesce((to_jsonb(k)->>'conperiod')::boolean,false)) AS plain,
    array_to_string(ARRAY(SELECT a.attname FROM unnest(k.conkey) WITH ORDINALITY AS x(num,pos)
      JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY x.pos),',') AS cols,
    array_to_string(ARRAY(SELECT a.attname FROM unnest(k.confkey) WITH ORDINALITY AS x(num,pos)
      JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY x.pos),',') AS target_cols,
    ref.relname AS target,ns.nspname AS target_ns,k.confdeltype AS del,k.confupdtype AS upd,k.confmatchtype AS match,
    pg_get_expr(k.conbin,k.conrelid,false) AS expr,k.conindid::text AS idx,
    (k.confdelsetcols IS NULL AND NOT k.connoinherit) AS ordinary_check,
    (k.confdelsetcols IS NULL AND NOT EXISTS (SELECT FROM unnest(k.conpfeqop||k.conppeqop||k.conffeqop) op
      WHERE op<>'pg_catalog.=(uuid,uuid)'::regoperator::oid)) AS native_uuid_fk,
    (SELECT count(*)=4 AND bool_and(g.tgisinternal AND g.tgenabled='O') FROM pg_trigger g WHERE g.tgconstraint=k.oid) AS fk_triggers
    FROM pg_constraint k LEFT JOIN pg_class ref ON ref.oid=k.confrelid LEFT JOIN pg_namespace ns ON ns.oid=ref.relnamespace
    WHERE k.conrelid=$1::oid`,[oid]);
  const expected=[...Object.keys(unique),...Object.keys(fks),...Object.keys(checks)];
  exact(cons.filter(c=>c.type!=="n").map(c=>String(c.name)),expected,"constraint names");
  const namedNotNull=cons.filter(c=>c.type==="n");
  exact(namedNotNull.map(c=>String(c.cols)),v>=180000?attrs.slice(0,18).map(c=>c[0]):[],"not-null constraints");
  for(const k of cons){
    if(k.plain!==true)fail("constraint validation");
    const name=String(k.name);
    if(k.type==="n") continue;
    if(Object.hasOwn(unique,name)){
      if(k.type!==(name.endsWith("_pkey")?"p":"u")||k.cols!==unique[name])fail("unique constraint");
    }else if(Object.hasOwn(fks,name)){const [cols,target,foreignCols]=fks[name]!;
      if(k.type!=="f"||k.cols!==cols||k.target_ns!=="public"||k.target!==target||k.target_cols!==foreignCols||
        k.del!=="r"||k.upd!=="a"||k.match!=="s"||k.fk_triggers!==true||k.native_uuid_fk!==true)fail("foreign key");
    }else if(k.type!=="c"||k.ordinary_check!==true||expression(String(k.expr))!==expression(checks[name]!))fail("check expression");
  }
  const indexes=await q(`SELECT c.relname AS name,i.indexrelid::text AS oid,i.indisprimary AS pk,a.attname AS col,
    (i.indisunique AND i.indimmediate AND i.indisvalid AND i.indisready AND i.indislive AND NOT i.indisexclusion
     AND i.indnkeyatts=1 AND i.indnatts=1 AND i.indexprs IS NULL AND i.indpred IS NULL AND NOT i.indnullsnotdistinct
     AND i.indoption[0]=0 AND i.indcollation[0]=a.attcollation AND o.opcdefault AND o.opcintype=a.atttypid
     AND am.amname='btree' AND ns.nspname='pg_catalog' AND c.relowner=t.relowner AND c.relpersistence='p') AS plain
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
    JOIN pg_opclass o ON o.oid=i.indclass[0] JOIN pg_am am ON am.oid=c.relam JOIN pg_namespace ns ON ns.oid=o.opcnamespace
    WHERE i.indrelid=$1::oid`,[oid]);
  exact(indexes.map(r=>String(r.name)),Object.keys(unique),"index names");
  for(const x of indexes){const n=String(x.name);if(x.col!==unique[n]||x.plain!==true||x.pk!==n.endsWith("_pkey")||
    cons.find(k=>k.name===n)?.idx!==x.oid)fail("index shape");}
  if(one(await q("SELECT NOT EXISTS (SELECT FROM public.staging_cod_permits) AS empty"),"permit readback").empty!==true)fail("permit exists");

  const privileges=["SELECT","INSERT","UPDATE","DELETE","TRUNCATE","REFERENCES","TRIGGER",...(v>=170000?["MAINTAIN"]:[])];
  const relAcl=await q(`SELECT a.grantee::regrole::text AS grantee,pg_get_userbyid(a.grantor) AS grantor,
    a.privilege_type AS priv,a.is_grantable AS delegate FROM pg_class c,
    LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid=$1::oid`,[oid]);
  const ownerAcl=privileges.map(x=>migrator+":"+migrator+":"+x+":false");
  const aclKey=(r:Row)=>[r.grantee,r.grantor,r.priv,r.delegate].join(":");
  const grant=relAcl.some(r=>r.grantee===runtime);
  exact(relAcl.map(aclKey),[...ownerAcl,...(grant?[runtime+":"+migrator+":SELECT:false"]:[])],"table ACL");
  const colAcl=await q(`SELECT a.attname AS col, x.grantee::regrole::text AS grantee,pg_get_userbyid(x.grantor) AS grantor,
    x.privilege_type AS priv,x.is_grantable AS delegate FROM pg_attribute a,LATERAL aclexplode(a.attacl) x
    WHERE a.attrelid=$1::oid AND a.attnum>0`,[oid]);
  exact(colAcl.map(r=>r.col+":"+aclKey(r)),grant?writeColumns.map(c=>[c,runtime,migrator,"UPDATE",false].join(":")):[],"column ACL");
  // Predefined NOLOGIN roles and actual superusers are necessarily privileged.
  // Do not accept those role names as the app runtime. Ordinary login/group
  // roles (including indirect SET/NOINHERIT and grant-option paths) are checked.
  const rr=one(await q(`SELECT rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
    AND left(rolname,3)<>'pg_' AND NOT has_parameter_privilege(oid,'session_replication_role','SET')
    AND NOT EXISTS (SELECT 1 FROM pg_roles g WHERE (g.rolsuper OR g.rolcreaterole OR g.rolbypassrls OR g.rolname IN ('pg_read_all_data','pg_write_all_data','pg_maintain','pg_execute_server_program','pg_write_server_files')) AND pg_has_role(r.oid,g.oid,'SET')) AS safe
    FROM pg_roles r WHERE rolname=$1`,[runtime]),"runtime identity");
  if(rr.safe!==true)fail("runtime inheritance");
  const effective=await q(`SELECT rolname AS role, ${neonProviderTopology} AS provider,
    NOT pg_has_role(oid,$3::name,'SET') AND (rolname=$2::name OR NOT pg_has_role(oid,$2::name,'SET'))
    AND NOT EXISTS (SELECT FROM pg_roles g WHERE g.oid<>r.oid AND pg_has_role(r.oid,g.oid,'SET')
      AND (g.rolsuper OR has_any_column_privilege(g.oid,$1::oid,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(g.oid,$1::oid,$5::text)
        OR EXISTS (SELECT FROM pg_proc f WHERE f.oid::text=ANY(string_to_array($7,',')) AND has_function_privilege(g.oid,f.oid,'EXECUTE'))))
      AS isolated,
    NOT EXISTS (SELECT 1 FROM unnest(string_to_array($5,',')) p(priv)
      WHERE has_table_privilege(r.oid,$1::oid,p.priv) IS DISTINCT FROM (rolname=$2::name AND $4::boolean AND p.priv='SELECT')
       OR has_table_privilege(r.oid,$1::oid,p.priv||' WITH GRANT OPTION')) AS table_ok,
    NOT EXISTS (SELECT 1 FROM pg_attribute a CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) AS p(priv)
      WHERE a.attrelid=$1::oid AND a.attnum>0 AND NOT a.attisdropped AND
       (has_column_privilege(r.oid,$1::oid,a.attnum,p.priv) IS DISTINCT FROM
         (rolname=$2::name AND $4::boolean AND (p.priv='SELECT' OR (p.priv='UPDATE' AND a.attname=ANY(string_to_array($6,',')))))
        OR has_column_privilege(r.oid,$1::oid,a.attnum,p.priv||' WITH GRANT OPTION'))) AS cols_ok,
    NOT EXISTS (SELECT 1 FROM pg_proc f WHERE f.oid::text=ANY(string_to_array($7,',')) AND has_function_privilege(r.oid,f.oid,'EXECUTE')) AS funcs_ok
    FROM pg_roles r WHERE NOT rolsuper AND NOT (left(rolname,3)='pg_' AND NOT rolcanlogin) AND rolname<>$3::name`,
    [oid,runtime,migrator,grant,privileges.join(","),writeColumns.join(","),Object.values(functionOids).join(",")]);
  if(!effective.some(r=>r.role===runtime))fail("runtime rights missing");
  for(const r of effective){if(r.provider===true && r.role!==runtime)continue;
    if(r.isolated!==true||r.table_ok!==true||r.cols_ok!==true||r.funcs_ok!==true)fail("unexpected effective permissions");}
  return grant?"ready":"ungranted";
}

/** Read-only prerequisite, not a repair path. Never downgrade a broad old
 * enrollment writer, re-issue 0041 grants or treat an unrelated role as runtime. */
export async function priorAcl0041(q:Query, runtime:string, migrator:string):Promise<void> {
  if(!runtime||!migrator||runtime===migrator)fail("0041 prerequisite roles");
  const c=one(await q(`SELECT c.oid::text AS oid,pg_get_userbyid(c.relowner) AS owner,
      current_setting('server_version_num')::int AS version,
      (c.relkind='r' AND c.relpersistence='p' AND NOT c.relispartition AND
       NOT c.relrowsecurity AND NOT c.relforcerowsecurity AND NOT c.relhassubclass AND
       NOT EXISTS (SELECT FROM pg_inherits i WHERE c.oid IN (i.inhrelid,i.inhparent))) AS plain
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='managed_bot_enrollments'`),"0041 relation");
  const v=Number(c.version), oid=c.oid;
  if(c.owner!==migrator||!c.plain||!Number.isInteger(v)||v<160000||v>=190000)fail("0041 owner or version");
  const shape=[
    ["store_id","uuid",true],["owner_id","uuid",true],["telegram_user_id","text",false],
    ["status","text",true],["approved_by","uuid",true],["approved_at","timestamp with time zone",true],
    ["revoked_at","timestamp with time zone",false],["reviewed_at","timestamp with time zone",true],
  ] as const;
  const cols=await q(`SELECT a.attname AS col,format_type(a.atttypid,a.atttypmod) AS typ,a.attnotnull AS nn,
      (NOT a.attisdropped AND a.attislocal AND a.attinhcount=0 AND NOT a.atthasdef AND
       a.attgenerated='' AND a.attidentity='' AND a.attndims=0) AS plain
    FROM pg_attribute a WHERE a.attrelid=$1::oid AND a.attnum>0 ORDER BY a.attnum`,[oid]);
  if(!eq(cols.map(r=>[r.col,r.typ,r.nn]),shape)||cols.some(r=>r.plain!==true))fail("0041 columns");
  const update=shape.slice(1).map(r=>r[0]);
  const privs=["SELECT","INSERT","UPDATE","DELETE","TRUNCATE","REFERENCES","TRIGGER",...(v>=170000?["MAINTAIN"]:[])];
  const aclKey=(r:Row)=>[r.grantee,r.grantor,r.priv,r.delegate].join(":");
  const acl=await q(`SELECT pg_get_userbyid(a.grantee) AS grantee,pg_get_userbyid(a.grantor) AS grantor,
      a.privilege_type AS priv,a.is_grantable AS delegate FROM pg_class c,
      LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid=$1::oid`,[oid]);
  exact(acl.map(aclKey),[...privs.map(p=>[migrator,migrator,p,false].join(":")),
    ...["SELECT","INSERT"].map(p=>[runtime,migrator,p,false].join(":"))],"0041 table ACL");
  const ca=await q(`SELECT a.attname AS col,pg_get_userbyid(x.grantee) AS grantee,pg_get_userbyid(x.grantor) AS grantor,
      x.privilege_type AS priv,x.is_grantable AS delegate FROM pg_attribute a,LATERAL aclexplode(a.attacl) x
      WHERE a.attrelid=$1::oid AND a.attnum>0`,[oid]);
  exact(ca.map(r=>r.col+":"+aclKey(r)),update.map(col=>[col,runtime,migrator,"UPDATE",false].join(":")),"0041 column ACL");

  // In addition to the literal ACL above, inspect every ordinary role's
  // effective rights and its possible SET ROLE targets (including NOINHERIT).
  // Superusers and built-in NOLOGIN roles are intrinsically privileged; any
  // ordinary grantee/membership reaching them is still evaluated. The two
  // reviewed Neon service roles are exempt only by their verified topology.
  const eff=await q(`SELECT r.rolname AS role,${neonProviderTopology} AS provider,
      (r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolbypassrls OR r.rolcreaterole OR r.rolreplication)
       AND NOT has_parameter_privilege(r.oid,'session_replication_role','SET')) AS runtime_identity,
      NOT pg_has_role(r.oid,$3::name,'SET') AND (r.rolname=$2::name OR NOT pg_has_role(r.oid,$2::name,'SET'))
      AND NOT EXISTS (SELECT FROM pg_roles g WHERE g.oid<>r.oid AND pg_has_role(r.oid,g.oid,'SET')
        AND (g.rolsuper OR has_table_privilege(g.oid,$1::oid,$4::text)
          OR has_any_column_privilege(g.oid,$1::oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS isolated,
      NOT EXISTS (SELECT FROM unnest(string_to_array($4,',')) p(priv)
        WHERE has_table_privilege(r.oid,$1::oid,p.priv) IS DISTINCT FROM
          (r.rolname=$2::name AND p.priv IN ('SELECT','INSERT'))
          OR has_table_privilege(r.oid,$1::oid,p.priv||' WITH GRANT OPTION')) AS table_ok,
      NOT EXISTS (SELECT FROM pg_attribute a CROSS JOIN
        unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(priv)
        WHERE a.attrelid=$1::oid AND a.attnum>0 AND NOT a.attisdropped AND
         (has_column_privilege(r.oid,$1::oid,a.attnum,p.priv) IS DISTINCT FROM
            (r.rolname=$2::name AND (p.priv IN ('SELECT','INSERT') OR
              (p.priv='UPDATE' AND a.attname=ANY(string_to_array($5,',')))))
          OR has_column_privilege(r.oid,$1::oid,a.attnum,p.priv||' WITH GRANT OPTION'))) AS columns_ok
    FROM pg_roles r WHERE NOT r.rolsuper AND NOT (left(r.rolname,3)='pg_' AND NOT r.rolcanlogin)
      AND r.rolname<>$3::name`,[oid,runtime,migrator,privs.join(","),update.join(",")]);
  if(!eff.some(r=>r.role===runtime&&r.runtime_identity===true))fail("0041 runtime identity");
  for(const r of eff){
    if(r.provider===true&&r.role!==runtime)continue;
    if(r.isolated!==true||r.table_ok!==true||r.columns_ok!==true)fail("0041 effective permissions");
  }
}
