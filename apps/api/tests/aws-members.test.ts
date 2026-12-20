import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { registerAwsMemberRoutes } from "../src/routes/aws-members.js";
import type { AwsMemberDependencies } from "../src/aws/aws-member-adapters.js";
const EVENT="20000000-0000-4000-8000-000000000701",OWNER="owner-sub-701",COORD="coordinator-sub-701";
const ownerEnv={event:{requestContext:{authorizer:{jwt:{claims:{sub:OWNER}}}}}};
const coordEnv={event:{requestContext:{authorizer:{jwt:{claims:{sub:COORD}}}}}};
const otherEnv={event:{requestContext:{authorizer:{jwt:{claims:{sub:"other-sub"}}}}}};
function setup(){
 const pk="EVENT#"+EVENT,rows=new Map<string,Record<string,unknown>>();
 rows.set(pk+"|META",{id:EVENT,ownerCognitoSub:OWNER,venueId:"30000000-0000-4000-8000-000000000701",name:"Test event",status:"active"});
 // Mirrors the owner-event pointer written transactionally by the event adapter.
 rows.set("USER#"+OWNER+"|EVENT#"+EVENT,{PK:"USER#"+OWNER,SK:"EVENT#"+EVENT,entityType:"USER_EVENT",cognitoSub:OWNER,eventId:EVENT,role:"owner",status:"active",membershipPK:pk,membershipSK:"META"});
 const invitations:string[]=[];
 const deps:AwsMemberDependencies={
  getItem:async<T>(PK,SK)=>(rows.get(PK+"|"+SK) as T|undefined)??null,
  queryEventMembers:async()=>[...rows.values()].filter(v=>v.PK===pk&&typeof v.SK==="string"&&String(v.SK).startsWith("MEMBER#")),
  queryUserMembershipKeys:async(sub)=>[...rows.values()].filter(v=>v.PK==="USER#"+sub&&typeof v.SK==="string"&&String(v.SK).startsWith("EVENT#")).map(v=>({PK:String(v.membershipPK),SK:String(v.membershipSK)})),
  putMembership:async(item,expected)=>{const key=String(item.PK)+"|"+String(item.SK),old=rows.get(key);const userKey="USER#"+String(item.cognitoSub)+"|EVENT#"+String(item.eventId),userOld=rows.get(userKey);if(expected===undefined?(old!==undefined||userOld!==undefined):(old?.updatedAt!==expected||userOld?.updatedAt!==expected))return false;rows.set(key,item);rows.set(userKey,{PK:"USER#"+String(item.cognitoSub),SK:"EVENT#"+String(item.eventId),entityType:"USER_MEMBERSHIP",membershipPK:item.PK,membershipSK:item.SK,cognitoSub:item.cognitoSub,eventId:item.eventId,role:item.role,status:item.status,updatedAt:item.updatedAt});return true;},
  createOrGetCognitoUser:async(email)=>{invitations.push(email);return{sub:COORD,email,created:true};}
 };
 return{app:createApp(api=>registerAwsMemberRoutes(api,deps)),rows,invitations};
}
async function req(app:ReturnType<typeof createApp>,path:string,method="GET",body?:unknown,env=ownerEnv){
 const response=await app.request(path,{method,...(body===undefined?{}:{headers:{"content-type":"application/json"},body:JSON.stringify(body)})},env as never);
 return{response,body:await response.json() as Record<string,any>};
}
test("owner invites a Cognito account and stores active event membership",async()=>{
 const {app,rows,invitations}=setup();const r=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:" Coordinator@Example.com "});
 assert.equal(r.response.status,201);assert.equal(r.body.member.email,"coordinator@example.com");assert.equal(r.body.member.status,"active");assert.equal(r.body.invitationSent,true);
 assert.equal(invitations[0],"coordinator@example.com");
 const saved=rows.get("EVENT#"+EVENT+"|MEMBER#"+COORD);assert.equal(saved?.role,"coordinator");assert.equal(saved?.GSI1PK,"USER#"+COORD);assert.equal(saved?.GSI1SK,"EVENT#"+EVENT);const userIndex=rows.get("USER#"+COORD+"|EVENT#"+EVENT);assert.equal(userIndex?.membershipPK,"EVENT#"+EVENT);
});
test("owner discovers owned events from the server-side user index",async()=>{
 const {app}=setup();
 const mine=await req(app,"/me/events","GET",undefined,ownerEnv);
 assert.equal(mine.body.events.length,1);
 assert.equal(mine.body.events[0].eventId,EVENT);
 assert.equal(mine.body.events[0].role,"owner");
 assert.equal(mine.body.events[0].name,"Test event");
 assert.equal(mine.body.hasMembershipHistory,false);
});
test("another signed-in user cannot discover an owner event",async()=>{
 const {app}=setup();
 const mine=await req(app,"/me/events","GET",undefined,otherEnv);
 assert.equal(mine.body.events.length,0);
 assert.equal(mine.body.hasMembershipHistory,false);
});
test("coordinator discovers the event and owner can list members",async()=>{
 const {app}=setup();await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"coordinator@example.com"});
 const mine=await req(app,"/me/events","GET",undefined,coordEnv);assert.equal(mine.body.events.length,1);assert.equal(mine.body.events[0].eventId,EVENT);assert.equal(mine.body.hasMembershipHistory,true);
 const members=await req(app,"/events/"+EVENT+"/members");assert.equal(members.body.members.length,1);
});
test("revocation removes event discovery and retains the inactive membership",async()=>{
 const {app,rows}=setup();
 const invited=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"coordinator@example.com"}); const revoked=await req(app,"/events/"+EVENT+"/members/"+invited.body.member.id,"DELETE");assert.equal(revoked.body.member.status,"revoked");
 const mine=await req(app,"/me/events","GET",undefined,coordEnv);assert.equal(mine.body.events.length,0);assert.equal(mine.body.hasMembershipHistory,true);
 assert.equal(rows.get("EVENT#"+EVENT+"|MEMBER#"+COORD)?.status,"revoked");assert.equal(rows.get("USER#"+COORD+"|EVENT#"+EVENT)?.status,"revoked");
});
test("only the owner can manage coordinator membership",async()=>{
 const {app}=setup();const r=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"x@example.com"},otherEnv);
 assert.equal(r.response.status,403);
 const invalid=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"bad"});assert.equal(invalid.response.status,400);
});
test("duplicate invitations are idempotent and revoked access can be restored",async()=>{
 const {app,invitations}=setup();
 const first=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"coord@example.com"});
 const dupe=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"coord@example.com"});
 assert.equal(first.response.status,201);assert.equal(dupe.body.alreadyActive,true);
 await req(app,"/events/"+EVENT+"/members/"+first.body.member.id,"DELETE");
 const restored=await req(app,"/events/"+EVENT+"/coordinator-invitations","POST",{email:"coord@example.com"});
 assert.equal(restored.body.reactivated,true);assert.equal(invitations.length,1);
});


