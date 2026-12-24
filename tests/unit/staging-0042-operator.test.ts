import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parseSource, validate0042Transport } from "../../scripts/ops/staging-0042/run.mjs";

const folder = fileURLToPath(new URL("../../drizzle/", import.meta.url));
const journalPath = "meta/_journal.json", sqlPath = "0042_staging_cod_permits.sql";
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const journal = JSON.parse(readFileSync(join(folder,journalPath),"utf8")) as {
  entries: {idx:number;tag:string;when:number}[];
};
// Preserve the originally reviewed 0..42 bytes if a later application PR
// appends 0043+. parseSource itself accepts ONLY the byte-pinned journal.
const frozenJournal=Buffer.from(JSON.stringify({...journal,entries:journal.entries.filter(e=>e.idx<=42)},null,2)+"\n");
const read=(name:string)=>name===journalPath?frozenJournal:readFileSync(join(folder,name));
const sql=readFileSync(join(folder,sqlPath));

describe("Stage 0042 immutable source",()=>{
  test("verifies every ledger entry and the independently pinned 0042 bytes",()=>{
    expect(digest(frozenJournal)).toBe("ab8b3da72c279b00d7eef58c56dc491d5c8b42aad1d9bb2b4c38ce9a10f6860e");
    expect(digest(sql)).toBe("dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2");
    const out=parseSource(read);
    expect(out.expected).toHaveLength(43);
    expect(out.expected[41]).toEqual({hash:"afe41c8309c98578cb47d1c629f9c287faff47689e1fe06da3fa20fd438e0d35",created_at:"1797960000000"});
    expect(out.expected[42]).toEqual({hash:digest(sql),created_at:"1798135200000"});
    const ledger=(n:number)=>digest(out.expected.slice(0,n).map(x=>x.created_at+":"+x.hash+"\n").join(""));
    expect(ledger(42)).toBe("55b07d00994fe36d1a87a1642c87e28ad02832cf1c2c3c009ca49b896990a03d");
    expect(ledger(43)).toBe("e469aa164f237fc190f19f14a287cb988e9545a5c6697948c80ac6b6cfdb95d7");
  });
  test("rejects changed historic SQL, current DDL or journal (even a formatting-only change)",()=>{
    const old=journal.entries[0].tag+".sql";
    for (const path of [old,"0041_managed_bot_enrollment.sql",sqlPath,journalPath]){
      const tampered=(name:string)=>name===path?Buffer.concat([read(name),Buffer.from("\n")]):read(name);
      expect(()=>parseSource(tampered)).toThrow();
    }
  });
});

test("Stage 0042 connection validation rejects wrong identities, pooler, URI options, and an unpinned direct host without connecting",()=>{
  // Intentionally synthetic, never call postgres/fetch and never try to discover the real host.
  const host="ep-synthetic-only.c-1.us-east-1.aws.neon.tech";
  const make=(h=host,db="nokmel_staging_clean",role="nokmel_migrator",q="?sslmode=require&channel_binding=require")=>
    "postgresql://"+role+":fixture-password@"+h+"/"+db+q;
  const pool="ep-synthetic-only-pooler.c-1.us-east-1.aws.neon.tech";
  for(const [url,pin] of [[make(),host],[make(pool),pool],[make(host,"nokmel_staging"),host],
    [make(host,"production"),host],[make(host,"nokmel_staging_clean","nokmel_render_staging"),host],
    [make(host,"nokmel_staging_clean","nokmel_migrator","?sslmode=disable"),host],
    [make(host,"nokmel_staging_clean","nokmel_migrator","?sslmode=require&sslmode=disable"),host],
    [make()+"#extra",host],[make(),pool]]){
    expect(()=>validate0042Transport(url,pin)).toThrow();
  }
});
