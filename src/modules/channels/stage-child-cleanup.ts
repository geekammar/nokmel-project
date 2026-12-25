import "server-only";
import { createHash } from "node:crypto";
import { and,eq,gte,lte,isNull,isNotNull } from "drizzle-orm";
import { channelConnections,channelLinkAttempts,managedBotAttempts,managedBotEnrollments,
  notificationBots,notificationBotAttempts,providerBotClaims } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError } from "../identity";
import { findOperation } from "../operations";
import { isManagerIdentity,stageManagers,type ManagedBotPurpose } from "./manager-identities";
import { operatorWindow,managerStage } from "./stage-manager-policy";
import { decryptChannelSecret,verifyChannelSecret } from "./secret-box";
import { webhookConfigFingerprint } from "./provider-bot-claim";
import { assertBotToken,assertTelegramUsername } from "./validation";

const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refuse=():never=>{throw new AppError("conflict",409);};
type W=ReturnType<typeof operatorWindow>;
export type ChildTarget=Readonly<{purpose:ManagedBotPurpose;botId:string;username:string;url:string;rowId:string;
  generation:number;attemptId:string;binding:string;key:string;sha:string;approved:number;end:number;sourceApproved:number;sourceEnd:number;owner:string;founder:string}>;
// A last-mile capability can be minted ONLY after the protected DB proof below. No secret in
// serialized plans, receipts, logs or even the enumerable fields of the target.
const material=new WeakMap<ChildTarget,{token:string;secret:string}>();
export function childCredential(c:ChildTarget) {
  const w=operatorWindow(),v=material.get(c);
  if(!v || w.mode!=="child-cleanup" || w.sha!==c.sha || w.approved!==c.approved || w.end!==c.end ||
    w.source?.approved!==c.sourceApproved || w.source.end!==c.sourceEnd || w.owner!==c.owner || w.founder!==c.founder ||
    isManagerIdentity(c.botId,c.username) || v.token.split(":")[0]!==c.botId) return refuse();
  return v;
}
export function allowChildCleanupCall(c:ChildTarget,token:string,method:string,payload:Record<string,unknown>){
  if(childCredential(c).token!==token) return false;
  return ((method==="getMe" || method==="getWebhookInfo") && Object.keys(payload).length===0) ||
    (method==="deleteWebhook" && Object.keys(payload).length===1 && payload.drop_pending_updates===false);
}

