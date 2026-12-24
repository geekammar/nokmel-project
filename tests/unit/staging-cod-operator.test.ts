import { expect, test } from "vitest";
import { pin, validateRequest, validateTransport } from "../../scripts/ops/staging-cod/permit.mjs";

const id="06153980-8b07-4b31-a8b1-a04252ab39fb", owner="5b487bcc-382b-4f68-b952-2b456e875e2c";
const sha="b".repeat(40), ack="c".repeat(64), now=Date.UTC(2026,11,24,18,15);
const start=new Date(now-1000).toISOString(), end=new Date(now+60000).toISOString();
const e:NodeJS.ProcessEnv={NODE_ENV:"production",NOKMEL_DEPLOYMENT_ENV:"staging",RENDER_SERVICE_ID:pin.service,
  RENDER_GIT_COMMIT:sha,APP_ORIGIN:pin.origin,NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID:id,
  TELEGRAM_MANAGED_BOTS_ENABLED:"true",NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT:start,
  NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT:end};
const scope={mode:"direct-test" as const, storeId:pin.store,ownerId:owner,buyerTelegramId:"77",
  ownerTelegramId:"42",origin:pin.origin,edgeSecret:undefined};
const base={id,store_id:pin.store,service_id:pin.service,release_sha:sha,current_sha:sha};
const manifest={...base,owner_id:owner,approved_by:id,sku_id:id,zone_id:id,enrollment_operation_id:id,
  unit_price_minor:12000,shipping_fee_minor:5000,owner_telegram_id:"42",buyer_telegram_id:"77",approved_at:start,expires_at:end};

test("operator uses different read-only plans and digest-confirmed action modes",()=>{
  expect(validateRequest("plan-issue",manifest,undefined,e,scope,now).planning).toBe(true);
  expect(validateRequest("issue",manifest,ack,e,scope,now).planning).toBe(false);
  expect(()=>validateRequest("issue",manifest,undefined,e,scope,now)).toThrow();
  expect(()=>validateRequest("plan-issue",manifest,ack,e,scope,now)).toThrow();
  expect(()=>validateRequest("issue",manifest,ack,e,null,now)).toThrow();
  expect(()=>validateRequest("issue",{...manifest,sharedSecret:"no"},ack,e,scope,now)).toThrow();
  expect(()=>validateRequest("issue",{...manifest,shipping_fee_minor:-1},ack,e,scope,now)).toThrow();
  expect(()=>validateRequest("issue",{...manifest,buyer_telegram_id:"42"},ack,e,scope,now)).toThrow();
  expect(()=>validateRequest("issue",{...manifest,release_sha:"a".repeat(40)},ack,e,scope,now)).toThrow();
  expect(()=>validateRequest("issue",manifest,ack,{...e,CI:"true"},scope,now)).toThrow();
  expect(()=>validateRequest("issue",manifest,ack,{...e,RENDER_SERVICE_ID:"other"},scope,now)).toThrow();
  expect(()=>validateRequest("issue",manifest,ack,{...e,APP_ORIGIN:"https://example.test"},scope,now)).toThrow();
  expect(()=>validateRequest("issue",manifest,ack,e,scope,now+61000)).toThrow();
  expect(()=>validateRequest("issue",manifest,ack,{...e,NODE_TLS_REJECT_UNAUTHORIZED:"0"},scope,now)).toThrow();
});
test("emergency revoke still pins Rooh and live service/SHA but never needs active intake/direct window",()=>{
  const current="a".repeat(40);
  expect(validateRequest("revoke",{...base,current_sha:current},ack,
    {...e,RENDER_GIT_COMMIT:current,TELEGRAM_MANAGED_BOTS_ENABLED:"false"},null,now+1e6).planning).toBe(false);
  expect(()=>validateRequest("revoke",{...base,store_id:id},ack,e,null,now)).toThrow();
  expect(()=>validateRequest("revoke",{...base,service_id:"other"},ack,e,null,now)).toThrow();
  expect(()=>validateRequest("revoke",manifest,ack,e,null,now)).toThrow();
});
test("wrong hosts, poolers, alternate roles and loopback cannot be used by the operator",()=>{
  const root="ep-not-approved.c-1.us-east-1.aws.neon.tech";
  for (const [role,host] of [[pin.role,root],["nokmel_migrator",root],["nokmel_render_staging",root],
      [pin.role,"127.0.0.1"],[pin.role,"ep-not-approved-pooler.c-1.us-east-1.aws.neon.tech"]]) {
    expect(()=>validateTransport("postgresql://"+role+":fixture@"+host+"/nokmel_staging_clean?sslmode=require&channel_binding=require")).toThrow();
  }
});
