import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { evaluateRoutePolicy } from "@/http/route-policy";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { AppError, authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { activeOperatorForPage, parseManagerOperation, runStageManagerOperation } from "@/modules/channels";
import { SESSION_COOKIE } from "@/shared/cookies";

type Context=RouteContext<"/api/admin/stores/[storeId]/telegram-operator">;
export async function POST(req:NextRequest,{params}:Context) {
  try {
    const {storeId}=await params;
    const host=evaluateRoutePolicy({pathname:req.nextUrl.pathname,enforceCanonicalHost:true,hostHeader:req.headers.get("host"),
      forwardedHost:req.headers.get("x-forwarded-host"),forwardedProto:req.headers.get("x-forwarded-proto")});
    if(!host.allowed || req.headers.get("x-forwarded-proto")!=="https" || req.nextUrl.search || req.headers.get("origin")!=="https://nokmel-rnd02c-staging.onrender.com" ||
        process.env.NOKMEL_DEPLOYMENT_ENV!=="staging" || process.env.RENDER_SERVICE_ID!=="srv-dcj6akuc6qcc73af6skg" ||
        storeId!=="58b86706-ffac-446d-9d2f-c79896bf08df") throw new AppError("not_found",404);
    assertSameOrigin(req);
    const db=database();
    const actor=requirePlatformAdmin(await authenticateSession(db,req.cookies.get(SESSION_COOKIE)?.value));
    assertSessionCsrf(req,actor);
    requireFreshPlatformAdmin(actor);
    const input=parseManagerOperation(await readJsonObject(req,512));
    if(input.action!=="status" && !activeOperatorForPage(storeId,actor.userId)) throw new AppError("not_found",404);
    return apiJson(await runStageManagerOperation(db,actor,storeId,input));
  } catch(e){return apiError(e);}
}
