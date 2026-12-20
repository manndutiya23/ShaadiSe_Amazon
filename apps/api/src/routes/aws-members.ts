import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import type { AwsMemberDependencies } from "../aws/aws-member-adapters.js";

type Json=Record<string,unknown>;
type Principal={sub:string};
type EventMeta={id:string;ownerCognitoSub:string;venueId:string;name?:string;status?:string};
type Membership=Json&{id:string;eventId:string;cognitoSub:string;email:string;role:"coordinator";status:"active"|"revoked";invitedByCognitoSub:string;createdAt:string;updatedAt:string;PK:string;SK:string;GSI1PK:string;GSI1SK:string;entityType:"MEMBERSHIP"};
function isRecord(v:unknown):v is Json{return typeof v==="object"&&v!==null&&!Array.isArray(v);}
function isUuid(v:unknown):v is string{return typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);}
function principal(c:Context<AppEnv>):Principal|null{const event=c.env?.event as import("../app.js").ApiGatewayEvent|undefined;const sub=event?.requestContext?.authorizer?.jwt?.claims?.sub;return typeof sub==="string"&&sub.length>0?{sub}:null;}
function fail(c:Context<AppEnv>,status:400|401|403|404|409|413|503,code:string,message:string){const requestId=c.get("requestId");return c.json({error:{code,message,details:[]},requestId},status,{"X-Request-Id":requestId});}
function isResponse(v:{principal:Principal;event:EventMeta}|Response):v is Response{return v instanceof Response;}
function publicMember(m:Membership){return{id:m.id,email:m.email,role:m.role,status:m.status,invitedAt:m.createdAt,updatedAt:m.updatedAt};}
async function requireOwner(c:Context<AppEnv>,eventId:string,deps:AwsMemberDependencies):Promise<{principal:Principal;event:EventMeta}|Response>{
 const user=principal(c);if(!user)return fail(c,401,"UNAUTHENTICATED","Sign in before managing coordinators.");
 const event=await deps.getItem<Json>("EVENT#"+eventId,"META");
 if(!event||event.id!==eventId||typeof event.ownerCognitoSub!=="string"||typeof event.venueId!=="string")return fail(c,404,"NOT_FOUND","The requested event was not found.");
 if(event.ownerCognitoSub!==user.sub)return fail(c,403,"FORBIDDEN","Only the event owner can manage coordinators.");
 if(event.status==="archived")return fail(c,409,"EVENT_ARCHIVED","Archived events cannot change coordinator access.");
 return{principal:user,event:{id:eventId,ownerCognitoSub:event.ownerCognitoSub,venueId:event.venueId,...(typeof event.name==="string"?{name:event.name}:{}),...(typeof event.status==="string"?{status:event.status}:{})}};
}
function emailValue(v:unknown):string|null{if(typeof v!=="string")return null;const e=v.trim().toLowerCase();return e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)?e:null;}

