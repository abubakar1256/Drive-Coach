// Build the API before running. Use a migrated disposable local DB for the fifth case.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DashboardService,calendarWeek,belgianDate}=require("../api/dist/src/learning/dashboard.service");
const {LearningService}=require("../api/dist/src/learning/learning.service");
const {PreparationService}=require("../api/dist/src/learning/preparation.service");
const {coverageFingerprint}=require("../api/dist/src/learning/personalization-policy");
const {ForbiddenException}=require("../api/node_modules/@nestjs/common");
const {createElement:h}=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
const ts=require("typescript"),Module=require("node:module");
function load(file,mocks={}) {
  const m=new Module(file,module);
  m.require=id=>mocks[id]??require(id);
  m._compile(ts.transpileModule(require("node:fs").readFileSync(require("node:path").join(__dirname,file),"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2021}
  }).outputText,file);
  return m.exports;
}
const {default:Panel,examDays}=load("../app/dashboard/PracticeOverview.tsx",{
  "next/link":{default:props=>h("a",props)},"../../lib/point-skills":load("../lib/point-skills.ts")
});
const today="2026-03-30";
const example={today,centre:{name:"Alken",slug:"alken",routes:["A","B","C","D"].map((letter,i)=>({
  label:"Route "+letter,slug:letter,reportId:i<2?"session-"+letter:null,reflected:i===0
}))},activity:calendarWeek(today,[{date:today,completed:1,ended:2}]),skills:[{code:"lanes",count:2,instructor:true}],assessed:3};
const render=(overview,nl=false)=>renderToStaticMarkup(h(Panel,{overview,exam:"2026-04-01",nl,onOpen:()=>{}}));

test("calendar dates in Belgium survive DST, month boundaries, missing and expired exams",()=>{
  assert.equal(belgianDate(new Date("2026-03-29T22:15:00Z")),today);
  assert.equal(calendarWeek("2026-01-02",[])[0].date,"2025-12-27");
  assert.equal(examDays("2026-03-28",today),2);
  assert.equal(examDays(today,null),null);
  assert.equal(examDays(today,today),0);
  assert.equal(examDays(today,"2026-03-29"),-1);
});

