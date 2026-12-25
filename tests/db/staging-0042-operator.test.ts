import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { operate0042, operatorBegin, parseSource, tenantWitnessSql, type Begin, type Query, type Target } from "../../scripts/ops/staging-0042/run.mjs";
import { createDisposableDatabase, testDatabaseUrl, type DisposableDatabase } from "./support";

const root=fileURLToPath(new URL("../../drizzle/", import.meta.url));
const rooh="58b86706-ffac-446d-9d2f-c79896bf08df";
const planRun={operatorSha:"b".repeat(40),planRunId:"771001"};
const consumeColumns=["bound_quote_id","consumed_at","consumed_order_id"];
type Client=ReturnType<typeof postgres>;

async function prepareSource(tmp:string, last:number) {
  const j=JSON.parse(readFileSync(join(root,"meta/_journal.json"),"utf8")) as {entries:{idx:number;tag:string}[]};
  const entries=j.entries.filter(e=>e.idx<=last), dir=join(tmp,"through"+last);
  expect(entries.map(x=>x.idx)).toEqual(Array.from({length:last+1},(_,i)=>i));
  await mkdir(join(dir,"meta"),{recursive:true});
  await writeFile(join(dir,"meta/_journal.json"),JSON.stringify({...j,entries},null,2)+"\n");
  await Promise.all(entries.map(x=>copyFile(join(root,x.tag+".sql"),join(dir,x.tag+".sql"))));
  return dir;
}

async function establishSyntheticTenant(db:Client){
  const founder=randomUUID(), owner=randomUUID(), category=randomUUID(), product=randomUUID(), sku=randomUUID(),
    photo=randomUUID(), zone=randomUUID(), other=randomUUID();
  await db`insert into public.users(id,email,password_hash,is_platform_admin) values
    (${founder},'founder@example.test','fixture',true),(${owner},'merchant@example.test','fixture',false)`;
  await db`insert into public.stores(id,name,name_ar,name_en,status,created_by,order_intake_enabled,order_intake_revision,settings_revision)
    values (${rooh},'Synthetic Rooh fixture','روح وريحان للعطور','Rooh test','active',${founder},false,0,1),
    (${other},'Unrelated synthetic tenant','متجر ثان','Second','draft',${founder},false,0,0)`;
  await db`insert into public.memberships(store_id,user_id,role,status) values(${rooh},${owner},'owner','active')`;
  await db`insert into public.categories(id,store_id,slug,name_ar,name_en) values(${category},${rooh},'test','عطر','Perfume')`;
  await db`insert into public.products(id,store_id,category_id,slug,name_ar,name_en,status,created_by,published_at)
    values(${product},${rooh},${category},'p','عطر','Fixture','published',${owner},now())`;
  await db`insert into public.product_skus(id,store_id,product_id,code,price_minor) values(${sku},${rooh},${product},'fixture',12500)`;
  await db`insert into public.inventory(store_id,sku_id,on_hand) values(${rooh},${sku},3)`;
  await db`insert into public.store_shipping_zones(id,store_id,name_ar,name_en,fee_minor) values(${zone},${rooh},'منطقة','Zone',4500)`;
  const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBuoAAAAASUVORK5CYII=","base64");
  await db`insert into public.media_assets(id,store_id,owner_user_id,kind,visibility,content_type,byte_size,original_name,product_id)
    values(${photo},${rooh},${owner},'product_image','public','image/png',${bytes.byteLength},'fixture.png',${product})`;
  await db`insert into public.media_blobs(store_id,media_id,bytes) values(${rooh},${photo},${bytes})`;
  return {photo,bytes,other,sku};
}