test("an owner who also coordinates another event discovers both roles",async()=>{
 const {app,rows}=setup();
 const secondEvent="20000000-0000-4000-8000-000000000702";
 const secondVenue="30000000-0000-4000-8000-000000000702";
 const secondPk="EVENT#"+secondEvent;
 rows.set(secondPk+"|META",{id:secondEvent,ownerCognitoSub:"another-owner-sub",venueId:secondVenue,name:"Coordinated event",status:"active"});
 rows.set(secondPk+"|MEMBER#"+OWNER,{PK:secondPk,SK:"MEMBER#"+OWNER,cognitoSub:OWNER,role:"coordinator",status:"active"});
 rows.set("USER#"+OWNER+"|EVENT#"+secondEvent,{PK:"USER#"+OWNER,SK:"EVENT#"+secondEvent,entityType:"USER_MEMBERSHIP",cognitoSub:OWNER,eventId:secondEvent,role:"coordinator",status:"active",membershipPK:secondPk,membershipSK:"MEMBER#"+OWNER});
 const mine=await req(app,"/me/events","GET",undefined,ownerEnv);
 assert.deepEqual(mine.body.events.map((event:Record<string,unknown>)=>[event.eventId,event.role]).sort((a:string[],b:string[])=>a[0].localeCompare(b[0])),[[EVENT,"owner"],[secondEvent,"coordinator"]]);
 assert.equal(mine.body.hasMembershipHistory,true);
});

test("a forged owner index cannot expose another user's event",async()=>{
 const {app,rows}=setup();
 rows.set("USER#other-sub|EVENT#"+EVENT,{PK:"USER#other-sub",SK:"EVENT#"+EVENT,entityType:"USER_EVENT",cognitoSub:"other-sub",eventId:EVENT,role:"owner",status:"active",membershipPK:"EVENT#"+EVENT,membershipSK:"META"});
 const mine=await req(app,"/me/events","GET",undefined,otherEnv);
 assert.equal(mine.body.events.length,0);
 assert.equal(mine.body.hasMembershipHistory,false);
});
