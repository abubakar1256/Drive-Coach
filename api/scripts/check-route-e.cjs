// Run against a disposable, migrated local PostgreSQL database only.
require("reflect-metadata");
const { PrismaClient }=require("@prisma/client");
const { randomUUID }=require("node:crypto");
const assert=require("node:assert/strict");
const { RouteEService }=require("../dist/src/learning/route-e.service");
const { PersonalizedPracticeService }=require("../dist/src/learning/personalized-practice.service");
const { RouteAccessService }=require("../dist/src/routes/route-access.service");
const { snapshotDistance }=require("../dist/src/learning/practice-progress");
const { officialPassageCatalog,passageFingerprint }=require("../dist/src/exam-centres/official-passage-catalog");
const { coverageFingerprint }=require("../dist/src/learning/personalization-policy");
const url=new URL(process.env.ROUTE_E_TEST_URL);
assert.equal(url.hostname,"127.0.0.1");assert.equal(url.pathname,"/route_e_test");
const db=new PrismaClient({datasourceUrl:url.href});
async function main(){
  const userId=randomUUID(),centreId=randomUUID(), slug="alken";
  const source=officialPassageCatalog.find(s=>s.slug===slug);
  const departure={latitude:50.9,longitude:5.3};
  const points=source.points.map((entry,i)=>{
    const angle=(i+1)*Math.PI*2/33;
    const p={...entry,sourceUrl:source.sourceUrl,sourceRevision:source.sourceRevision};
    return {...p,sourceLabel:"SYNTHETIC",sourceFingerprint:passageFingerprint(p),verificationStatus:"VERIFIED",verifiedAt:new Date(),verifiedBy:"test",
      latitude:50.92-.02*Math.cos(angle),longitude:5.3+.036*Math.sin(angle)};
  });
  const access=new RouteAccessService(db,{});
  let calls=0,bad=false;
  const driving={evaluate:async anchors=>{
    calls++;
    const coordinates=anchors.map(p=>[p.longitude,p.latitude]);
    return {valid:true,coordinates,issues:[],durationSec:bad?1630:1500,distanceM:snapshotDistance(coordinates),observedFeatures:calls===1?["junctions"]:["roundabouts"]};
  }};
  Object.assign(process.env,{HOMETOWN_DAILY_REQUEST_BUDGET:"1000",HOMETOWN_MONTHLY_REQUEST_BUDGET:"10000",MAPBOX_DIRECTIONS_TOKEN:"FIXTURE_ONLY"});
  const privateRoutes=new PersonalizedPracticeService(db,{},access,driving);
  const service=new RouteEService(db,access,driving,privateRoutes);
  const account={id:userId,email:userId+"@example.invalid",passwordHash:"test",role:"LEARNER"};
  await db.user.create({data:account});
  try{
    await db.examCentre.create({data:{id:centreId,name:"TEST",slug,city:"TEST",region:"BE",isPublished:true,
      officialPassagePoints:{create:points},departure:{create:{...departure,label:"TEST",notes:"TEST",sourceUrl:source.sourceUrl,reviewedAt:new Date(),reviewedBy:"test",verificationStatus:"VERIFIED"}}}});
    await assert.rejects(service.status(userId,slug),/Basic/);
    await db.plan.create({data:{id:userId,name:"Test "+userId,tier:"Basic",priceCents:200,durationHours:24}});
    const grant=await db.subscription.create({data:{userId,planId:userId,centreId,status:"ACTIVE",expiresAt:new Date(Date.now()+86400000)}});
    assert.equal((await access.centreAccess(userId,"other")).premium,false);
    const sessions=[];
    for(const letter of "ABCD"){
      const route=await db.route.create({data:{centreId,slug:centreId+letter,name:letter,status:"PUBLISHED",reviewedBy:"test",verificationStatus:"VERIFIED",durationMin:25}});
      const s=await db.practiceSession.create({data:{userId,routeId:route.id,completedAt:new Date(),completionKind:letter==="D"?"ENDED":"COMPLETED",completionPct:100,
        routeSnapshot:{routeFingerprint:coverageFingerprint({...route,points:[]}),geometry:[[5,50],[5.01,50]],routeVersion:1}}});
      sessions.push(s);
    }
    await db.selfReflection.create({data:{userId,sessionId:sessions[0].id,difficultyCategories:["roundabouts","distance"]}});
    const get=()=>service.status(userId,slug);
    const status=await get();
    assert.equal(status.complete,false);assert.equal(status.pointCount,32);
    const review={ownerId:userId,series:status.series,parked:true,focus:["roundabouts"]};
    await assert.rejects(service.reflect(userId,slug,review),/Complete all four/);
    await db.practiceSession.update({where:{id:sessions[3].id},data:{completionKind:"COMPLETED"}});
    const ready=await get();assert.ok(ready.complete);assert.deepEqual(ready.steps[0].skills,["roundabouts","space"]);
    assert.doesNotMatch(JSON.stringify(ready),/longitude|latitude|geometry/);
    review.series=ready.series;
    const request={ownerId:userId,series:ready.series,parked:true,consent:true,requestKey:randomUUID()};
    const make=()=>service.generate(userId,slug,request);
    await assert.rejects(make(),/self-reflection/);assert.equal(calls,0);
    await service.reflect(userId,slug,review);
    const r=await make();assert.equal(calls,2);assert.equal(r.snapshot.source,"PRIVATE_ROUTE_E");
    assert.deepEqual(r.snapshot.points[0],r.snapshot.points.at(-1));assert.deepEqual(r.matchedFocus,["roundabouts"]);
    assert.deepEqual(r.snapshot.points,r.snapshot.geometry);
    assert.ok(r.snapshot.passages.every(p=>p.pointIndex>0 && p.pointIndex<r.snapshot.points.length-1));
    assert.equal((await make()).id,r.id);assert.equal(calls,2);
    const after=await get();
    assert.equal(after.latestId,r.id);
    assert.equal(after.wait.reason,'cooldown');
    assert.ok(after.wait.remainingMs>0&&after.wait.remainingMs<=300000);
    await assert.rejects(privateRoutes.getRoute("other",r.id),/not found/);
    request.requestKey=randomUUID();await assert.rejects(make(),/five minutes/);
    const parked={ownerId:userId,parked:true};
    const session=await privateRoutes.start(userId,r.id,parked);
    const end=await privateRoutes.end(userId,session.id,parked);assert.equal(end.completionKind,"ENDED");
    await privateRoutes.reflect(userId,end.id,{...parked,difficultyCategories:["priority"],instructorCategories:[]});
    assert.ok((await get()).focus.includes("priority"));
    const age=()=>db.preparationGeneration.updateMany({where:{userId},data:{createdAt:new Date(Date.now()-600000)}});
    await db.plan.update({where:{id:userId},data:{tier:"Premium"}});
    await db.subscription.update({where:{id:grant.id},data:{centreId:null}});
    await age();
    assert.equal((await get()).wait,null);
    const second=await make();
    assert.notDeepEqual(second.snapshot.points,r.snapshot.points);
    assert.deepEqual((await privateRoutes.getRoute(userId,r.id)).snapshot,r.snapshot);
    await age();bad=true;request.requestKey=randomUUID();
    await assert.rejects(make(),/road checks/);
    assert.equal((await get()).latestId,second.id);
    assert.equal(await db.route.count({where:{centreId}}),4);
    await db.centreDeparture.update({where:{centreId},data:{version:{increment:1}}});
    await assert.rejects(privateRoutes.getRoute(userId,r.id),/fresh source/);
    await db.subscription.update({where:{id:grant.id},data:{status:"EXPIRED"}});
    await assert.rejects(privateRoutes.getRoute(userId,r.id),/active Basic/);
    console.log("PASS: 32 synthetic locations, A-D completion, review, ranking, retry, private practice, feedback, regeneration, failed reroll, source and plan revocation.");
  }finally{
    await db.user.delete({where:{id:userId}});
    await db.plan.deleteMany({where:{id:userId}});
    await db.examCentre.deleteMany({where:{id:centreId}});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.$disconnect());
