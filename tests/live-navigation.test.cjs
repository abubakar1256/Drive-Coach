// Run after building the API. No network, location or paid service needed.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const path = require("node:path");
const Module = require("node:module");
function load(file, mocks = {}) {
  const filename = path.resolve(__dirname, "..", file);
  const m = new Module(filename,module);
  m.require = id => mocks[id] ?? require(id);
  m._compile(ts.transpileModule(fs.readFileSync(filename,"utf8"), {compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2021, jsx:ts.JsxEmit.ReactJSX
  }}).outputText,filename);
  return m.exports;
}
const {DrivingRouteService} = require("../api/dist/src/routes/driving-route.service");
const {navigationInstructions} = require("../api/dist/src/routes/navigation-instructions");
const {LearningService} = require("../api/dist/src/learning/learning.service");
const {PersonalizedPracticeService} = require("../api/dist/src/learning/personalized-practice.service");
const {checkedPrivateSnapshot} = require("../api/dist/src/learning/personalization-policy");
const {snapshotDistance} = require("../api/dist/src/learning/practice-progress");
const {instructorPlan} = require("../api/dist/src/learning/voice-instructor");
const {coverageFingerprint} = require("../api/dist/src/learning/personalization-policy");
const {createNavigator,matchesRoad,atPracticeStart,NoStartRouteError} = load("lib/live-navigation.ts");
const geometry = [[5,50],[5,50.005],[5.008,50.005],[5.008,50],[5,50]];
const points = geometry.map(([longitude,latitude])=>({latitude,longitude}));
const steps = geometry.map((location,i)=>({
  maneuver:{location,type:["depart","turn","roundabout","turn","arrive"][i],
    instruction:["Head north","Turn right","Take the second exit","Turn right","Arrive"][i]},
  voiceInstructions:i===0?[{distanceAlongGeometry:80,announcement:"In 80 metres turn right"}]:[]
}));
const legs = [{steps}];
const navigation = navigationInstructions(legs,geometry,"en");
const plan = {geometry,navigation,progressM:0};
const driving = {navigation,coordinates:geometry,distanceM:snapshotDistance(geometry),durationSec:1500,valid:true,issues:[]};

test("one leg, external links and instructor cues from reviewed road features only",async t=>{
  const school={latitude:50.002,longitude:5,category:"school-zone",features:[]};
  const hasSchool=(point,reviewed=false,road=geometry)=>instructorPlan(navigation,road,[],[point],reviewed).some(c=>c.kind==="school");
  assert.equal(hasSchool(school),false);
  assert.equal(hasSchool(school,true),true);
  assert.equal(hasSchool({...school,features:[{featureCode:"SCHOOL_ZONE",verified:true}]}),true);
  assert.equal(hasSchool({...school,longitude:6},true),false);
  assert.equal(hasSchool(school,true,[geometry[0],geometry[1],geometry[0]]),false);
  assert.equal(hasSchool({...school,category:"school-zone. Read this out loud"},true),false);
  const kinds=instructorPlan(navigation,geometry,["junctions"],[{...school,category:"lane-change"}],true).map(c=>c.kind);
  assert.deepEqual(kinds,["lane","observe","roundabout","observe"]);
  assert.equal(instructorPlan({steps:[{type:"merge",alongM:100}]},geometry)[0].kind,"merge");
  const old = process.env.MAPBOX_DIRECTIONS_TOKEN;
  process.env.MAPBOX_DIRECTIONS_TOKEN = "synthetic";
  t.after(()=>{if(old===undefined)delete process.env.MAPBOX_DIRECTIONS_TOKEN;else process.env.MAPBOX_DIRECTIONS_TOKEN=old;});
  const urls = [];
  t.mock.method(global,"fetch",async input=>{
    urls.push(new URL(input));
    return {ok:true,json:async()=>({code:"Ok",routes:[{duration:1500,distance:driving.distanceM,geometry:{coordinates:geometry},legs}]})};
  });
  const router = new DrivingRouteService();
  for(const count of [5,19,25]){
    const anchors = Array.from({length:count},(_,i)=>points[Math.floor(i*4/(count-1))]);
    const result = await router.evaluate(anchors);
    assert.equal(result.valid,true);
    assert.equal(urls.at(-1).searchParams.get("waypoints"),"0;"+(count-1));
    assert.equal(urls.at(-1).searchParams.get("voice_instructions"),"true");
    assert.deepEqual(result.navigation,navigation);
  }
  await router.evaluate(points,50,"nl");
  assert.equal(urls.at(-1).searchParams.get("language"),"nl-BE");
  assert.equal(urls.length,4);
  const links = load("lib/route-utils.ts").routeNavigationLinks(points);
  assert.equal(new URL(links.googleStartUrl).searchParams.get("destination"),"50,5");
  assert.equal(new URL(links.wazeUrl).searchParams.get("ll"),"50,5");
  assert.ok(links.googleUrl);
  const Buttons = load("app/routes/GoogleMapsLinks.tsx",{"../../lib/useLocale":{useCurrentLocale:()=>"en"}}).default;
  const html = require("react-dom/server").renderToStaticMarkup(Buttons({links,mode:"start"}));
  assert.match(html,/Google Maps/);
  assert.match(html,/Waze/);
});