export function registerAwsMemberRoutes(api:Hono<AppEnv>,deps:AwsMemberDependencies):void{
 const now=()=>new Date().toISOString();
 api.get("/me/events",async(c)=>{
  const user=principal(c);if(!user)return fail(c,401,"UNAUTHENTICATED","Sign in before listing your events.");
  const keys=await deps.queryUserMembershipKeys(user.sub);
  const events:Array<{eventId:string;name?:string;venueId:string;role:"owner"|"coordinator"}>=[];
  let hasMembershipHistory=false;
  for(const key of keys){
   if(!key.PK.startsWith("EVENT#")||key.SK!=="META"&& !key.SK.startsWith("MEMBER#"))continue;
   const record=await deps.getItem<Json>(key.PK,key.SK);
   if(!record)continue;
   // Owner references point directly to EVENT#... / META. Trust the event's owner claim,
   // not the user-index row, before returning it to the caller.
   if(typeof record.ownerCognitoSub==="string"){
    if(record.ownerCognitoSub!==user.sub||typeof record.id!=="string"||typeof record.venueId!=="string")continue;
    events.push({eventId:record.id,...(typeof record.name==="string"?{name:record.name}:{}),venueId:record.venueId,role:"owner"});
    continue;
   }
   // Coordinator references point to the event-scoped MEMBER row. Keep the history
   // marker true even after revocation so a revoked coordinator is not treated as a new owner.
   if(record.cognitoSub!==user.sub||record.role!=="coordinator")continue;
   hasMembershipHistory=true;
   if(record.status!=="active")continue;
   const event=await deps.getItem<Json>(key.PK,"META");
   if(!event||typeof event.id!=="string"||typeof event.venueId!=="string")continue;
   events.push({eventId:event.id,...(typeof event.name==="string"?{name:event.name}:{}),venueId:event.venueId,role:"coordinator"});
  }
  events.sort((a,b)=>(a.name??a.eventId).localeCompare(b.name??b.eventId)||a.role.localeCompare(b.role));
  return c.json({events,hasMembershipHistory});
 });
 api.get("/events/:eventId/members",async(c)=>{
  const eventId=c.req.param("eventId");if(!isUuid(eventId))return fail(c,400,"VALIDATION_ERROR","The event ID must be a UUID.");
  const auth=await requireOwner(c,eventId,deps);if(isResponse(auth))return auth;
  const records=await deps.queryEventMembers(eventId);
  const members=records.filter((v):v is Membership=>isRecord(v)&&v.entityType==="MEMBERSHIP"&&v.role==="coordinator"&&typeof v.cognitoSub==="string"&&typeof v.email==="string"&&(v.status==="active"||v.status==="revoked")&&typeof v.id==="string"&&typeof v.createdAt==="string"&&typeof v.updatedAt==="string").map(publicMember).sort((a,b)=>a.email.localeCompare(b.email));
  return c.json({members});
 });
 const inviteCoordinator = async (c: Context<AppEnv>) => {
  const eventId=c.req.param("eventId");if(!isUuid(eventId))return fail(c,400,"VALIDATION_ERROR","The event ID must be a UUID.");
  const auth=await requireOwner(c,eventId,deps);if(isResponse(auth))return auth;
  const body:unknown=await c.req.json().catch(()=>null);
  if(!isRecord(body)||Object.keys(body).some(k=>k!=="email"))return fail(c,400,"VALIDATION_ERROR","Provide only the coordinator email address.");
  const email=emailValue(body.email);if(!email)return fail(c,400,"VALIDATION_ERROR","Enter a valid coordinator email address.");
  const records=await deps.queryEventMembers(eventId);
  const existing=records.find(v=>isRecord(v)&&v.role==="coordinator"&&typeof v.email==="string"&&v.email.toLowerCase()===email);
  const timestamp=now();
  if(existing&&typeof existing.cognitoSub==="string"&&existing.status==="active"&&typeof existing.id==="string"&&typeof existing.createdAt==="string"&&typeof existing.updatedAt==="string")
   return c.json({member:publicMember(existing as Membership),invitationSent:false,alreadyActive:true});
  if(existing&&typeof existing.cognitoSub==="string"&&existing.status==="revoked"&&typeof existing.id==="string"&&typeof existing.createdAt==="string"&&typeof existing.updatedAt==="string"){
   const restored={...existing,status:"active",updatedAt:timestamp} as Membership;
   const saved=await deps.putMembership(restored,existing.updatedAt);
   if(!saved)return fail(c,409,"MEMBERSHIP_CHANGED","Coordinator access changed concurrently. Refresh the team list and retry.");
   return c.json({member:publicMember(restored),invitationSent:false,reactivated:true});
  }
  let identity;
  try{identity=await deps.createOrGetCognitoUser(email);}catch(error){
   const reason=error instanceof Error?error.message:"";
   if(reason==="COGNITO_USER_DISABLED")return fail(c,409,"COGNITO_USER_DISABLED","That Cognito account is disabled. Ask the account holder to contact the event owner.");
   return fail(c,503,"COGNITO_INVITATION_FAILED","Cognito could not create or find the coordinator account. No event membership was added.");
  }
  if(identity.sub===auth.principal.sub)return fail(c,409,"OWNER_CANNOT_BE_COORDINATOR","The event owner already has owner access and cannot be added as a coordinator.");
  const member:Membership={PK:"EVENT#"+eventId,SK:"MEMBER#"+identity.sub,GSI1PK:"USER#"+identity.sub,GSI1SK:"EVENT#"+eventId,entityType:"MEMBERSHIP",id:randomUUID(),eventId,cognitoSub:identity.sub,email,role:"coordinator",status:"active",invitedByCognitoSub:auth.principal.sub,createdAt:timestamp,updatedAt:timestamp};
  const saved=await deps.putMembership(member);
  if(!saved){const winner=await deps.getItem<Membership>("EVENT#"+eventId,"MEMBER#"+identity.sub);if(winner?.role==="coordinator"&&winner.status==="active")return c.json({member:publicMember(winner),invitationSent:false,alreadyActive:true});return fail(c,409,"MEMBERSHIP_EXISTS","This account already has a membership record. Refresh the team list.");}
  return c.json({member:publicMember(member),invitationSent:identity.created,existingCognitoAccount:!identity.created},201);
 };
 api.post("/events/:eventId/coordinator-invitations", inviteCoordinator);
 api.post("/events/:eventId/members", inviteCoordinator);
 api.delete("/events/:eventId/members/:membershipId",async(c)=>{
  const eventId=c.req.param("eventId"),membershipId=c.req.param("membershipId");
  if(!isUuid(eventId)||!membershipId||membershipId.length>128)return fail(c,400,"VALIDATION_ERROR","Provide a valid event ID and membership ID.");
  const auth=await requireOwner(c,eventId,deps);if(isResponse(auth))return auth;
  const records=await deps.queryEventMembers(eventId);
  const member=records.find((value):value is Membership=>isRecord(value)&&value.id===membershipId&&value.role==="coordinator"&&typeof value.cognitoSub==="string");
  if(!member)return fail(c,404,"MEMBER_NOT_FOUND","The coordinator membership was not found.");
  if(member.cognitoSub===auth.principal.sub)return fail(c,409,"OWNER_MEMBERSHIP_PROTECTED","The event owner cannot revoke their own access.");
  if(member.status==="revoked")return c.json({member:publicMember(member),idempotent:true});
  if(member.status!=="active")return fail(c,409,"MEMBERSHIP_STATE_INVALID","The coordinator membership has an unsupported status.");
  const revoked:Membership={...member,status:"revoked",updatedAt:now()};
  const saved=await deps.putMembership(revoked,member.updatedAt);
  if(!saved)return fail(c,409,"MEMBERSHIP_CHANGED","Coordinator access changed concurrently. Refresh and retry.");
  // Revocation is event-scoped; retain the Cognito account for other event memberships.
  return c.json({member:publicMember(revoked),revoked:true});
 });
}