test("dashboard renders progress, seven daily controls, feedback and action priority in both languages",()=>{
  const html=render(example);
  assert.match(html,/50%/);assert.match(html,/2 days to go/);assert.match(html,/Instructor input/);
  assert.match(html,/1 of 2 drives completed/);assert.equal(html.match(/aria-pressed/g).length,7);
  assert.match(html,/href="\/practice\/session-B#route-reflection"/);
  assert.match(render({...example,resume:{title:"Private",href:"/hometown/e",progress:33}},true),/Rit hervatten/);
  assert.match(render({...example,centre:null}),/Set up profile/);
  assert.match(render({...example,centre:{...example.centre,routes:example.centre.routes.slice(0,1)}}),/alken#route-e/);
});

test("resume ignores expired private access, stale versions and locked routes",async()=>{
  const row=(id,offset)=>({id,startedAt:new Date(Date.now()-offset),routeId:id,completionPct:25,
    route:{slug:id,centreId:"centre",name:id,centre:{name:"Centre"}}});
  const db={practiceSession:{findMany:async()=>[row("locked",1),row("stale",2),row("open",3)],
    findFirst:async({where})=>where.id==="open"?{id:"open"}:null},
    hometownSession:{findMany:async()=>[{...row("old",0),route:{placeName:"Expired"}}]},routePoint:{findMany:async()=>[]}};
  const service=new DashboardService(db,{requireAccess:async(_,id)=>{if(id==="locked")throw new ForbiddenException();return {route:{id,version:1}};}},
    {getRoute:async()=>{throw new ForbiddenException();}},null);
  assert.equal((await service.resume("user",new Date())).href,"/routes/open");
});

test("current private drive takes priority without returning its route details",async()=>{
  const drive={id:"s",routeId:"e",startedAt:new Date(),completionPct:57,route:{placeName:"Alken · Route E",sourceCentreId:"c"}};
  const db={practiceSession:{findMany:async()=>[]},hometownSession:{findMany:async({where})=>{
    assert.equal(where.userId,"u");assert.equal(where.route.userId,"u");assert.ok(where.route.expiresAt.gt);
    return [drive];
  }}};
  const service=new DashboardService(db,{}, {getRoute:async()=>({sessions:[{id:"s"}],snapshot:{geometry:[]}})},null);
  assert.deepEqual(await service.resume("u",new Date()),{centreId:"c",title:"Alken · Route E",progress:57,href:"/hometown/e"});
});

test("PostgreSQL keeps accounts separate and counts repeated, partial and private drives correctly",
  {skip:!process.env.DASHBOARD_TEST_URL},async t=>{
  const url=new URL(process.env.DASHBOARD_TEST_URL);
  assert.equal(url.hostname,"127.0.0.1");assert.equal(url.pathname,"/route_e_test");
  const {PrismaClient}=require(process.env.ROUTE_E_TEST_CLIENT||"../api/node_modules/@prisma/client");
  const db=new PrismaClient({datasourceUrl:url.href});
  t.after(()=>db.$disconnect());
  const now=new Date("2026-03-29T22:30:00Z");
  const centreId=crypto.randomUUID();
  const [userId,other]=[crypto.randomUUID(),crypto.randomUUID()];
  try {
    await db.user.createMany({data:[userId,other].map(id=>({id,email:id+"@example.invalid",passwordHash:"test"}))});
    await db.examCentre.create({data:{id:centreId,slug:centreId,city:"Test",name:"Alken",region:"BE",isPublished:true}});
    await db.preparationProfile.create({data:{userId,centreId}});
    for(let i=0;i<7;i++){
      const route=await db.route.create({data:{centreId,name:"Test",slug:centreId+i,reviewedBy:"test",verificationStatus:"ROAD_VALIDATED",status:"PUBLISHED",durationMin:25,createdAt:new Date(+now-50000+i*1000)}});
      await db.favorite.create({data:{routeId:route.id,userId}});
      if(i>1)continue;
      const routeSnapshot={routeFingerprint:i===1?"old":coverageFingerprint({...route,points:[]})};
      for(let j=0;j<(i?1:9);j++){
        const s=await db.practiceSession.create({data:{userId,routeId:route.id,routeSnapshot,startedAt:new Date(+now-600000),
          completedAt:now,completionKind:"COMPLETED",completionPct:100}});
        if(j===0&&!i)await db.selfReflection.create({data:{sessionId:s.id,userId,difficultyCategories:["distance"],updatedAt:now}});
      }
      await db.practiceSession.create({data:{userId:other,routeId:route.id,routeSnapshot,startedAt:now,completedAt:now,completionKind:"COMPLETED"}});
    }
    const route=await db.hometownRoute.create({data:{userId,sourceCentreId:centreId,placeName:"Private",placeId:"town",level:"BEGINNER",focusCodes:[],snapshot:{},expiresAt:now}});
    await db.hometownSession.create({data:{userId,routeId:route.id,completedAt:now,startedAt:now,completionKind:"ENDED"}});
    const service=new DashboardService(db,{}, {},new PreparationService(db));
    const report=await service.overview(userId,now);
    assert.equal(report.centre.routes.length,4);
    assert.equal(report.centre.routes.filter(r=>r.reportId).length,1);
    assert.equal(report.centre.routes[0].reflected,true);
    assert.equal(report.skills[0].code,"space");
    assert.deepEqual(report.activity.at(-1),{date:today,ended:11,completed:10});
    const data=await new LearningService(db,{}, {},{subscription:async()=>({plan:"Free"})}).dashboard(userId);
    assert.equal(data.stats.favoriteCount,7);assert.equal(data.stats.sessionCount,11);
    assert.equal(data.stats.completedSessions,10);assert.equal(data.sessions.length,8);
  } finally {
    await db.user.deleteMany({where:{id:{in:[userId,other]}}});
    await db.examCentre.deleteMany({where:{id:centreId}});
  }
});