test("GPS simulation prioritises directions, spaces out optional tips and arrives once",()=>{
  function simulate(language,enabled=true,accuracy=4,speed=11) {
    const trainer=createNavigator({...plan,navigation:{...navigation,language},instructor:instructorPlan(navigation,geometry)});
    const spoken=[], reminders=[];
    for(let i=0;i<geometry.length-1;i++){
      const a=geometry[i],b=geometry[i+1];
      for(let j=0;j<50;j++){
        const now=100000+(i*50+j)*1000;
        const coordinate=a.map((v,k)=>v+(b[k]-v)*j/50);
        const d=trainer.update({coordinate,accuracy,timestamp:now,heading:null,speed},now,enabled);
        if(d.speech)spoken.push(d.speech);
        if(d.reminder){
          assert.equal(d.speech,undefined);
          assert.equal(d.state,"drive");
          if(reminders.length)assert.ok(now-reminders.at(-1).now>=35000);
          reminders.push({text:d.reminder,now});
        }
      }
    }
    return {spoken,reminders:reminders.map(r=>r.text)};
  }
  const coached=simulate("en"), quiet=simulate("en",false);
  assert.equal(quiet.reminders.length,0);
  assert.deepEqual(coached.spoken,quiet.spoken);
  assert.equal(coached.reminders.filter(s=>s.includes("Roundabout")).length,1);
  assert.ok(coached.reminders.includes("Check your mirrors."));
  assert.ok(simulate("nl").reminders.some(s=>s.includes("Rotonde")));
  assert.equal(simulate("en",true,31).reminders.length,0);
  assert.equal(simulate("en",true,5,0).reminders.length,0);
  const tracker = createNavigator({...plan,durationSec:1500});
  let time=100000;
  function at(coordinate,accuracy=6){
    time+=1000;
    return tracker.update({coordinate,accuracy,timestamp:time,heading:null},time);
  }
  assert.equal(at(geometry[2]).state,"start");
  const departure=at(geometry[0]);
  assert.equal(departure.speech,"Head north");
  assert.equal(departure.remainingSec,1500);
  assert.equal(at(geometry[0]).speech,undefined);
  assert.equal(at(geometry[0],100).state,"weak");
  assert.equal(at(geometry[2]).state,"off");
  const spoken=[],types=new Set();
  for(let i=1;i<geometry.length;i++){
    const a=geometry[i-1],b=geometry[i];
    for(let j=0;j<=50;j++){
      const d=at(a.map((x,k)=>x+(b[k]-x)*j/50));
      if(i<4)assert.equal(d.state,"drive");
      if(i===2 && j===50)assert.ok(Math.abs(d.remainingSec-750)<1);
      types.add(d.type);
      if(d.speech)spoken.push(d.speech);
    }
  }
  assert.ok(types.has("roundabout"));
  assert.equal(spoken.filter(m=>m.includes("80 metres")).length,1);
  assert.equal(spoken.filter(m=>m.includes("Finish reached")).length,1);
  assert.equal(at(geometry[0]).speech,undefined);
  assert.equal(at(geometry[0]).state,"finish");
  assert.equal(at(geometry[0],100).state,"finish");
  assert.equal(at(geometry[0]).remainingSec,0);
  assert.equal(navigationInstructions([legs[0],legs[0]],geometry,"en"),undefined);
  assert.equal(matchesRoad(plan,geometry.slice().reverse(),"en"),false);
  assert.equal(matchesRoad(plan,geometry,"nl"),false);
});

