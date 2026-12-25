import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proveNeonCatalogDrift } from "../support/neon-catalog-drift.mjs";

// This is part of the normal Foundation postgres job, NOT a protected workflow. Never touch
// TEST_DATABASE_URL or even its service container. Use the already-local CI image; no pulls,
// remote Docker contexts or inherited connection parameters. Outside that job, explicitly skip.
const job=process.env.GITHUB_ACTIONS==="true" && process.env.GITHUB_JOB==="postgres";
describe.skipIf(!job)("private PostgreSQL 18 / Postgres.js 4.1.1",()=>{
  let cleanup:undefined|(()=>void);
  let checkTls:()=>Promise<void>;
  let diagnose:(kind:string)=>string;
  let checkRole:()=>void;
  let checkCatalog:()=>void;
  afterAll(()=>cleanup?.());
  beforeAll(async()=>{
    expect(process.env.TEST_DATABASE_URL).toBe("postgresql://nokmel_ci:nokmel_ci@127.0.0.1:5432/nokmel_ci");
    expect(JSON.parse(readFileSync("node_modules/postgres/package.json","utf8")).version).toBe("4.1.1");
    const dir=mkdtempSync(join(tmpdir(),"nk-client-transport-"));
    const label="nokmel.fixture="+randomUUID();
    const env:NodeJS.ProcessEnv={NODE_ENV:"test",PATH:process.env.PATH!,LC_ALL:"C",HOME:dir};
    let id="";
    const run=(bin:string,args:string[],input?:string,extraEnv:Record<string,string>={})=>{
      const r=spawnSync(bin,args,{encoding:"utf8",input,env:{...env,...extraEnv},timeout:20_000});
      if(r.error || r.status!==0) throw Error("disposable transport fixture: "+bin+" failed");
      return r.stdout.trim();
    };
    const docker=(...args:string[])=>run("docker",["--host","unix:///var/run/docker.sock",...args]);
    const sql=(query:string)=>run("docker",["--host","unix:///var/run/docker.sock","exec","-i",id,
      "psql","-XqAt","-v","ON_ERROR_STOP=1","-U","cloud_admin","-d","postgres"],query);
    cleanup=()=>{
      try {
        if(id) {
          if (docker("inspect","--format","{{index .Config.Labels \"nokmel.fixture\"}}",id)!==label.slice("nokmel.fixture=".length))
            throw Error("fixture ownership mismatch");
          docker("rm","--force","--volumes",id);
        }
      } finally { rmSync(dir,{force:true,recursive:true}); }
    };
    // Use a unique container ID for every action and publish its only port on IPv4 loopback.
    const ca=join(dir,"ca.pem"), key=join(dir,"server.key"), cert=join(dir,"server.pem");
    run("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-sha256","-days","1",
      "-subj","/CN=Disposable transport CA","-addext","basicConstraints=critical,CA:TRUE",
      "-addext","keyUsage=critical,keyCertSign,cRLSign","-keyout",join(dir,"ca.key"),"-out",ca]);
    run("openssl",["req","-new","-newkey","rsa:2048","-nodes","-sha256","-subj","/CN=localhost",
      "-keyout",key,"-out",join(dir,"server.csr")]);
    writeFileSync(join(dir,"leaf.ext"),"basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n",{mode:0o600});
    run("openssl",["x509","-req","-sha256","-days","1","-in",join(dir,"server.csr"),
      "-CA",ca,"-CAkey",join(dir,"ca.key"),"-CAcreateserial","-extfile",join(dir,"leaf.ext"),"-out",cert]);
    const created=docker("create","--pull=never","--label",label,"--publish","127.0.0.1::5432",
      "--env","POSTGRES_USER=cloud_admin","--env","POSTGRES_PASSWORD=disposable-admin","--env","POSTGRES_DB=postgres",
      "postgres:18");
    if(!/^[a-f0-9]{64}$/.test(created)) throw Error("no owned fixture container ID");
    id=created;
    docker("start",id);
    let ready=false;
    for(let i=0;i<100;i++){
      try{ docker("exec",id,"pg_isready","-h","127.0.0.1","-U","cloud_admin","-d","postgres"); ready=true; break; }
      catch { await delay(200); }
    }
    expect(ready).toBe(true);
    expect(sql("show server_version_num;")).toMatch(/^18[0-9]{4}$/);
    const port=/^127\.0\.0\.1:([0-9]+)$/.exec(docker("port",id,"5432/tcp"))?.[1];
    if (!port) throw Error("fixture is not loopback-only");
    const probe=(scenario:string,trust:boolean,mode="verify-full")=>run(process.execPath,
      ["--dns-result-order=ipv4first","tests/support/stage-tls-client.mts",scenario,port,mode],undefined,
      trust ? {NODE_EXTRA_CA_CERTS:ca} : {});
    sql(`create role ci_transport login password 'disposable-transport-fixture';
      create role ci_no_binding login password 'disposable-transport-fixture';
      create schema ci_telemetry;
      create view ci_telemetry.pg_stat_ssl as select pg_backend_pid() as pid,false as ssl;
      grant usage on schema ci_telemetry to ci_transport,ci_no_binding;
      grant select on ci_telemetry.pg_stat_ssl to ci_transport,ci_no_binding;
      alter role ci_transport set search_path=ci_telemetry,pg_catalog;
      alter role ci_no_binding set search_path=ci_telemetry,pg_catalog;`);
    // SSL is physically unavailable. Even sslmode=require must not downgrade to plain SQL.
    expect(sql("show ssl;")).toBe("off");
    const plain=probe("plain",true,"require");
    // All regular sessions below use the stock server's SCRAM auth. A separate fixture login
    // is offered ordinary password auth *inside* TLS only, so it cannot establish SCRAM-PLUS.
    const hba=sql("show hba_file;");
    if(!/^\/var\/lib\/postgresql\/(?:18\/docker|data)\/pg_hba\.conf$/.test(hba)) throw Error("unexpected fixture HBA");
    const hbaSrc=join(dir,"pg_hba.conf");
    writeFileSync(hbaSrc,["local all cloud_admin trust","local nokmel_staging nokmel_stage_cod_operator trust","hostssl postgres ci_transport all scram-sha-256",
      "hostssl postgres ci_no_binding all password","hostssl nokmel_staging_clean nokmel_stage_cod_operator all scram-sha-256",
      "host all all all reject",""].join("\n"),{mode:0o644});
    docker("cp",cert,id+":/tmp/transport.pem");
    docker("cp",key,id+":/tmp/transport.key");
    docker("cp",hbaSrc,id+":"+hba);
    docker("exec",id,"chown","postgres:postgres","/tmp/transport.pem","/tmp/transport.key",hba);
    docker("exec",id,"chmod","0600","/tmp/transport.key");
    sql("alter system set ssl_cert_file='/tmp/transport.pem';\nalter system set ssl_key_file='/tmp/transport.key';\nalter system set ssl='on';\nselect pg_reload_conf();");
    for(let i=0;i<40 && sql("show ssl;")!=="on";i++) await delay(100);
    expect(sql("show ssl;")).toBe("on");
    expect(sql("select count(*) from pg_hba_file_rules where error is not null;")).toBe("0");
    diagnose=kind=>run(process.execPath,["--dns-result-order=ipv4first","tests/support/stage-failure-client.mts",kind,port],undefined,{NODE_EXTRA_CA_CERTS:ca});
    checkCatalog=()=>proveNeonCatalogDrift(sql);
    checkRole=()=>{
      // This container belongs only to this test file. Do NOT change the shared DB service's
      // sibling/public privileges. No existing real/hosted DBs, accounts, permits or secrets.
      const name="nokmel_staging_clean", role="nokmel_stage_cod_operator", migrator="nokmel_migrator";
      const fn="nokmel_private.stage_cod_operator(text,jsonb,text)";
      const canonical=(statement:string)=>run("docker",["--host","unix:///var/run/docker.sock","exec","-i",id,
        "psql","-XqAt","-v","ON_ERROR_STOP=1","-U","cloud_admin","-d",name],statement);
      const asOwner=(statement:string)=>canonical("set role "+migrator+";\n"+statement+"\nreset role;");
      const validity=(minutes:number)=>new Date(Date.now()+minutes*60_000).toISOString();
      const until=validity(12);
      const probeRole=(phase:"issue"|"revoke"|"too-short"|"boundary"|"lo-post")=>run(process.execPath,["--dns-result-order=ipv4first",
        "tests/support/free-cod-role-probe.mts",port,phase],undefined,{NODE_EXTRA_CA_CERTS:ca});
      // CREATE fails on any collision; these canonical names exist only in the owned container.
      // Model a real PG16+ non-superuser-created login: a bootstrap-granted, inbound
      // ADMIN-only edge exists even if the issuer itself has no memberships or role powers.
      sql("create role "+migrator+" nologin createrole;\ncreate database "+name+" owner "+migrator+" oid 311296;");
      sql("set role "+migrator+"; create role "+role+" login noinherit connection limit 3 "+
        "password 'disposable-role-fixture' valid until '"+until+"'; reset role;");
      expect(sql("select (roleid='nokmel_stage_cod_operator'::regrole and member='nokmel_migrator'::regrole "+
        "and grantor=10 and admin_option and not inherit_option and not set_option)::text "+
        "from pg_auth_members where roleid='nokmel_stage_cod_operator'::regrole or member='nokmel_stage_cod_operator'::regrole;")).toBe("true");
      const journal=JSON.parse(readFileSync("drizzle/meta/_journal.json","utf8")) as {entries:{idx:number;tag:string}[]};
      const selected=journal.entries.filter(x=>x.idx<=43);
      expect(selected.map(x=>x.idx)).toEqual(Array.from({length:44},(_v,i)=>i));
      const source=selected.map(x=>{
        if(!/^\d{4}_[a-z0-9_]+$/.test(x.tag))throw Error("unexpected fixture migration");
        return readFileSync(join("drizzle",x.tag+".sql"),"utf8");
      }).join("\n");
      // Install real reviewed DDL up to 0043; never replace the code/owner/hash with a stub.
      canonical("begin;\nset local role "+migrator+";\nset local client_min_messages=error;\n"+source+"\ncommit;");
      asOwner("revoke all on schema public from public;\nrevoke all on database "+name+" from public;\n"+
        "grant connect on database "+name+" to "+role+";\ngrant usage on schema nokmel_private to "+role+";\n"+
        "grant execute on function "+fn+" to "+role+";");
      // The private PG18 database is created with the reviewed Stage OID and stock
      // core LO defaults, owned by its bootstrap cloud_admin. No hosted DB is touched.
      const loCreators="pg_catalog.lo_create(oid), pg_catalog.lo_creat(integer), "+
        "pg_catalog.lo_from_bytea(oid,bytea), pg_catalog.lo_import(text), pg_catalog.lo_import(text,oid)";
      const boundary=()=>probeRole("boundary"),denied="BLOCKED:42501",provider="NEON_PROOF_REQUIRED:22023";
      // This is the shared-catalog boundary only. This local server is NOT Neon and
      // intentionally cannot supply a reviewed vendor-specific per-system-DB digest.
      expect(boundary()).toBe(provider);
      const rejectDrift=(apply:string,undo:string)=>{
        sql(apply);
        try {expect(boundary()).toBe(denied);} finally {sql(undo);}
      };
      // A sibling with ordinary defaults is an application, even if taken offline,
      // even if its creator is cloud_admin, and even if only one grant remains.
      sql("create database nokmel_staging;");
      expect(boundary()).toBe(denied);
      const asLegacyLogin=()=>spawnSync("docker",["--host","unix:///var/run/docker.sock","exec",id,
        "psql","-XqwAt","-U",role,"-d","nokmel_staging","-c","select 1"],{encoding:"utf8",env,timeout:5000});
      const exposed=asLegacyLogin();expect(exposed.status).toBe(0);expect(exposed.stdout.trim()).toBe("1");
      sql("revoke all on database nokmel_staging from public;");
      const closed=asLegacyLogin();expect(closed.status).toBe(2);
      expect(closed.stderr).toContain('permission denied for database "nokmel_staging"');
      expect(boundary()).toBe(provider);
      for(const priv of ["connect","temp","create"]) {
        rejectDrift("grant "+priv+" on database nokmel_staging to "+role+";",
          "revoke "+priv+" on database nokmel_staging from "+role+";");
      }
      sql("create database fixture_unknown with allow_connections=false;");
      expect(boundary()).toBe(denied);
      sql("revoke all on database fixture_unknown from public;");
      expect(boundary()).toBe(provider);
      rejectDrift("alter database template0 allow_connections true;", "alter database template0 allow_connections false;");
      // No other grant to or from the issuer, including transitive custody. Option
      // changes to the single bootstrap-granted edge must not be confused with it.
      sql("create role fixture_observer nologin;");
      rejectDrift("grant "+role+" to fixture_observer with admin true, inherit false, set false;",
        "revoke "+role+" from fixture_observer;");
      rejectDrift("grant fixture_observer to "+role+" with inherit false, set false;",
        "revoke fixture_observer from "+role+";");
      for(const opt of ["set","inherit"]){
        rejectDrift("grant "+role+" to "+migrator+" with "+opt+" true;",
          "grant "+role+" to "+migrator+" with "+opt+" false;");
      }
      // Inert fixture-only membership, no LOGIN/SET/INHERIT/ADMIN: even an extra
      // bootstrap-role edge must not be normalized into the approved vendor shape.
      rejectDrift("grant cloud_admin to fixture_observer with admin false, inherit false, set false;",
        "revoke cloud_admin from fixture_observer;");
      // PUBLIC ACLs don't create a shared dependency on each individual grantee.
      // An empty target large object is sufficient to prove this case; no bytea
      // content is written/read and the dedicated login never touches the object.
      expect(probeRole("lo-post")).toBe("LO_ZERO");
      const oid=canonical("select pg_catalog.lo_create(0);");
      if(!/^[1-9][0-9]{0,9}$/.test(oid))throw Error("invalid fixture large object ID");
      try {
        expect(probeRole("lo-post")).toBe("LO_BLOCKED");
        canonical("grant select on large object "+oid+" to public;");
        expect(canonical("select count(*) from pg_catalog.pg_largeobject_metadata m, "+
          "lateral pg_catalog.aclexplode(m.lomacl) a where m.oid="+oid+
          " and a.grantee=0 and a.privilege_type='SELECT';")).toBe("1");
        expect(boundary()).toBe(denied);
      } finally {canonical("select pg_catalog.lo_unlink("+oid+"::oid);");}
      expect(probeRole("lo-post")).toBe("LO_ZERO");
      // Effective column grants via PUBLIC have no shared dependency on this
      // issuer. Both layers must reject them before any application data is read.
      asOwner("grant select (id) on table public.stores to public;");
      try {expect(boundary()).toBe(denied);}
      finally {asOwner("revoke select (id) on table public.stores from public;");}
      // Only the three stock OID/signature/default PUBLIC ACLs are accepted, only
      // in the Neon-shaped branch. Even a grant to an unrelated role changes this
      // reviewed surface. Roll back each ACL mutation instead of normalizing ACLs.
      for(const sig of ["lo_import(text)","lo_import(text,oid)","lo_export(oid,text)"]) {
        canonical("grant execute on function pg_catalog."+sig+" to public;");
        try {expect(boundary()).toBe(denied);}
        finally {canonical("revoke execute on function pg_catalog."+sig+" from public;");}
      }
      canonical("create function pg_catalog.lo_create(bigint) returns oid language sql as 'select 0::oid';");
      try {expect(boundary()).toBe(denied);}
      finally {canonical("drop function pg_catalog.lo_create(bigint);");}
      expect(boundary()).toBe(provider);
      asOwner("revoke usage on schema nokmel_private from "+role+";");
      try {
        expect(boundary()).toBe(denied);
        asOwner("grant usage on schema nokmel_private to public;");
        expect(boundary()).toBe(denied); // PUBLIC-only is not an owner-issued grant.
      } finally {
        asOwner("revoke usage on schema nokmel_private from public; grant usage on schema nokmel_private to "+role+";");
      }
      rejectDrift("grant "+migrator+" to fixture_observer with set true, inherit false;",
        "revoke "+migrator+" from fixture_observer;");
      expect(boundary()).toBe(provider);
      canonical("grant execute on function pg_catalog.lo_create(oid) to fixture_observer;");
      try {expect(boundary()).toBe(denied);}
      finally {canonical("revoke execute on function pg_catalog.lo_create(oid) from fixture_observer;");}
      // Now reproduce the original strictly isolated (no exceptions) setup. Keep
      // the two existing synthetic transport logins available for unrelated checks.
      sql("revoke "+role+" from "+migrator+"; revoke all on database postgres,template0,template1 from public; "+
        "grant connect on database postgres to ci_transport,ci_no_binding;");
      expect(boundary()).toBe(denied); // zero-edge topology does not authorize LO creators
      canonical("revoke execute on function "+loCreators+" from public;");
      expect(boundary()).toBe("STRICT:22023");
      expect(probeRole("issue")).toBe("ROLE_ALLOWED");expect(probeRole("revoke")).toBe("ROLE_ALLOWED");
      expect(probeRole("too-short")).toBe("ROLE_DENIED");
      // A usable sibling, maintenance, delegation, or excessive validity is not a narrow capability.
      sql("grant connect on database postgres to "+role+";");expect(probeRole("issue")).toBe("ROLE_DENIED");
      sql("revoke connect on database postgres from "+role+";");
      asOwner("grant maintain on public.stores to "+role+";");expect(probeRole("issue")).toBe("ROLE_DENIED");
      asOwner("revoke maintain on public.stores from "+role+";");
      asOwner("grant usage on schema nokmel_private to "+role+" with grant option;");expect(probeRole("issue")).toBe("ROLE_DENIED");
      asOwner("revoke grant option for usage on schema nokmel_private from "+role+";");
      sql("alter role "+role+" valid until '"+validity(16)+"';");expect(probeRole("revoke")).toBe("ROLE_DENIED");
      sql("alter role "+role+" valid until '"+until+"';");expect(probeRole("issue")).toBe("ROLE_ALLOWED");
      expect(canonical("select count(*) from public.staging_cod_permits;")).toBe("0");
      // Same SQL/owners/function/role and same DB name, but a recreated database
      // with a different OID. Reject before the 0042 manifest validator (both layers).
      sql("alter database "+name+" rename to ci_old_target;");
      sql("create database "+name+" template ci_old_target owner "+migrator+" oid 311297;");
      sql("drop database ci_old_target; revoke all on database "+name+" from public;");
      asOwner("grant connect on database "+name+" to "+role+";");
      expect(boundary()).toBe(denied);
      expect(probeRole("lo-post")).toBe("LO_BLOCKED");
      // Rehearse the *custodian* boundary on the owned disposable server, not in
      // the application/CLI: NOLOGIN plus removing the verifier is not session
      // cancellation. Only signal the exact test role after checking its identity.
      docker("exec","-d","-e","PGPASSWORD=disposable-role-fixture","-e","PGAPPNAME=ci_issuer_retirement",
        id,"psql","-XqwAt","postgresql://"+role+"@127.0.0.1/"+name+"?sslmode=require",
        "-c","select pg_sleep(40)");
      const live="select count(*) from pg_stat_activity where usesysid='"+role+"'::regrole::oid";
      const owned=live+" and datname='"+name+"' and application_name='ci_issuer_retirement'";
      let active=false;
      for(let i=0;i<30;i++){if(sql(owned)==="1"){active=true;break;}sql("select pg_sleep(0.05);");}
      expect(active).toBe(true);expect(sql(live)).toBe("1");
      sql("alter role "+role+" nologin password null;");
      expect(sql("select (not rolcanlogin and rolpassword is null)::text from pg_authid where rolname='"+role+"';")).toBe("true");
      expect(sql(owned)).toBe("1"); // The previous authenticated backend still exists.
      const fresh=spawnSync("docker",["--host","unix:///var/run/docker.sock","exec","-e",
        "PGPASSWORD=disposable-role-fixture",id,"psql","-XqwAt",
        "postgresql://"+role+"@127.0.0.1/"+name+"?sslmode=require","-c","select 1"],
        {encoding:"utf8",env,timeout:5000});
      expect(fresh.status).toBe(2);
      expect(sql("select pg_terminate_backend(pid,3000)::text from pg_stat_activity "+
        "where usesysid='"+role+"'::regrole::oid;")).toBe("true");
      expect(sql(live)).toBe("0");
      expect(canonical("select count(*) from pg_largeobject_metadata;")).toBe("0");
    };
    checkTls=async()=>{
      expect(plain).toBe("DENIED:TLS_PEER");
      expect(probe("success",true,"require")).toBe("WORK_OK");
      expect(probe("untrusted",false)).toBe("DENIED:TLS_PEER");
      expect(probe("no-binding",true)).toBe("DENIED:CHANNEL_BINDING");
      // Same CA, key, URI, role, host and HBA; only the server certificate SAN changes.
      const wrong=join(dir,"wrong.pem"), wrongExt=join(dir,"wrong.ext");
      writeFileSync(wrongExt,readFileSync(join(dir,"leaf.ext"),"utf8").replace("DNS:localhost","DNS:unused.invalid"));
      run("openssl",["x509","-req","-sha256","-days","1","-in",join(dir,"server.csr"),"-CA",ca,
        "-CAkey",join(dir,"ca.key"),"-CAcreateserial","-extfile",wrongExt,"-out",wrong]);
      docker("cp",wrong,id+":/tmp/wrong.pem");
      docker("exec",id,"chown","postgres:postgres","/tmp/wrong.pem");
      const setCert=async(active:"wrong.pem"|"transport.pem")=>{
        sql("alter system set ssl_cert_file='/tmp/"+active+"';\nselect pg_reload_conf();");
        for(let i=0;i<40 && sql("show ssl_cert_file;")!=="/tmp/"+active;i++) await delay(100);
        expect(sql("show ssl_cert_file;")).toBe("/tmp/"+active);
      };
      try {
        await setCert("wrong.pem");
        expect(probe("wrong-name",true)).toBe("DENIED:TLS_PEER");
      } finally { await setCert("transport.pem"); }
      expect(probe("success",true,"verify-full")).toBe("WORK_OK");
    };
  },180_000);
  it("proves verified TLS and required channel binding",()=>checkTls());
  it("detects fixed-signature routine body drift via real read-only catalog fingerprints",()=>checkCatalog(),30_000);
  it("checks the 0043 SQL and CLI boundaries against real PG18 grants, memberships and sibling logins",()=>checkRole(),120_000);
  // Separate named cases, each mandatory in Foundation's postgres job. Each transaction
  // uses its own private connection to this throwaway container and has no store data.
  it.each([
    ["57P01","ADMIN_TERMINATED","DRIVER_FIRST",1,0],
    ["25P03","IDLE_TRANSACTION_TIMEOUT","DRIVER_FIRST",2,0],
    ["57014","CANCELLED","WORKER_REJECTED",2,3],
  ] as const)("preserves real SQLSTATE %s during a verified transaction", (kind,reason,phase,last,active)=>{
    // The child only emits scalar allowlisted fields, never raw driver errors or SQL text.
    const actual=JSON.parse(diagnose(kind));
    expect(actual.observed).toEqual([kind]);
    expect(actual.entered).toBe(true);
    expect(actual.outcome).toBe("REJECTED");
    expect(actual.report).toMatchObject({stage:"PRIOR_ACL",query:active,lastDoneStage:"PRIOR_ACL",lastDoneQuery:last,exit:phase});
    if (phase==="DRIVER_FIRST") expect(actual.report).toMatchObject({worker:"NONE",driver:reason});
    else expect(actual.report).toMatchObject({worker:reason,driver:"OPERATOR"});
  });
});