// Resolve ONE child only from the verified registration window and durable provisioner journals.
// 'mutating'/'uncertain' are allowed as local identity witnesses (not proof of provider success).
// No old generic/manual link, ambiguous generation, missing claim, or unrelated provider request.
export async function resolveChildTarget(tx:Transaction,w:W,p:ManagedBotPurpose):Promise<ChildTarget>{
  if(w.mode!=="child-cleanup" || !w.source) return refuse();
  const id=managerStage.store, src=w.source, tg=process.env.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID!;
  const manager=stageManagers[p],registrationKey=hash([w.sha,src.approved,src.end,"register",p,w.founder,w.owner,id]);
  const receipt=await findOperation(tx,w.founder,"stage.tg.manager.attempt",registrationKey);
  if(!receipt || receipt.status!=="verified" || receipt.mode!=="register" || receipt.purpose!==p ||
     receipt.store!==id || receipt.botId!==manager.id || receipt.username!==manager.username || receipt.service!==managerStage.service ||
     receipt.dropPendingUpdates!==false || receipt.pendingBefore!==0 || typeof receipt.digest!=="string" || !/^[0-9a-f]{64}$/.test(receipt.digest) ||
     receipt.url!==managerStage.origin+"/api/channels/managed/telegram/"+p+"/webhook" ||
     receipt.sha!==w.sha || receipt.windowEnd!==new Date(src.end).toISOString() ||
     typeof receipt.at!=="string") return refuse();
  const start=Date.parse(receipt.at), end=Math.min(src.end,w.approved);
  if(!Number.isFinite(start) || start<src.approved || start>end) return refuse();
  const [enrolled]=await tx.select({owner:managedBotEnrollments.ownerId,tg:managedBotEnrollments.telegramUserId,
    status:managedBotEnrollments.status}).from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId,id)).for("share");
  if(!enrolled || enrolled.status!=="active" || enrolled.owner!==w.owner || enrolled.tg!==tg) return refuse();
  const attempts=await tx.select({id:managedBotAttempts.id,bot:managedBotAttempts.childBotId,name:managedBotAttempts.suggestedUsername,
    actor:managedBotAttempts.telegramUserId,update:managedBotAttempts.managerStartUpdateId}).from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId,id),eq(managedBotAttempts.ownerId,w.owner),eq(managedBotAttempts.purpose,p),
      eq(managedBotAttempts.managerBotId,manager.id),isNull(managedBotAttempts.revokedAt),isNotNull(managedBotAttempts.childBotId),
      gte(managedBotAttempts.createdAt,new Date(start)),lte(managedBotAttempts.createdAt,new Date(end)))).for("share").limit(2);
  if(attempts.length!==1) return refuse();
  const a=attempts[0],botId=a.bot,username=assertTelegramUsername(a.name);
  if(!username || !botId || !/^[1-9]\d{0,15}$/.test(botId) || a.actor!==tg || !a.update || isManagerIdentity(botId,username)) return refuse();
  const [c]=await tx.select().from(providerBotClaims).where(and(eq(providerBotClaims.provider,"telegram"),
    eq(providerBotClaims.providerBotId,botId))).for("share");
  if(!c || c.storeId!==id || c.role!==p || !["completed","uncertain","mutating"].includes(c.phase) ||
    (c.phase==="completed" && c.unresolvedExternalEffect) || (c.phase!=="completed" && +c.leaseUntil>Date.now())) return refuse();
  const [row]=p==="storefront"?await tx.select().from(channelConnections).where(and(eq(channelConnections.storeId,id),
    eq(channelConnections.provider,"telegram"),eq(channelConnections.id,c.targetRowId))).for("share"):
    await tx.select().from(notificationBots).where(and(eq(notificationBots.storeId,id),
    eq(notificationBots.provider,"telegram"),eq(notificationBots.id,c.targetRowId))).for("share");
  if(!row || row.providerBotId!==botId || (row.status!=="active" && row.status!=="linking") ||
    ("linkedByUserId" in row?row.linkedByUserId:row.createdByUserId)!==w.owner ||
    (row.botUsername && row.botUsername.toLowerCase()!==username)) return refuse();
  const links=p==="storefront"?await tx.select({id:channelLinkAttempts.id,managed:channelLinkAttempts.managedProvisioningId,
    actor:channelLinkAttempts.expectedTelegramUserId,state:channelLinkAttempts.state,created:channelLinkAttempts.createdAt}).from(channelLinkAttempts)
    .where(and(eq(channelLinkAttempts.storeId,id),eq(channelLinkAttempts.connectionId,row.id),eq(channelLinkAttempts.managedProvisioningId,a.id))).for("share").limit(2):
    await tx.select({id:notificationBotAttempts.id,managed:notificationBotAttempts.managedProvisioningId,
    actor:notificationBotAttempts.expectedTelegramUserId,state:notificationBotAttempts.state,created:notificationBotAttempts.createdAt}).from(notificationBotAttempts)
    .where(and(eq(notificationBotAttempts.storeId,id),eq(notificationBotAttempts.botId,row.id),eq(notificationBotAttempts.managedProvisioningId,a.id))).for("share").limit(2);
  if(links.length!==1 || links[0].actor!==tg || links[0].state==="superseded" ||
     +links[0].created<start || +links[0].created>end) return refuse();

  const generation="generation" in row?row.generation:1;
  const url=managerStage.origin+(p==="merchant"?"/api/channels/notification/telegram/":"/api/channels/telegram/")+row.id+"/webhook";
  if(!c || !Number.isSafeInteger(generation) || generation<1 || c.storeId!==id || c.role!==p ||
    c.targetRowId!==row.id || c.generation!==generation || c.webhookUrl!==url || row.webhookUrl!==url ||
    c.webhookSecretHash!==row.webhookSecretHash || c.allowWidgetQueries!==false || +c.createdAt<start ||
    +c.createdAt>end || +c.updatedAt>end || c.phase==="reserved" ||
    c.configFingerprint!==webhookConfigFingerprint({role:p,storeId:id,targetRowId:row.id,webhookUrl:url,
      webhookSecretHash:row.webhookSecretHash,allowWidgetQueries:false})) return refuse();
  const token=assertBotToken(decryptChannelSecret(row.botTokenCiphertext)), secret=decryptChannelSecret(row.webhookSecretCiphertext);
  if(token.split(":")[0]!==botId || !/^[A-Za-z0-9_-]{43,86}$/.test(secret) || !verifyChannelSecret(secret,row.webhookSecretHash)) return refuse();
  const key=hash(["stage-tg-child-cleanup-v1",registrationKey,id,p,a.id,botId]);
  const binding=hash([key,row.id,generation,links[0].id,c.claimNonce,c.phase,c.configFingerprint,hash(row.botTokenCiphertext),hash(row.webhookSecretCiphertext),tg]);
  const target=Object.freeze({purpose:p,botId,username,url,rowId:row.id,generation,attemptId:a.id,binding,key,sha:w.sha,
    approved:w.approved,end:w.end,sourceApproved:src.approved,sourceEnd:src.end,owner:w.owner,founder:w.founder});
  material.set(target,{token,secret});
  return target;
}