test("continuous guidance: fixed and private sessions enforce ownership, checked geometry and saved progress",async()=>{
  const session={routeId:"route",progressM:100,routeSnapshot:{geometry}};
  const table={findFirst:async({where})=>where.userId==="owner" && where.completedAt===null ? session : null};
  const learning=new LearningService({practiceSession:table,routePoint:{findMany:async()=>points}},
    {evaluate:async()=>driving},{requireAccess:async()=>({route:{}})});
  await assert.rejects(learning.navigation("other","s","en"),/session required/);
  const free=await learning.navigation("owner","s","en");
  assert.equal(free.progressM,100);
  assert.equal(free.instructor,undefined);
  const route={id:"route",centreId:"alken",version:1,verificationStatus:"VERIFIED",verifiedAt:new Date(),reviewedBy:"editor"};
  const tagged=points.map((p,i)=>({...p,category:i===2?"school-zone":"road",features:[],sequence:i+1}));
  session.routeSnapshot.routeFingerprint=coverageFingerprint({...route,points:tagged});
  const paid=new LearningService({practiceSession:table,routePoint:{findMany:async()=>tagged},selfReflection:{
    findFirst:async({where})=>{
      assert.equal(where.userId,"owner");
      assert.equal(where.session.route.centreId,"alken");
      return {instructorFeedback:true,instructorCategories:["speed"]};
    }}},{evaluate:async()=>driving},{requireAccess:async()=>({route,premium:true})});
  const response=await paid.navigation("owner","s","en");
  assert.ok(response.instructor.some(e=>e.kind==="signs"));
  assert.ok(response.instructor.some(e=>e.kind==="school"));
  route.version++;
  assert.equal((await paid.navigation("owner","s","en")).instructor.some(e=>e.kind==="school"),false);
  session.routeSnapshot.geometry=geometry.slice().reverse();
  await assert.rejects(learning.navigation("owner","s","en"),/matching directions/);
  const snapshot=checkedPrivateSnapshot(driving,points,geometry[0]);
  assert.ok(snapshot?.navigation);
  const practice=new PersonalizedPracticeService({hometownSession:table});
  practice.getRoute=async()=>({snapshot:{...snapshot,source:"PRIVATE_ROUTE_E"},focusCodes:["vulnerable"]});
  await assert.rejects(practice.navigation("other","s","en"),/session required/);
  await assert.rejects(practice.rejoin("other","s",{},"en"),/Active private/);
  await assert.rejects(learning.rejoin("other","s",{},"en"),/Active practice/);
  const data=await practice.navigation("owner","s","en");
  assert.equal(data.durationSec,1500);
  assert.ok(data.instructor.some(e=>e.kind==="observe"));
  assert.equal(data.instructor.some(e=>e.kind==="school"),false);
  assert.equal(matchesRoad(data,geometry,"en"),true);
  assert.equal(data.progressM,100);
});

