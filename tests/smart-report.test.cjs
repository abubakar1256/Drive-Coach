// Build the API first. The DB case uses a dedicated, migrated local test cluster only.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {recordObservation,finishStats,feedbackSummary,privateReport}=require("../api/dist/src/learning/smart-report");
const {LearningService}=require("../api/dist/src/learning/learning.service");
const {PersonalizedPracticeService}=require("../api/dist/src/learning/personalized-practice.service");
const {buildDriveReport}=require("../api/dist/src/learning/drive-report");
const road={geometry:[[5,50],[5.01,50]],points:[[5,50],[5.01,50]],distanceM:715};
const startedAt=new Date("2026-11-01T09:00:00Z"), completedAt=new Date(+startedAt+100000);
const session={id:"session",completionPct:30,completionKind:"ENDED",startedAt,completedAt,routeSnapshot:road,visitedPoints:1,reflection:null};
function fix(sec,x=5,y=50,accuracyM=5) {return {longitude:x,latitude:y,accuracyM,recordedAt:+startedAt+sec*1000};}
function calculate(samples) {return samples.reduce((state,f)=>recordObservation(road,state,f),null);}
test("shared metrics count continuous movement and distinct deviations, skipping gaps and weak readings",()=>{
  const samples=[fix(0),fix(3,5.001),fix(7,5.001,50.001),fix(10,5.001,50.001),fix(13,5.001,50.001),
    fix(15,5.001,50.001),fix(19,5.001),fix(23,5.001,50.001),fix(26,5.001,50.001),fix(29,5.001,50.001),
    fix(30,5,50,120),fix(32,5),fix(80,5.006)];
  const stats=calculate(samples);
  const fixed=buildDriveReport(session,samples.map(f=>({...f,speedKph:null,recordedAt:new Date(f.recordedAt)})));
  const personal=privateReport({...session,reportStats:stats});
  assert.deepEqual(personal.gps.deviations,fixed.gps.deviations);
  assert.equal(personal.gps.deviationCount,2);
  assert.equal(personal.gps.distanceM,fixed.gps.distanceM);
  assert.ok(personal.gps.distanceM>395&&personal.gps.distanceM<415);
  assert.equal(personal.gps.coveragePct,29);
  assert.equal(personal.gps.gaps,1);
  assert.equal(fixed.gps.gaps,personal.gps.gaps);
  assert.equal(personal.completionPct,30);
  assert.doesNotMatch(JSON.stringify(finishStats(stats)),/latitude|longitude|anchor|previous/);
  assert.equal(calculate([fix(0),fix(1,6),fix(2,6.01)]).distanceM,0);
  assert.equal(privateReport({...session,reportStats:null}).gps,null);
});
test("a fixed session keeps reflection, instructor observations and checklist distinct after access expiry",async()=>{
  const {ForbiddenException}=require("../api/node_modules/@nestjs/common");
  const reflection={userId:"owner",instructorFeedback:true,instructorCategories:["roundabouts","observation"],difficultyCategories:["lanes","roundabouts","unknown"],overallFeeling:"okay",instructorNotes:"Check exits"};
  const review={source:"self",ratings:{mirrors:"practice",signals:"good"},notes:"Observed"};
  const db={practiceSession:{findFirst:async({where})=>where.userId==="owner"?{...session,reflection,routeSnapshot:{...road,coachingReview:review},route:{name:"A"}}:null},
    practiceTrackPoint:{findMany:async()=>[]}};
  const svc=new LearningService(db,null,{requireAccess:async()=>{throw new ForbiddenException()}});
  await assert.rejects(svc.driveReport("other","session"),/not found/);
  const result=await svc.driveReport("owner","session");
  assert.deepEqual(result.geometry,[]);
  assert.deepEqual(result.feedback.focus,["roundabouts","observation"]);
  assert.deepEqual(result.feedback.self,["lanes","roundabouts","observation"]);
  assert.equal(result.feedback.feeling,"okay");
  assert.equal(result.feedback.instructorNotes,"Check exits");
  assert.deepEqual(feedbackSummary({difficultyCategories:["distance","manoeuvres"]}).focus,["space","parking"]);
  assert.equal(feedbackSummary({instructorFeedback:false,instructorNotes:"ignore"}).instructorNotes,null);
});
test("private session tracking, report, saved feedback and deletion work on PostgreSQL for Route E and hometown", {skip:!process.env.SMART_REPORT_TEST_DATABASE},async t=>{
  const url=new URL(process.env.SMART_REPORT_TEST_DATABASE);
  assert.equal(url.hostname,"127.0.0.1");assert.equal(url.username,"report_test");
  const {PrismaClient}=require(process.env.SMART_REPORT_CLIENT||"../api/node_modules/@prisma/client");
  const db=new PrismaClient({datasourceUrl:url.href});
  t.after(()=>db.$disconnect());
  const user=await db.user.create({data:{email:crypto.randomUUID()+"@example.invalid",passwordHash:"test-only"}});
  const centre=await db.examCentre.create({data:{slug:crypto.randomUUID(),name:"Test",city:"Test",region:"BE",isPublished:true}});
  const service=new PersonalizedPracticeService(db,null,{centreAccess:async()=>({premium:true})});
  for(const source of ["PRIVATE_ROUTE_E","PRIVATE_HOMETOWN_PRACTICE"]){
    const userId=user.id, body={ownerId:userId,parked:true};
    const route=await db.hometownRoute.create({data:{userId,sourceCentreId:centre.id,placeId:"test",placeName:"Test",level:"BEGINNER",focusCodes:[],snapshot:{...road,source},expiresAt:new Date(Date.now()+360000)}});
    const {id}=await db.hometownSession.create({data:{routeId:route.id,userId,startedAt:new Date(Date.now()-25000)}});
    await assert.rejects(service.report(userId,id),/not found/);
    for(let i=0;i<3;i++) {
      if(i) await new Promise(resolve=>setTimeout(resolve,2600));
      const update=await service.track(userId,id,{latitude:50.001,longitude:5,accuracyM:5});
      assert.equal(update.accepted,false);
    }
    const tracked=await db.hometownSession.findUnique({where:{id}});
    assert.equal(tracked.lastSampleAt,null);
    assert.equal(tracked.reportStats.samples,3);
    const end=await service.end(userId,id,body);
    assert.equal(end.reportStats,undefined);
    assert.equal(end.completionPct,0);
    assert.doesNotMatch(JSON.stringify((await db.hometownSession.findUnique({where:{id}})).reportStats),/latitude|longitude/);
    await service.reflect(userId,id,{...body,difficultyCategories:["lanes"],instructorCategories:["lanes"],instructorNotes:"Plan ahead",overallFeeling:"good"});
    await assert.rejects(service.report("other",id),/not found/);
    const result=await service.report(userId,id);
    assert.equal(result.gps.deviationCount,1);
    assert.equal(result.feedback.instructorNotes,"Plan ahead");
    assert.deepEqual(result.feedback.focus,["lanes"]);
    assert.equal((await service.list(userId)).routes[0].sessions[0].id,id);
    await service.remove(userId,route.id,body);
    await assert.rejects(service.report(userId,id),/not found/);
  }
});
test("GPS rejection and incomplete history never create a guessed score",()=>{
  const readings=[fix(0,5,50.003),fix(3,5,50.003,80),fix(6,5,50.003),fix(70,5,50.003),fix(74,5,50.003)];
  const r=privateReport({...session,reportStats:calculate(readings)});
  assert.equal(r.gps.deviationCount,0);
  assert.equal(r.completed,false);
  assert.equal(r.feedback.reflected,false);
  assert.deepEqual(r.feedback.focus,[]);
  assert.doesNotMatch(JSON.stringify(r),/latitude|longitude|geometry|snapshot/);
});
test("report rendering covers English, Dutch, limited GPS and safe plain-text feedback",()=>{
  const React=require("react"),Module=require("node:module"),ts=require("typescript"),fs=require("node:fs");
  const {renderToStaticMarkup}=require("react-dom/server");
  let locale="en";
  const mod=new Module("report",module);
  mod.require=id=>({"../../lib/useLocale":{useCurrentLocale:()=>locale},"../../lib/clientSession":{},"./smart-report.css":{}}[id]??require(id));
  mod._compile(ts.transpileModule(fs.readFileSync(require("node:path").join(__dirname,"../app/practice/SmartReport.tsx"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2021}}).outputText,"SmartReport.js");
  const render=report=>renderToStaticMarkup(React.createElement(mod.exports.SmartReport,{report}));
  const report=privateReport({...session,reportStats:null,reflection:{instructorFeedback:true,instructorNotes:"<script>test</script>",difficultyCategories:["lanes"],overallFeeling:"difficult"}});
  const html=render(report);
  assert.match(html,/Insufficient GPS data/);assert.match(html,/lane change/);
  assert.doesNotMatch(html,/<script>|0 km/);
  locale="nl";
  const nl=render({...report,gps:{usableSamples:3,coveragePct:80,coveredSec:80,distanceM:1800,deviationCount:1,deviations:[startedAt.toISOString()]}});
  assert.match(nl,/1,8 km/);assert.match(nl,/Moeilijk/);assert.match(nl,/rijstrookwissel/);
});
