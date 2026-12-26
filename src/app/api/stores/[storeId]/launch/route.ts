import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { launchDiscoveryStore } from "@/modules/founder-store-control";

export async function POST(request: NextRequest, context: { params: Promise<{ storeId: string }> }) {
  try {
    const {storeId}=await context.params;
    const {db,principal}=await merchantRequest(request,storeId,"write");
    const body=await readJsonObject(request,512);
    return apiJson(await launchDiscoveryStore(db,principal,storeId,body.operationKey));
  } catch(e) {return apiError(e);}
}