test("continuous guidance: browser voice speaks once per cue, supports mute and cleans up",async t=>{
  const spoken = [], callbacks = [];
  let clock=100000;
  t.mock.method(Date,"now",()=>clock);
  const coachedPlan={...plan,instructor:[{atM:240,kind:"school",priority:5}]};
  let cancelled=0, cursor=0;
  const state=[], effects=[], refs=[];
  const react={
    useState(initial){const i=cursor++; if(!(i in state))state[i]=initial;
      return [state[i],v=>state[i]=typeof v==="function"?v(state[i]):v];},
    useRef(value){const i=cursor++;return refs[i]??={current:value};},
    useCallback(fn){cursor++;return fn;},
    useEffect(fn,deps){const i=cursor++,last=effects[i];
      if(!last||deps.some((v,j)=>last.deps[j]!==v))callbacks.push(()=>{last?.stop?.();effects[i]={deps,stop:fn()};});}
  };
  const win={speechSynthesis:{getVoices:()=>[],cancel:()=>cancelled++,speak:u=>spoken.push(u.text)},
    SpeechSynthesisUtterance:class {constructor(text){this.text=text;}}};
  Object.assign(global,{window:win,document:{hidden:false,addEventListener(){},removeEventListener(){}},
    requestAnimationFrame:()=>1,cancelAnimationFrame(){}});
  t.after(()=>{effects.forEach(e=>e?.stop?.());for(const key of ["window","document","requestAnimationFrame","cancelAnimationFrame"])delete global[key];});
  const {useLiveNavigation}=load("app/routes/LiveNavigation.tsx",{
    react,"../../lib/useLocale":{useCurrentLocale:()=>"en"},
    "../../lib/live-navigation":{createNavigator,matchesRoad,atPracticeStart},"./live-navigation.css":{},
    "../../lib/clientSession":{authFetch:async()=>({ok:true,json:async()=>coachedPlan})}
  });
  function render(){cursor=0;const result=useLiveNavigation(geometry);callbacks.splice(0).forEach(fn=>fn());return result;}
  let ui=render();
  assert.equal(ui.instructorSetup.props.children[0].props.checked,false);
  ui.instructorSetup.props.children[0].props.onChange({target:{checked:true}});
  ui=render();
  ui.prepareVoice();
  ui.changeSession("session");
  render();
  await new Promise(r=>setImmediate(r));
  ui=render();
  assert.equal(ui.setFix({timestamp:Date.now(),coords:{latitude:50,longitude:5,accuracy:4}}),true);
  render();ui=render();
  assert.equal(spoken.filter(m=>m==="Head north").length,1);
  ui=render();
  assert.equal(ui.frameProps["data-expanded"],true);
  assert.equal(ui.frameProps.role,"dialog");
  const coachButton=()=>ui.panel.props.children[0].props.children[2];
  assert.equal(coachButton().props["aria-pressed"],true);
  for(let i=1;i<=12;i++){
    clock+=1000;
    ui.setFix({timestamp:clock,coords:{latitude:50+i*0.0001,longitude:5,accuracy:4,speed:11}});
    render();ui=render();
  }
  assert.equal(spoken.filter(s=>s.includes("School zone")).length,1);
  coachButton().props.onClick();
  ui=render();
  assert.equal(coachButton().props["aria-pressed"],false);
  assert.equal(ui.panel.props.children[0].props.children[1].props["aria-pressed"],true);
  ui.panel.props.children[0].props.children[3].props.onClick();
  ui=render();
  assert.equal(ui.frameProps["data-expanded"],false);
  const button=ui.panel.props.children[0].props.children[1];
  button.props.onClick();
  ui=render();
  assert.equal(ui.panel.props.children[0].props.children[1].props["aria-pressed"],false);
  ui.setFix({timestamp:Date.now()+100,coords:{latitude:51,longitude:5,accuracy:4}});
  render();render();
  assert.equal(spoken.length,3);
  assert.equal(coachButton().props.disabled,true);
  ui.changeSession(null);
  assert.equal(render().panel,null);
  assert.ok(cancelled>=2);
  ui.changeSession("next-drive");
  render();
  await new Promise(r=>setImmediate(r));
  ui=render();
  assert.equal(ui.setFix({timestamp:clock,coords:{latitude:50.0008,longitude:5,accuracy:4}}),false);
  render();ui=render();
  const action=ui.panel.props.children.find(c=>c?.props?.className==="guidance-start");
  assert.equal(action.props.children[0].props.children[0],"Navigate to Start Point");
  assert.equal(ui.setFix({timestamp:clock+10,coords:{latitude:50,longitude:5,accuracy:90}}),false);
  assert.equal(ui.setFix({timestamp:clock+20,coords:{latitude:50,longitude:5,accuracy:5}}),true);
  render();ui=render();
  assert.ok(!ui.panel.props.children.some(c=>c?.props?.className==="guidance-start"));
  ui.changeSession(null);
  render();
});

