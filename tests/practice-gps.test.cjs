const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const ts=require('typescript');
const React=require('react');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree&&typeof tree==='object'?[tree,...nodes(tree.props?.children)]:[];
const text=tree=>Array.isArray(tree)?tree.map(text).join(''):tree&&typeof tree==='object'?text(tree.props?.children):typeof tree==='string'||typeof tree==='number'?String(tree):'';
const locationFile=path.resolve(__dirname,'../lib/practice-location.ts'),locationModule=new Module(locationFile,module);
locationModule._compile(ts.transpileModule(fs.readFileSync(locationFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,locationFile);
function harness(options={}){
 const states=[],refs=[],calls=[],watches=[],cleared=[],tracking=[],positions=[],navigation=[];let cursor=0,refCursor=0,effects=[];
 const Dialog=()=>null;
 const oldWindow=global.window,oldNavigator=Object.getOwnPropertyDescriptor(global,'navigator'),oldFetch=global.fetch;
 global.window={location:{search:''},sessionStorage:{getItem:()=> options.signedOut?null:'fixture-token'},localStorage:{getItem:()=> 'en'},addEventListener(){},removeEventListener(){}};
 global.fetch=async()=>({ok:true,json:async()=>[]});
 Object.defineProperty(global,'navigator',{configurable:true,value:{geolocation:{watchPosition:(ok,error)=>{watches.push({ok,error});return watches.length;},clearWatch:id=>cleared.push(id)}}});
 const filename=path.resolve(__dirname,'../app/routes/PracticeControls.tsx'),loaded=new Module(filename,module);loaded.paths=module.paths;
 const mocks={
  '../../lib/practice-location':locationModule.exports,
  react:{...React,useEffect:fn=>effects.push(fn),useRef:initial=>{const i=refCursor++;return refs[i]??=( {current:initial} );},useState:initial=>{const i=cursor++;if(!(i in states))states[i]=initial;return [states[i],value=>states[i]=typeof value==='function'?value(states[i]):value];}},
  'next/navigation':{useRouter:()=>({push:()=>{}})},
  'next/link':{__esModule:true,default:props=>React.createElement('a',props)},
  '../practice/SmartReport':{__esModule:true,default:()=>null},
  '../practice/RouteReflection':{__esModule:true,default:()=>null},
  './DrivePreparation':{__esModule:true,default:()=>null},
  '../../lib/clientSession':{authFetch:async(url,init)=>{calls.push({url,options:init});return {ok:true,json:async()=>url.endsWith('/me/practice-sessions')?(options.resumeSessions??[]):url.endsWith('/track')?{completionPct:23}:{id:'test-session',routeId:'route-a',completionPct:0}};}},
  '../../lib/i18n':{isLocale:()=>true},
  '../../lib/useLocale':{useSiteCopy:()=>({route:{startPractice:'Start practice',completePractice:'Complete practice',enableGps:'Enable optional GPS tracking',stopGps:'Stop GPS tracking',gpsEnabled:'GPS tracking enabled',locationUnsupported:'GPS not supported'}})},
  '../../lib/route-progression':{confirmedRouteCompletion:()=>false},
  './NextRoutePrompt':{__esModule:true,default:()=>null},'./GoogleMapsLinks':{__esModule:true,default:()=>null},'./GpsConsentDialog':{__esModule:true,default:Dialog},
 };
 loaded.require=id=>mocks[id]??require(id);
 loaded._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);
 let tree;
 function render(){cursor=0;refCursor=0;effects=[];tree=loaded.exports.default({routeLabel:'Route A',nextRoute:null,centreSlug:'alken',paidCentreAccess:false,practiceReady:options.practiceReady!==false,routeId:'route-a',routeSlug:'alken-a',onNavigation:id=>navigation.push(id),onPositionUpdate:p=>positions.push(p),onTrackingChange:v=>tracking.push(v)});return tree;}
 render();
 return {navigation,calls,watches,cleared,tracking,positions,render,runEffects:()=>effects.forEach(fn=>fn()),dialog:()=>nodes(tree).find(n=>n.type===Dialog).props,button:label=>nodes(tree).find(n=>n.type==='button'&&text(n).includes(label)),text:()=>text(tree),progress:()=>nodes(tree).find(n=>n.type==='progress')?.props.value??0,restore:()=>{global.window=oldWindow;global.fetch=oldFetch;if(oldNavigator)Object.defineProperty(global,'navigator',oldNavigator);else delete global.navigator;}};
}
test('Start opens consent first; cancel performs no session or location request',()=>{
 const h=harness();try{h.button('Start practice').props.onClick();h.render();assert.equal(h.dialog().open,true);assert.equal(h.calls.length,0);assert.equal(h.watches.length,0);h.dialog().onClose();h.render();assert.equal(h.dialog().open,false);assert.equal(h.calls.length,0);}finally{h.restore();}
});

test('retry after denied GPS asks for consent again and resumes the same session',async()=>{
 const h=harness();
 try{
  h.button('Start practice').props.onClick();h.render();h.dialog().onEnable();await flush();h.render();
  h.watches[0].error({code:1});h.render();
  assert.match(h.text(),/Location permission denied/);
  assert.equal(h.navigation.at(-1),null);
  h.button('Enable optional GPS tracking').props.onClick();h.render();
  assert.equal(h.dialog().open,true);
  assert.equal(h.watches.length,1);
  h.dialog().onEnable();h.render();
  assert.equal(h.calls.length,1);
  h.watches[1].ok({timestamp:Date.now(),coords:{latitude:50,longitude:5,accuracy:8,speed:0}});
  await flush();h.render();
  assert.match(h.text(),/GPS · Live/);
  assert.equal(h.navigation.at(-1),"test-session");
  assert.equal(h.progress(),23);
  assert.equal(h.calls.at(-1).url,'/api/v1/practice-sessions/test-session/track');
 }finally{h.restore();}
});
test('continue without GPS starts practice without requesting or collecting location',async()=>{
 const h=harness();try{h.button('Start practice').props.onClick();h.render();h.dialog().onWithoutGps();await flush();h.render();assert.equal(h.calls.length,1);assert.equal(h.watches.length,0);assert.equal(h.progress(),0);assert.match(h.text(),/No location points are being collected/);}finally{h.restore();}
});
test('GPS becomes live only after a real position; stopped callbacks cannot upload data',async()=>{
 const h=harness();try{
  h.button('Start practice').props.onClick();h.render();h.dialog().onEnable();await flush();h.render();
  assert.equal(h.watches.length,1);assert.equal(h.tracking.length,0);assert.match(h.text(),/Waiting for location permission/);assert.doesNotMatch(h.text(),/GPS tracking enabled/);
  const position={timestamp:Date.now(),coords:{latitude:50,longitude:5,accuracy:8,speed:null}};
  h.watches[0].ok(position);await flush();h.render();assert.equal(h.positions.length,1);assert.equal(h.tracking.at(-1),true);assert.equal(h.progress(),23);
  h.button('Stop GPS tracking').props.onClick();h.render();const before=h.calls.length;h.watches[0].ok(position);await flush();assert.equal(h.calls.length,before);assert.equal(h.tracking.at(-1),false);assert.equal(h.cleared.length,1);
 }finally{h.restore();}
});

test('weak, stale and impossible GPS never move the practice map or claim a reliable live fix',async()=>{
 const h=harness();try{
  h.button('Start practice').props.onClick();h.render();h.dialog().onEnable();await flush();h.render();
  for(const position of [
   {timestamp:Date.now(),coords:{latitude:50,longitude:5,accuracy:1200,speed:null}},
   {timestamp:Date.now()-60000,coords:{latitude:50,longitude:5,accuracy:8,speed:null}},
  ]) {h.watches[0].ok(position);await flush();h.render();assert.equal(h.positions.length,0);assert.match(h.text(),/GPS · Weak/);assert.doesNotMatch(h.text(),/GPS · Live/);}
  const before=h.calls.length;h.watches[0].ok({timestamp:Date.now(),coords:{latitude:95,longitude:5,accuracy:8,speed:null}});await flush();h.render();assert.equal(h.calls.length,before);assert.match(h.text(),/Invalid GPS position/);
  h.watches[0].ok({timestamp:Date.now(),coords:{latitude:50,longitude:5,accuracy:8,speed:null}});await flush();h.render();assert.equal(h.positions.length,1);assert.match(h.text(),/GPS · Live/);
 }finally{h.restore();}
});

test('an active recording gives a navigation next step, and ending without driving never claims completion',async()=>{
 const h=harness();try{
  h.button('Start practice').props.onClick();h.render();h.dialog().onWithoutGps();await flush();h.render();
  assert.match(h.text(),/Step 2 of 3/);assert.match(h.text(),/Follow your route/);assert.match(h.text(),/Open Google Maps and tap Start/);assert.match(h.text(),/Browser GPS may pause/);
  assert.equal(h.button('Complete practice'),undefined);
  h.button('End practice').props.onClick();await flush();h.render();assert.match(h.text(),/Step 3 of 3/);assert.match(h.text(),/full route has not been followed/);assert.equal(h.progress(),0);
 }finally{h.restore();}
});
for(const [code,expected] of [[1,/Location permission denied/],[2,/location is unavailable/],[3,/GPS request timed out/]])test(`GPS error ${code} has its own message and stops tracking`,async()=>{
 const h=harness();try{h.button('Start practice').props.onClick();h.render();h.dialog().onEnable();await flush();h.watches[0].error({code});h.render();assert.match(h.text(),expected);assert.equal(h.tracking.at(-1),false);assert.equal(h.progress(),0);assert.equal(h.positions.length,0);}finally{h.restore();}
});

test('returning from navigation restores only the current route active session, with GPS off',async()=>{
 const h=harness({resumeSessions:[{id:'other',routeId:'route-b',completedAt:null,completionPct:60},{id:'ended',routeId:'route-a',completedAt:'2026-12-18',completionPct:100},{id:'active',routeId:'route-a',completedAt:null,completionPct:18,recordingEligible:true}]});try{
  h.runEffects();await flush();h.render();assert.match(h.text(),/active practice session has been restored/);assert.equal(h.progress(),18);assert.equal(h.watches.length,0);assert.match(h.text(),/GPS · Off/);assert.ok(h.button('End practice'));
 }finally{h.restore();}
});

test('locked and signed-out pages cannot restore a session or request GPS',async()=>{
 for(const option of [{signedOut:true},{practiceReady:false}]){const h=harness(option);try{h.runEffects();await flush();h.render();assert.equal(h.calls.length,0);assert.equal(h.watches.length,0);assert.equal(h.progress(),0);}finally{h.restore();}}
});

test('legacy and unknown recording eligibility keep the standard Start flow available',async()=>{
 for(const recordingEligible of [false,undefined]){const h=harness({resumeSessions:[{id:'legacy',routeId:'route-a',completedAt:null,completionPct:18,recordingEligible}]});try{
  h.runEffects();await flush();h.render();assert.equal(h.button('End practice'),undefined);assert.ok(h.button('Start practice'));assert.equal(h.watches.length,0);
  h.button('Start practice').props.onClick();h.render();h.dialog().onWithoutGps();await flush();h.render();assert.equal(h.calls.at(-1).url,'/api/v1/practice-sessions');assert.equal(h.progress(),0);
 }finally{h.restore();}}
});

test('a late restore response cannot overwrite a session just started by the user',async()=>{
 let resolve;const pending=new Promise(r=>resolve=r),h=harness({resumeSessions:pending});try{
  h.runEffects();await flush();h.button('Start practice').props.onClick();h.render();h.dialog().onWithoutGps();await flush();h.render();
  resolve([{id:'stale-session',routeId:'route-a',completedAt:null,completionPct:77,recordingEligible:true}]);await flush();h.render();assert.equal(h.progress(),0);assert.doesNotMatch(h.text(),/active practice session has been restored/);
  h.button('End practice').props.onClick();await flush();assert.equal(h.calls.at(-1).url,'/api/v1/practice-sessions/test-session');
 }finally{h.restore();}
});

test('first screen offers directions and practice without an intermediate setup step',()=>{
 const h=harness();
 try {
  const tree=h.render();
  assert.match(h.text(),/Step 1 of 3.*Get to the start point/);
  assert.doesNotMatch(h.text(),/Prepare to drive|I’m at the start/);
  assert.deepEqual(nodes(tree).filter(n=>n.props?.mode).map(n=>n.props.mode),['start','drive']);
  assert.ok(h.button('Start practice'));
  assert.equal(h.button('End practice'),undefined);
  assert.equal(h.calls.length,0);
  assert.equal(h.watches.length,0);
 }finally{h.restore();}
});

test('preparation voice reminder stays outside the closed checklist with existing plan access',()=>{
 const {renderToStaticMarkup}=require('react-dom/server');
 const filename=path.resolve(__dirname,'../app/routes/DrivePreparation.tsx');
 for(const locale of ['en','nl']){
  const loaded=new Module(filename,module);
  loaded.require=id=>id==='../../lib/useLocale'?{useCurrentLocale:()=>locale}:require(id);
  loaded._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);
  const render=(paid,active=false)=>renderToStaticMarkup(React.createElement(loaded.exports.default,{paid,active,feedback:null},'Coach tips'));
  const html=render(true);
  const label=locale==='en'?'Play preparation reminder ♪':'Luister naar de voorbereiding ♪';
  assert.ok(html.split('<details')[0].includes(label));
  assert.doesNotMatch(html,/<details[^>]* open/);
  assert.equal(html.match(/type="checkbox"/g).length,4);
  assert.match(html,/<details.*Coach tips<\/details>/);
  assert.ok(!render(false).includes(label));
  assert.ok(!render(true,true).includes(label));
 }
});
