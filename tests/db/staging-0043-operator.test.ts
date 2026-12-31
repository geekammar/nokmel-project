import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { expect, test } from "vitest";
import { operatorBegin, targetPin, type Begin, type Mode, type Query, type Target } from "../../scripts/ops/staging-0042/run.mjs";
import { operate0043, parseSource0043 } from "../../scripts/ops/staging-0042/run-0043.mjs";
import { operatorJob, privateOperatorDatabase } from "./private-operator-database";
import type { DisposableDatabase } from "./support";

const root=fileURLToPath(new URL("../../drizzle/",import.meta.url));
const runIdentity={operatorSha:"b".repeat(40),planRunId:"12345"};
// This tests the *adapter*, not the Lead's independent raw SQL migration bench.
// Foundation's postgres job must exercise the real code using a fresh, private loopback cluster.
test.skipIf(!operatorJob)("0043 protected adapter fences plans, rolls back failed validation and reads the durable result",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"nk-0043-adapter-"));
  let isolated: DisposableDatabase|undefined, db:ReturnType<typeof postgres>|undefined;
  try {
    const journal=JSON.parse(readFileSync(join(root,"meta/_journal.json"),"utf8")) as {entries:{idx:number;tag:string}[]};
    const entries=journal.entries.filter(e=>e.idx<=42);
    expect(entries.length).toBe(43);
    await mkdir(join(temp,"meta"));
    await writeFile(join(temp,"meta/_journal.json"),JSON.stringify({...journal,entries}));
    await Promise.all(entries.map(e=>copyFile(join(root,e.tag+".sql"),join(temp,e.tag+".sql"))));
    // Use a non-superuser DB owner and OID 311296; no test connects to Neon or to a configured app URL.
    isolated=await privateOperatorDatabase(temp);
    const client=postgres(isolated.url,{max:2,prepare:false,ssl:false,onnotice:()=>{}});
    db=client;
    const target:Target={database:targetPin.database,migrator:targetPin.migrator,runtime:targetPin.runtime,host:"127.0.0.1"};
    const source=parseSource0043(name=>readFileSync(join(root,name)));
    const begin=operatorBegin(client,root);
    const run=(mode:Mode,digest?:string,tx=begin,scope=target,receipt=runIdentity)=>
      operate0043(tx,scope,source,mode,receipt,digest);

    await client.unsafe("GRANT SELECT ON public.stores,public.memberships,public.channel_buyers TO nokmel_render_staging");
    await client.unsafe("GRANT SELECT,INSERT ON public.managed_bot_enrollments TO nokmel_render_staging");
    await client.unsafe("GRANT UPDATE(owner_id,telegram_user_id,status,approved_by,approved_at,revoked_at,reviewed_at) ON public.managed_bot_enrollments TO nokmel_render_staging");
    await client.unsafe("GRANT SELECT ON public.staging_cod_permits TO nokmel_render_staging");
    await client.unsafe("GRANT UPDATE(bound_quote_id,consumed_at,consumed_order_id) ON public.staging_cod_permits TO nokmel_render_staging");
    const founder=randomUUID(), merchant=randomUUID();
    await client`insert into public.users(id,email,password_hash,is_platform_admin) values
      (${founder},'founder@example.test','fixture',true),(${merchant},'merchant@example.test','fixture',false)`;
    await client`insert into public.stores(id,name,name_ar,name_en,status,created_by,order_intake_enabled,order_intake_revision,settings_revision)
      values(${targetPin.store},'Synthetic','تجربة','Synthetic','active',${founder},false,0,1)`;
    await client`insert into public.memberships(store_id,user_id,role,status) values(${targetPin.store},${merchant},'owner','active')`;

    // Existing Telegram-only history is allowed but must survive unchanged.
    await client`insert into public.managed_bot_enrollments(store_id,owner_id,telegram_user_id,status,approved_by,approved_at,revoked_at,reviewed_at)
      values(${targetPin.store},${merchant},'100','revoked',${founder},now(),now(),now())`;
    const snapshot=async()=>{
      const [row]=await client`select (select count(*)::int from drizzle.__drizzle_migrations) as n,
        p.oid::text as function_oid, p.proowner::text as owner_oid, p.proacl::text as acl,p.proconfig as settings,
        encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as body_hash,
        to_regrole('nokmel_stage_cod_operator') is null as no_issuer,
        (select count(*)::int from public.staging_cod_permits) as permits,
        (select order_intake_enabled from public.stores where id=${targetPin.store}) as intake
        from pg_proc p where p.oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure`;
      return {...row};
    };
    const initial=await snapshot();
    expect(initial).toMatchObject({n:43,no_issuer:true,permits:0,intake:false,body_hash:"f4bbd248892606552abfafaabee791dbb790cd3feee9b04d002f0cdbb3f7d216"});

    // Observe the actual transaction mode, track migrations and inject a single precommit drift.
    let mutations=0,inject=false;
    const modes:boolean[]=[];
    const watch:Begin=<T,>(write:boolean,step:(q:Query,migrate:()=>Promise<void>)=>Promise<T>)=>begin(write,async(q,migrate)=>{
      modes.push(write);
      const [tx]=await q("SELECT current_setting('transaction_read_only') AS ro");
      expect(tx.ro).toBe(write?"off":"on");
      return step(q,async()=>{
        mutations++;
        await migrate();
        if(inject) await q("UPDATE public.stores SET order_intake_enabled=true WHERE id=$1::uuid",[targetPin.store]);
      });
    }) as Promise<T>;
    const i=await run("inspect",undefined,watch), p=await run("plan",undefined,watch);
    expect(i.phase).toBe("0043-absent");expect(p.tenantDigest).toBe(i.tenantDigest);
    expect(p.planDigest).toMatch(/^[a-f0-9]{64}$/);expect(modes).toEqual([false,false]);
    await expect(run("inspect",undefined,watch,{...target,database:"wrong_stage"})).rejects.toThrow();
    await expect(run("apply","0".repeat(64),watch)).rejects.toThrow();
    await expect(run("apply",p.planDigest!,watch,target,{...runIdentity,planRunId:"54321"})).rejects.toThrow();
    await client`update drizzle.__drizzle_migrations set hash=${"f".repeat(64)} where created_at=1798135200000`;
    await expect(run("plan",undefined,watch)).rejects.toThrow();
    await client`update drizzle.__drizzle_migrations set hash=${source.expected[42].hash} where created_at=1798135200000`;
    await client.unsafe("GRANT INSERT ON public.staging_cod_permits TO nokmel_render_staging");
    await expect(run("inspect",undefined,watch)).rejects.toThrow();
    await client.unsafe("REVOKE INSERT ON public.staging_cod_permits FROM nokmel_render_staging");
    expect(mutations).toBe(0); expect(await snapshot()).toEqual(initial);
    // A same-count row-version change after planning must invalidate a previously approved result.
    await client`update public.managed_bot_enrollments set reviewed_at=reviewed_at+interval '1 second' where store_id=${targetPin.store}`;
    await expect(run("apply",p.planDigest!,watch)).rejects.toThrow();
    expect(mutations).toBe(0);
    const valid=await run("plan",undefined,watch); expect(valid.tenantDigest).not.toBe(i.tenantDigest);
    inject=true;
    await expect(run("apply",valid.planDigest!,watch)).rejects.toThrow();
    expect(mutations).toBe(1);expect(await snapshot()).toEqual(initial);
    inject=false;
    const fresh=await run("plan",undefined,watch);
    modes.length=0;
    const done=await run("apply",fresh.planDigest!,watch);
    expect(done).toMatchObject({phase:"0043-ready",tenantDigest:fresh.tenantDigest,planDigest:fresh.planDigest});
    expect(modes).toEqual([false,true,false]);expect(mutations).toBe(2);
    expect(await snapshot()).toEqual({...initial,n:44,body_hash:"ed28e23ea224ec53277e094825d9925303ff3a989ca3ed36d243a91e2aa95ddf"});
    await expect(run("apply",fresh.planDigest!,watch)).rejects.toThrow();
    expect(mutations).toBe(2);
  } finally {
    try {await db?.end();} finally {try {await isolated?.drop();} finally {await rm(temp,{recursive:true,force:true});}}
  }
},120_000);