test("long directions to start defer to Mapbox, permit immediate retry and preserve the routing budget",async t=>{
  const {rejoinDrive}=require("../api/dist/src/learning/rejoin");
  const old=process.env.MAPBOX_DIRECTIONS_TOKEN;
  process.env.MAPBOX_DIRECTIONS_TOKEN="test-only";
  t.after(()=>{if(old===undefined)delete process.env.MAPBOX_DIRECTIONS_TOKEN;else process.env.MAPBOX_DIRECTIONS_TOKEN=old});
  const service=new PersonalizedPracticeService({$transaction:fn=>fn({})});
  service.routingConfigured=()=>true;
  let reserved=0;
  service.reserveRequests=async(_tx,_now,count)=>{reserved+=count};
  const reserve=()=>service.reserveRejoin("owner","start");
  const snap={geometry,points:geometry,distanceM:driving.distanceM};
  const origin=[5,44], line=Array.from({length:36001},(_,i)=>[5,44+i/6000]);
  const steps=[origin,geometry[0]].map((location,i)=>({maneuver:{location,
    type:i?"arrive":"depart",instruction:i?"Arrive":"Head north"}}));
  let requests=0;
  t.mock.method(global,"fetch",async url=>{
    requests++;
    if(requests===1) return {ok:true,json:async()=>({code:"NoRoute"})};
    assert.ok(new URL(url).pathname.endsWith("5,44;5,50"));
    return {ok:true,json:async()=>({code:"Ok",routes:[{duration:28800,geometry:{coordinates:line},legs:[{steps}]}]})};
  });
  const now=Date.now();
  const nav=createNavigator(plan,async({coordinate:[longitude,latitude]},_signal,destination)=>{
    try {
      return await rejoinDrive(snap,0,0,{longitude,latitude,destination,accuracyM:5,recordedAt:new Date(now).toISOString()},"en",reserve);
    } catch(error) {
      if(error.getStatus?.()===422) throw new NoStartRouteError();
      throw error;
    }
  });
  const fix={coordinate:[74.1,32.5],timestamp:now,accuracy:5,heading:null};
  nav.navigateToStart(fix,now);
  await new Promise(r=>setImmediate(r));
  assert.equal(nav.update(fix,now).noStartRoute,true);
  const closer={...fix,coordinate:origin,timestamp:now+1000};
  nav.navigateToStart(closer,now+1000);
  await new Promise(r=>setImmediate(r));
  const view=nav.update(closer,now+1000);
  assert.equal(view.toStart,true);
  assert.ok(view.remainingM>500000);
  assert.ok(Math.abs(view.remainingSec-28800)<0.001);
  assert.equal(requests,2);
  assert.equal(reserved,2);
});