async function setup(){
  // Fails outside a disposable loopback database before creating files or roles.
  const endpoint=new URL(testDatabaseUrl());
  const tmp=await mkdtemp(join(tmpdir(),"nokmel-0042-op-"));
  let isolated:DisposableDatabase|undefined,client:Client|undefined,runtime="";
  let roleCreated=false;
  const cleanup=async()=>{
    try{
      if(client&&roleCreated){
        // A unique, synthetic empty fixture role owned by THIS test only.
        await client.unsafe('DROP OWNED BY "'+runtime+'"');
        await client.unsafe('DROP ROLE "'+runtime+'"');
      }
    }finally{
      try{await client?.end();}finally{
        try{await isolated?.drop();}finally{await rm(tmp,{recursive:true,force:true});}
      }
    }
  };
  try{
    const past=await prepareSource(tmp,41),full=await prepareSource(tmp,42);
    const source=parseSource(name=>readFileSync(join(full,name)));
    isolated=await createDisposableDatabase("op_0042",past);
    client=postgres(isolated.url,{max:3,ssl:false,prepare:false,onnotice:()=>{}});
    const db=client;
    runtime="nokmel_test_rt42_"+randomUUID().replaceAll("-","").slice(0,12);
    const quoted='"'+runtime+'"';
    await db.unsafe("CREATE ROLE "+quoted+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS");
    roleCreated=true;
    await db.unsafe("GRANT SELECT ON public.memberships,public.channel_buyers,public.stores TO "+quoted);
    await db.unsafe("GRANT SELECT,INSERT ON public.managed_bot_enrollments TO "+quoted);
    await db.unsafe("GRANT UPDATE(owner_id,telegram_user_id,status,approved_by,approved_at,revoked_at,reviewed_at) ON public.managed_bot_enrollments TO "+quoted);
    const sentinel=await establishSyntheticTenant(db);
    const target:Target={database:isolated.name,migrator:decodeURIComponent(endpoint.username),runtime,host:endpoint.hostname,
      issuer:"nokmel_test_absent_"+randomUUID().replaceAll("-","").slice(0,12)};
    const begin=operatorBegin(db,full); // The production transaction wrapper and actual pinned Drizzle migrator, not a SQL imitation.
    const run=(mode:"inspect"|"plan"|"apply",digest?:string,how=begin,who=target,runId=planRun)=>
      operate0042(how,who,source,mode,runId,digest);
    const ledger=async()=>await db<{hash:string;created_at:string}[]>`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`;
    const absent=async()=>{
      expect(await ledger()).toEqual(source.expected.slice(0,42));
      expect(await db`select to_regclass('public.staging_cod_permits') is null as absent,
        to_regprocedure('nokmel_private.stage_cod_operator(text,jsonb,text)') is null as no_operator`)
        .toEqual([{absent:true,no_operator:true}]);
    };
    return {db,target,source,sentinel,run,begin,ledger,absent,quoted,cleanup};
  }catch(e){await cleanup();throw e;}
}
type Fixture=Awaited<ReturnType<typeof setup>>;
function countMigrations(base:Begin,counter:{calls:number},after?:(q:Query)=>Promise<void>):Begin {
  return <T,>(write:boolean,fn:(q:Query,migrate:()=>Promise<void>)=>Promise<T>)=>base(write,async(q,migrate)=>{
    return fn(q,async()=>{counter.calls++;await migrate(); if(after) await after(q);});
  }) as Promise<T>;
}

// Independent fixtures isolate partial states and intentionally reverted synthetic data.
describe("0042 protected migration operator (disposable loopback Postgres only)",()=>{
  let a:Fixture;beforeAll(async()=>{a=await setup();},60000);afterAll(async()=>{await a?.cleanup();});
  test("fixed-scope tenant witness is byte-identical on simple and original extended protocol in one snapshot",async()=>{
    const literal="'"+rooh+"'::uuid";
    expect(tenantWitnessSql).toContain("WHERE s.id="+literal);
    const original=tenantWitnessSql.replace(literal,"$1::uuid");
    expect(original).not.toBe(tenantWitnessSql);
    // Same actual postgres@4.1.1 driver and transaction settings. No SQL
    // interpolation from input, no changes to the witness or tenant data.
    await a.begin(false,async(q)=>{
      const simple=await q(tenantWitnessSql);
      const extended=await q(original,[rooh]);
      expect(simple).toEqual(extended);
      expect(simple).toHaveLength(1);
      expect(simple[0]).toMatchObject({status:"active",intake:false,rev:0,owners:1,untouched:true,
        witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
    });
    let witnessed=0;
    const observe:Begin=<T,>(write:boolean,fn:(q:Query,migrate:()=>Promise<void>)=>Promise<T>)=>
      a.begin(write,(q,migrate)=>fn((text,args=[])=>{
        if(text===tenantWitnessSql){expect(args).toEqual([]);witnessed++;}
        return q(text,args);
      },migrate));
    const inspect=await a.run("inspect",undefined,observe);
    expect(inspect.phase).toBe("0042-absent");
    expect(witnessed).toBe(1);
    await a.absent();
  });

  test("inspect/plan cannot write; one reviewed apply commits exactly 0042 with no change to tenant data or public/operator access",async()=>{
    const seen={calls:0}, real=countMigrations(a.begin,seen);
    const i=await a.run("inspect",undefined,real);
    expect(i.phase).toBe("0042-absent");expect(i.planDigest).toBeNull();
    const p=await a.run("plan",undefined,real);
    expect(p).toMatchObject({phase:"0042-absent",tenantDigest:i.tenantDigest,planDigest:expect.stringMatching(/^[0-9a-f]{64}$/)});
    expect(seen.calls).toBe(0);await a.absent();
    await expect(a.run("apply",undefined,real)).rejects.toThrow();
    await expect(a.run("apply","0".repeat(64),real)).rejects.toThrow();
    for(const bad of [{...planRun,operatorSha:"c".repeat(40)},{...planRun,planRunId:"771002"}]){
      await expect(a.run("apply",p.planDigest!,real,a.target,bad)).rejects.toThrow();
    }
    expect(seen.calls).toBe(0);await a.absent();

    // Stale Plan: same row count, MIME and byte length, but different image bytes.
    const changed=Buffer.from(a.sentinel.bytes);changed[changed.length-1]^=1;
    await a.db`update public.media_blobs set bytes=${changed} where media_id=${a.sentinel.photo}`;
    await expect(a.run("apply",p.planDigest!,real)).rejects.toThrow();
    expect(seen.calls).toBe(0);await a.absent();
    await a.db`update public.media_blobs set bytes=${a.sentinel.bytes} where media_id=${a.sentinel.photo}`;
    const fresh=await a.run("plan",undefined,real);
    expect(fresh.tenantDigest).toBe(i.tenantDigest);
    const beforeOther=await a.db`select to_jsonb(s) as row from public.stores s where id=${a.sentinel.other}`;
    const result=await a.run("apply",fresh.planDigest!,real);
    expect(result.phase).toBe("0042-ready");expect(result.tenantDigest).toBe(i.tenantDigest);expect(seen.calls).toBe(1);
    expect(await a.ledger()).toEqual(a.source.expected);
    expect(await a.db`select count(*)::integer as n from public.staging_cod_permits`).toEqual([{n:0}]);
    expect(await a.db`select order_intake_enabled as intake,order_intake_revision as rev from public.stores where id=${rooh}`).toEqual([{intake:false,rev:0}]);
    expect(await a.db`select to_jsonb(s) as row from public.stores s where id=${a.sentinel.other}`).toEqual(beforeOther);
    expect(await a.db`select column_name from information_schema.column_privileges where grantee=${a.target.runtime}
      and table_schema='public' and table_name='staging_cod_permits' and privilege_type='UPDATE' and is_grantable='NO' order by column_name`)
      .toEqual(consumeColumns.map(column_name=>({column_name})));
    const [rights]=await a.db`select has_table_privilege(${a.target.runtime}::name,'public.staging_cod_permits','SELECT') as sel,
      has_table_privilege(${a.target.runtime}::name,'public.staging_cod_permits','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as broad,
      has_function_privilege(${a.target.runtime}::name,'nokmel_private.stage_cod_operator(text,jsonb,text)','EXECUTE') as exec`;
    expect(rights).toEqual({sel:true,broad:false,exec:false});
    expect((await a.run("inspect",undefined,real)).phase).toBe("0042-ready");
    await expect(a.run("apply",fresh.planDigest!,real)).rejects.toThrow();expect(seen.calls).toBe(1);
    // Detect both a missing guard and a materially broader ACL, not just ledger count.
    await a.db.unsafe("ALTER TABLE public.orders DISABLE TRIGGER staging_cod_order_no_fulfillment");
    await expect(a.run("inspect")).rejects.toThrow();
    await a.db.unsafe("ALTER TABLE public.orders ENABLE TRIGGER staging_cod_order_no_fulfillment");
    await a.db.unsafe("GRANT UPDATE(revoked_at) ON public.staging_cod_permits TO "+a.quoted);
    await expect(a.run("inspect")).rejects.toThrow();
    await a.db.unsafe("REVOKE UPDATE(revoked_at) ON public.staging_cod_permits FROM "+a.quoted);
    expect((await a.run("inspect")).phase).toBe("0042-ready");
  },60000);

  test("ready requires the full PG catalog definition, not object names alone",async()=>{
    // This suite's preceding positive test leaves its independently owned
    // disposable DB at 0042-ready. Every intentional drift below is rolled
    // back in its own transaction; the real catalog SQL inspects that state.
    const sentinel=new Error("rollback local catalog-fixture change");
    const rejected=async (mutate:(q:Query)=>Promise<void>)=>{
      await expect(a.db.begin("read write",async tx=>{
        const q:Query=async(text,args=[])=>await tx.unsafe(text,args as never) as unknown as Record<string,unknown>[];
        await q("SET LOCAL search_path TO pg_catalog, pg_temp");await q("SET LOCAL timezone TO 'UTC'");
        await mutate(q);
        const readOnly:Begin=<T,>(write:boolean,step:(exec:Query,migrate:()=>Promise<void>)=>Promise<T>)=>{
          if(write) throw new Error("inspect requested write");
          return step(q,async()=>{throw new Error("inspect requested migration");});
        };
        await expect(a.run("inspect",undefined,readOnly)).rejects.toThrow();
        throw sentinel;
      })).rejects.toBe(sentinel);
    };
    await rejected(async q=>{
      // Same column names, same predicates, materially different grouping.
      await q("ALTER TABLE public.staging_cod_permits DROP CONSTRAINT staging_cod_permit_spent_pair");
      await q(`ALTER TABLE public.staging_cod_permits ADD CONSTRAINT staging_cod_permit_spent_pair CHECK (
        ((consumed_at IS NULL) = (consumed_order_id IS NULL) AND (consumed_at IS NULL OR bound_quote_id IS NOT NULL))
        AND approved_at <= consumed_at AND consumed_at < expires_at)`);
    });
    await rejected(async q=>{
      // A same-name trigger with a different WHEN expression is not the reviewed guard.
      await q("DROP TRIGGER staging_cod_order_no_fulfillment ON public.orders");
      await q(`CREATE TRIGGER staging_cod_order_no_fulfillment BEFORE UPDATE ON public.orders FOR EACH ROW
        WHEN (OLD.store_id IN ('58b86706-ffac-446d-9d2f-c79896bf08df'::uuid,'00000000-0000-4000-8000-000000000001'::uuid))
        EXECUTE FUNCTION public.staging_cod_order_terminal_guard()`);
    });
    await rejected(async q=>{
      const [def]=await q("SELECT pg_get_functiondef('public.staging_cod_order_terminal_guard()'::regprocedure) as ddl");
      const ddl=String(def.ddl), changed=ddl.replace(/\bBEGIN\b/,"BEGIN /* synthetic body fingerprint */");
      expect(changed).not.toBe(ddl);
      await q(changed); // semantic no-op; exact pinned prosrc must still reject
    });
    await rejected(async q=>{
      await q("DROP FUNCTION nokmel_private.stage_cod_operator(text,jsonb,text)");
    });
    await rejected(async q=>{await q("GRANT EXECUTE ON FUNCTION nokmel_private.stage_cod_operator(text,jsonb,text) TO PUBLIC");});
    await rejected(async q=>{await q("GRANT UPDATE ON public.staging_cod_permits TO "+a.quoted);});
    await rejected(async q=>{await q("REVOKE UPDATE(consumed_at) ON public.staging_cod_permits FROM "+a.quoted);});
    expect((await a.run("inspect")).phase).toBe("0042-ready");
  },60000);
});

test("0042 rejects the wrong target, broad 0041 privileges, unexpected ledger and partial object without migration",async()=>{
  const a=await setup();try {
    const seen={calls:0}, real=countMigrations(a.begin,seen);
    await expect(a.run("inspect",undefined,real,{...a.target,database:a.target.database+"_wrong"})).rejects.toThrow();
    await expect(a.run("inspect",undefined,real,{...a.target,runtime:a.target.migrator})).rejects.toThrow();
    await a.db.unsafe("GRANT DELETE ON public.managed_bot_enrollments TO "+a.quoted);
    await expect(a.run("plan",undefined,real)).rejects.toThrow();
    await a.db.unsafe("REVOKE DELETE ON public.managed_bot_enrollments FROM "+a.quoted);

    // 0041 is a prerequisite only: never recertify it if other roles can write
    // enrollment, even via column ACLs or SET-only membership with no inherited grants.
    const otherRole="nokmel_test_extra42_"+randomUUID().replaceAll("-","").slice(0,12);
    const otherQuoted='"'+otherRole+'"';
    await a.db.unsafe("CREATE ROLE "+otherQuoted+" NOLOGIN NOINHERIT");
    try {
      for (const right of ["UPDATE(owner_id)", "INSERT(store_id)"]) {
        await a.db.unsafe("GRANT "+right+" ON public.managed_bot_enrollments TO "+otherQuoted);
        await expect(a.run("inspect",undefined,real)).rejects.toThrow();
        await expect(a.run("plan",undefined,real)).rejects.toThrow();
        await a.db.unsafe("REVOKE "+right+" ON public.managed_bot_enrollments FROM "+otherQuoted);
        expect((await a.run("inspect",undefined,real)).phase).toBe("0042-absent");
      }
      await a.db.unsafe("GRANT "+a.quoted+" TO "+otherQuoted+" WITH INHERIT FALSE");
      try {
        const [cap]=await a.db`select pg_has_role(${otherRole}::name,${a.target.runtime}::name,'SET') as may_set,
          pg_has_role(${otherRole}::name,${a.target.runtime}::name,'USAGE') as inherits`;
        expect(cap).toEqual({may_set:true,inherits:false});
        await expect(a.run("plan",undefined,real)).rejects.toThrow();
      } finally { await a.db.unsafe("REVOKE "+a.quoted+" FROM "+otherQuoted); }
    } finally {
      await a.db.unsafe("DROP OWNED BY "+otherQuoted);
      await a.db.unsafe("DROP ROLE "+otherQuoted);
    }
    const [server]=await a.db`select current_setting('server_version_num')::integer as version`;
    if (server.version >= 170000) { // MAINTAIN exists from PG17 (PG18 in Foundation).
      await a.db.unsafe("GRANT MAINTAIN ON public.managed_bot_enrollments TO "+a.quoted);
      await expect(a.run("plan",undefined,real)).rejects.toThrow();
      await a.db.unsafe("REVOKE MAINTAIN ON public.managed_bot_enrollments FROM "+a.quoted);
    }
    // A column-only grant option is not visible to a table-level SELECT check.
    await a.db.unsafe("GRANT SELECT(owner_id) ON public.managed_bot_enrollments TO "+a.quoted+" WITH GRANT OPTION");
    await expect(a.run("plan",undefined,real)).rejects.toThrow();
    await a.db.unsafe("REVOKE SELECT(owner_id) ON public.managed_bot_enrollments FROM "+a.quoted);
    expect((await a.run("plan",undefined,real)).phase).toBe("0042-absent");
    await a.absent();expect(seen.calls).toBe(0);
    await a.db`update drizzle.__drizzle_migrations set hash=${'0'.repeat(64)} where created_at=1797960000000`;
    await expect(a.run("plan",undefined,real)).rejects.toThrow();
    await a.db`update drizzle.__drizzle_migrations set hash=${a.source.expected[41].hash} where created_at=1797960000000`;
    // An already provisioned issuer is outside the frozen rollout contract.
    await expect(a.run("plan",undefined,real,{...a.target,issuer:a.target.runtime})).rejects.toThrow();
    // Stray, same-name import residue in another namespace is not a clean 0041 state.
    await a.db.unsafe("CREATE FUNCTION public.stage_cod_operator() RETURNS integer LANGUAGE sql AS 'SELECT 1'");
    await expect(a.run("plan",undefined,real)).rejects.toThrow();
    await a.db.unsafe("DROP FUNCTION public.stage_cod_operator()");
    await a.db.unsafe("CREATE TABLE public.staging_cod_permits(id uuid primary key)");
    await expect(a.run("plan",undefined,real)).rejects.toThrow();
    await a.db.unsafe("DROP TABLE public.staging_cod_permits");
    await a.absent(); expect(seen.calls).toBe(0);
  }finally{await a.cleanup();}
},60000);

test("0042 rolls back genuine migrated DDL, ledger and all later effects when any pre-commit check fails",async()=>{
  const a=await setup();try{
    const p=await a.run("plan"),seen={calls:0};
    const abortAfterDdl=countMigrations(a.begin,seen,async()=>{throw new Error("fixture migration abort");});
    await expect(a.run("apply",p.planDigest!,abortAfterDdl)).rejects.toThrow();
    await a.absent();expect(seen.calls).toBe(1);
    const drift=countMigrations(a.begin,seen,async q=>{
      await q("UPDATE public.inventory SET on_hand=on_hand+1 WHERE sku_id=$1::uuid",[a.sentinel.sku]);
    });
    await expect(a.run("apply",p.planDigest!,drift)).rejects.toThrow();
    await a.absent();expect(seen.calls).toBe(2);
    expect(await a.db`select on_hand from public.inventory where sku_id=${a.sentinel.sku}`).toEqual([{on_hand:3}]);
    expect((await a.run("inspect")).tenantDigest).toBe(p.tenantDigest);
    let grantSeen=false;
    const failAfterGrant:Begin=<T,>(write:boolean,step:(exec:Query,migrate:()=>Promise<void>)=>Promise<T>)=>
      a.begin(write,(q,migrate)=>step(async(s,args)=>{
        const rows=await q(s,args);
        if(write && /^GRANT UPDATE/.test(s) && s.includes("public.staging_cod_permits")){
          grantSeen=true;throw new Error("injected after grant");
        }
        return rows;
      },migrate));
    await expect(a.run("apply",p.planDigest!,failAfterGrant)).rejects.toThrow("injected after grant");
    expect(grantSeen).toBe(true);await a.absent();
  }finally{await a.cleanup();}
},60000);