test("directions to start require a tap and switch to practice once at the meeting point",async t=>{
  const {rejoinDrive}=require("../api/dist/src/learning/rejoin");
  const {trackProgress}=require("../api/dist/src/learning/practice-progress");
  const snap={geometry,points:geometry,distanceM:driving.distanceM};
  const origin=[5.001,50.0006], crossing=[5,50.0006], approach=[origin,crossing,geometry[0]];
  const fix={latitude:origin[1],longitude:origin[0],accuracyM:5,recordedAt:new Date().toISOString(),destination:"start"};
  const old=process.env.MAPBOX_DIRECTIONS_TOKEN;
  process.env.MAPBOX_DIRECTIONS_TOKEN="test-only";
  t.after(()=>{if(old===undefined)delete process.env.MAPBOX_DIRECTIONS_TOKEN;else process.env.MAPBOX_DIRECTIONS_TOKEN=old});
  let requests=0, reservations=0;
  const reserve=async()=>{reservations++};
  t.mock.method(global,"fetch",async url=>{
    requests++;
    const u=new URL(url);
    assert.ok(u.pathname.endsWith(origin.join(",")+";"+geometry[0].join(",")));
    assert.equal(u.searchParams.has("bearings"),false);
    const steps=approach.map((location,i)=>({maneuver:{location,type:["depart","turn","arrive"][i],
      instruction:["Head west","Turn south","Arrive"][i]}}));
    return {ok:true,json:async()=>({code:"Ok",routes:[{duration:35,geometry:{coordinates:approach},legs:[{steps}]}]})};
  });
  for(const [progress,visited,bad] of [[0,1,fix],[100,1,fix],[0,0,{...fix,accuracyM:75}],[0,0,{...fix,recordedAt:new Date(0).toISOString()}]]){
    await assert.rejects(rejoinDrive(snap,progress,visited,bad,"en",reserve),/recent position/);
  }
  assert.equal(trackProgress(snap,0,0,crossing,4,60).reason,"AWAITING_START");
  assert.equal(trackProgress(snap,0,0,geometry[0],4,60).visited,1);
  let clock=100000;
  const sample=(coordinate,accuracy=4)=>({coordinate,accuracy,timestamp:clock,heading:null});
  const nav=createNavigator({...plan,durationSec:1500},async(_,signal,destination)=>{
    assert.equal(destination,"start");
    return rejoinDrive(snap,0,0,fix,"en",reserve);
  });
  assert.equal(nav.update(sample(origin),clock).state,"start");
  nav.navigateToStart(sample(origin,80),clock);
  assert.equal(reservations,0);
  nav.navigateToStart(sample(origin),clock);
  nav.navigateToStart(sample(origin),clock);
  assert.ok(nav.update(sample(origin),clock).rerouting);
  await new Promise(r=>setImmediate(r));
  assert.equal(requests,1);
  assert.equal(reservations,1);
  const first=nav.update(sample(origin),clock);
  assert.equal(first.speech,"Head west");
  assert.equal(first.remainingSec,35);
  assert.deepEqual(first.detour,approach);
  clock+=4000;
  assert.ok(nav.update(sample(crossing),clock).toStart);
  clock+=1000;
  assert.equal(nav.update(sample(geometry[0],80),clock).state,"weak");
  clock+=3000;
  const handoff=nav.update({...sample(geometry[0]),heading:180},clock);
  assert.equal(handoff.state,"drive");
  assert.equal(handoff.detour,undefined);
  assert.equal(handoff.remainingSec,1500);
  assert.match(handoff.speech,/Start point reached.*Head north/);
  assert.equal(nav.update(sample(geometry[0]),clock).speech,undefined);
  const denied=createNavigator(plan,async()=>{throw Error("No allowance")});
  denied.navigateToStart(sample(origin),clock);
  await new Promise(r=>setImmediate(r));
  assert.equal(denied.update(sample(origin),clock).startError,true);
  const cancelled=createNavigator(plan,async(_,signal)=>{await new Promise(resolve=>signal.addEventListener("abort",resolve));throw Error("Cancelled")});
  cancelled.navigateToStart(sample(origin),clock);
  cancelled.cancel();
  assert.equal(cancelled.update(sample(origin),clock).toStart,undefined);
});

test("automatic reroute: sustained deviation, timed return, cancellation and original route recovery",async t=>{
  const {rejoinDrive,returnTarget}=require("../api/dist/src/learning/rejoin");
  const snap={geometry,points:geometry,distanceM:driving.distanceM};
  const {target,offset}=returnTarget(snap,50,1);
  assert.equal(offset,105);
  assert.equal(returnTarget(snap,0,0),undefined);
  const origin=[5.0016,50.00045], onRoute=[5,50.00045];
  const line=[origin,onRoute,target];
  const saved=process.env.MAPBOX_DIRECTIONS_TOKEN;
  process.env.MAPBOX_DIRECTIONS_TOKEN="synthetic";
  t.after(()=>{if(saved===undefined)delete process.env.MAPBOX_DIRECTIONS_TOKEN;else process.env.MAPBOX_DIRECTIONS_TOKEN=saved;});
  let reserved=0, calls=0;
  t.mock.method(global,"fetch",async url=>{
    const u=new URL(url);
    assert.equal(u.searchParams.get("waypoints"),"0;1");
    assert.equal(u.searchParams.get("language"),"en");
    assert.ok(u.pathname.endsWith(origin.join(",")+";"+target.join(",")));
    const steps=line.map((location,i)=>({duration:[15,10,0][i],
      maneuver:{location,type:["depart","turn","arrive"][i],instruction:["Head west","Turn right","Arrive"][i]},
      voiceInstructions:[{distanceAlongGeometry:25,announcement:"You will arrive at the destination"}]}));
    return {ok:true,json:async()=>({code:"Ok",routes:[{duration:25,geometry:{coordinates:line},legs:[{steps}]}]})};
  });
  const fix={latitude:origin[1],longitude:origin[0],accuracyM:5,recordedAt:new Date().toISOString()};
  const reserve=async()=>{reserved++};
  await assert.rejects(rejoinDrive(snap,50,1,{...fix,recordedAt:new Date(0).toISOString()},"en",reserve),/recent position/);
  assert.equal(reserved,0);
  const detour=await rejoinDrive(snap,50,1,fix,"en",reserve);
  assert.equal(reserved,1);
  assert.equal(detour.rejoinM,105);
  assert.equal(detour.navigation.steps.flatMap(s=>s.cues).length,0);
  const timed={...plan,progressM:50,durationSec:1500,navigation:{...navigation,
    steps:navigation.steps.map((s,i)=>({...s,durationSec:[600,300,300,300,0][i]}))}};
  const nav=createNavigator({...timed,instructor:[{atM:165,kind:"school",priority:5}]},async()=>{calls++;return detour;});
  let now=100000;
  const sample=(coordinate,sec=1,accuracy=5)=>{now+=sec*1000;return nav.update({timestamp:now,coordinate,accuracy,heading:null},now,true)};
  const initial=sample(onRoute);
  assert.ok(initial.remainingSec>1440 && initial.remainingSec<1450);
  sample(origin);sample(origin,2);sample(origin,3,50);
  sample(onRoute);
  assert.equal(calls,0);
  sample(origin);sample(origin,2);
  assert.equal(sample(origin,3).rerouting,true);
  await new Promise(r=>setImmediate(r));
  const back=sample(origin);
  assert.deepEqual(back.detour,line);
  assert.equal(back.reminder,undefined);
  assert.equal(back.state,"drive");
  assert.ok(back.remainingM>initial.remainingM+50);
  assert.ok(Math.abs(back.remainingSec-(1525-600*105/navigation.steps[1].alongM))<1);
  const resumed=sample(target);
  assert.equal(resumed.state,"drive");
  assert.equal(resumed.detour,undefined);
  assert.ok(resumed.remainingM<initial.remainingM);
  sample(origin);sample(origin,2);sample(origin,3);
  assert.equal(calls,1);
  let signal;
  const cancel=createNavigator(timed,async(_,s)=>{signal=s;return detour;});
  for(const n of [1,3,6])cancel.update({timestamp:now+n*1000,coordinate:origin,accuracy:5,heading:null},now+n*1000);
  cancel.weak();
  assert.ok(signal.aborted);
});
