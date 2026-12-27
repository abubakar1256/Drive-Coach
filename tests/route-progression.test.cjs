const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
function load(file, mocks = {}) {
  const filename = path.resolve(__dirname, '..', file), result = new Module(filename, module);
  result.paths = module.paths;
  result.require = id => mocks[id] ?? require(id);
  result._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
  return result.exports;
}
const helpers = load('lib/route-progression.ts');
const steps = ['A', 'B', 'C', 'D'].map((letter, i) => ({ slug: `alken-${letter.toLowerCase()}`, label: `Route ${letter}`, isFree: i === 0 }));
test('all published routes progress in catalogue order, never wrap or cross centres', () => {
  for (let i = 0; i < steps.length; i++) assert.deepEqual(helpers.routeProgression(steps, steps[i].slug), { current: steps[i], next: steps[i + 1] ?? null });
  assert.deepEqual(helpers.routeProgression(steps, 'another-centre-a'), {current: null, next: null});
  assert.deepEqual(helpers.routeProgression([], 'unknown'), {current: null, next: null});
});
test('only backend COMPLETED counts; ended/forged percentage/unknown does not', () => {
  for (const value of [null, {}, {completionKind: 'ENDED'}, {completionPct: 100}, {completionKind: 'ENDED_EARLY'}]) assert.equal(helpers.confirmedRouteCompletion(value), false);
  assert.equal(helpers.confirmedRouteCompletion({completionKind: 'COMPLETED'}), true);
});
test('Free and Basic at another centre must buy; eligible Basic/Premium may open next', () => {
  assert.deepEqual(helpers.nextRouteAction(steps[1], 'alken', false), {unlocked: false, href: '/#pricing'});
  assert.deepEqual(helpers.nextRouteAction(steps[1], 'alken', true), {unlocked: true, href: '/routes/alken-b'});
});
function prompt(paidCentreAccess, completed = true, nextRoute = steps[1]) {
  const component = load('app/routes/NextRoutePrompt.tsx', {
    '../../lib/useLocale': {useCurrentLocale: () => 'en'},
    '../../lib/route-progression': helpers,
    'next/link': {__esModule: true, default: props => React.createElement('a', props)},
  }).default;
  return renderToStaticMarkup(React.createElement(component, {routeLabel: 'Route A', nextRoute, centreSlug: 'alken', paidCentreAccess, completed}));
}
test('completed free route explicitly offers purchase, never a link to locked B', () => {
  const html = prompt(false);
  assert.match(html, /Route A · Completed/); assert.match(html, /Route B is locked/);
  assert.match(html, /Buy a plan to unlock Route B/); assert.match(html, /href="\/#pricing"/);
  assert.doesNotMatch(html, /href="\/routes\/alken-b"/);
});
test('eligible next route opens only its own slug; completion is not claimed before confirmed', () => {
  assert.match(prompt(true), /href="\/routes\/alken-b"/);
  assert.match(prompt(true), /safely parked/);
  assert.doesNotMatch(prompt(false, false), /Completed/);
  assert.match(prompt(true, true, null), /Route E/);
  assert.doesNotMatch(prompt(true, true, null), /href="\/routes/);
});
test('Last fixed route leads to Route E at each catalogue size, even with extras',()=>{
  const component = load('app/routes/NextRoutePrompt.tsx', {
    '../../lib/useLocale': {useCurrentLocale: () => 'nl'},
    '../../lib/route-progression': helpers,
    'next/link': {__esModule: true, default: props => React.createElement('a', props)},
  }).default;
  for(const letter of 'ABCD'){
    const nextRoute=letter==='D'?{slug:'other',label:'Extra 1'}:null;
    const html=renderToStaticMarkup(React.createElement(component,{routeLabel:'Route '+letter,centreSlug:'alken',paidCentreAccess:true,completed:true,nextRoute}));
    assert.ok(html.includes('Route '+letter+' voltooid'));assert.match(html,/zelfreflectie/);
    assert.match(html,/href="\/centres\/alken#route-e"/);assert.doesNotMatch(html,/routes\/other/);
  }
});
test('Route E reflects each catalogue size and only offers generation after saving',()=>{
  function render({total=4,paid=true,complete=true,reviewed=false,latestId=null,configured=true,locale='en',wait=null,progress,automatic=true}={}){
    let i=0;
    const state=[{progress,automatic,wait,complete,reviewed,latestId,configured,steps:steps.slice(0,total).map((s,j)=>({...s,letter:'ABCD'[j],sessionId:'drive-'+j,reflected:reviewed,done:complete||j<3,skills:['roundabouts']})),extra:[],focus:['roundabouts'],pointCount:32},'', ['roundabouts'],true,!reviewed,false,0,wait?.remainingMs??0,0];
    const component=load('app/centres/RouteEPanel.tsx',{
      '../../lib/point-skills':load('lib/point-skills.ts'),
      react:{...React,useEffect:()=>{},useState:v=>[state[i++]??v,()=>{}],useRef:current=>({current})},
      '../../lib/clientSession':{},'./route-e.css':{},'../../lib/useLocale':{useCurrentLocale:()=>locale},
      'next/link':{__esModule:true,default:props=>React.createElement('a',props)}
    }).default;
    return renderToStaticMarkup(React.createElement(component,{slug:'alken',routeCount:total,paid,checking:false}));
  }
  for(const total of [1,2,3,4]){
    const html=render({total,complete:false});
    assert.ok(html.includes('0/'+total+' reflection'));
    assert.ok(html.includes(total===1?'Finish Route A':'Finish A–'+'ABCD'[total-1]));
    assert.doesNotMatch(html,/Create Route E/);
  }
  assert.match(render({paid:false}),/Choose Basic/);
  assert.match(render({complete:false}), /<details id="route-e".*Personalized.*0\/4 reflections/);
  assert.doesNotMatch(render({complete:false}),/Save reflection|Create Route E/);
  assert.match(render(),/Add self-reflection/);assert.match(render(),/drive-0#route-reflection/);
  assert.doesNotMatch(render(),/Continue at point/);
  assert.doesNotMatch(render(),/Save reflection|Create Route E/);
  assert.match(render({reviewed:true}),/Create Route E/);
  const waiting=render({reviewed:true,latestId:'saved',wait:{reason:'cooldown',remainingMs:61000}});
  assert.match(waiting,/1:01/);
  assert.match(waiting,/href="\/hometown\/saved"/);
  assert.match(waiting,/<button class="button" disabled=""/);
  assert.doesNotMatch(render({reviewed:true}),/<button class="button" disabled/);
  assert.doesNotMatch(render({reviewed:true,configured:false}),/Create Route E/);
  const progress={suggested:['lanes'],skills:[
    {code:'lanes',baseline:1,repeated:2,supported:1,better:0,improved:false},
    {code:'priority',baseline:1,repeated:0,supported:0,better:2,improved:true}],
    history:[{date:'2026-10-01T10:00:00Z',completed:true,needs:['lanes'],better:['priority']}]};
  const personal=render({reviewed:true,progress,automatic:false});
  assert.match(personal,/My improvement history/);
  assert.match(personal,/Reported improvement/);
  assert.match(personal,/Resume automatic recommendations/);
  assert.doesNotMatch(render({reviewed:false,progress}),/My improvement history/);
  const nl=render({reviewed:true,latestId:'saved',locale:'nl',progress});
  assert.match(nl,/Mijn voortgang/);
  assert.match(nl,/Rijstrookkeuze/);
  assert.match(nl,/Andere Route E maken/);assert.match(nl,/\/hometown\/saved/);assert.match(nl,/Rotondes/);
});
test('parked review saves exactly one visited point before advancing, resets answers and keeps failures retryable',async()=>{
  const q={id:'s',centre:'alken',paid:true,total:25,visited:2,answers:[],next:{number:1,title:'Start'}};
  const state=[q,false,null,[],false,false,0,null,false];
  const calls=[];let i=0,fail=true;
  const renderPoint=load('app/practice/PointReflection.tsx',{
    react:{...React,useEffect:()=>{},useRef:current=>({current}),useState:value=>{
      const k=i++;return [state[k],v=>state[k]=typeof v==='function'?v(state[k]):v];
    }},
    './point-reflection.css':{},'../../lib/point-skills':load('lib/point-skills.ts'),
    '../../lib/localizeContent':load('lib/localizeContent.ts'),'../../lib/useLocale':{useCurrentLocale:()=>'en'},
    'next/link':{__esModule:true,default:props=>React.createElement('a',props)},
    '../../lib/clientSession':{authFetch:async(url,init)=>{
      const data=JSON.parse(init.body);calls.push({url,data});
      return {ok:!fail,json:async()=>({...q,answers:[data],next:{number:2,title:'Road waypoint 2'}})};
    }}
  }).default;
  function nodes(v){return Array.isArray(v)?v.flatMap(nodes):v&&typeof v==='object'?[v,...nodes(v.props?.children)]:[];}
  function render(){i=0;return nodes(renderPoint({sessionId:'s'}));}
  const button=text=>render().find(n=>n.type==='button'&&JSON.stringify(n.props.children).includes(text));
  assert.equal(button('Went well'),undefined);
  render().find(n=>n.type==='input').props.onChange({target:{checked:true}});
  button('Needs practice').props.onClick();
  assert.ok(button('Submit & next').props.disabled);
  button('Lane choice').props.onClick();
  const submit=async()=>{button('Submit & next').props.onClick();await new Promise(resolve=>setImmediate(resolve));};
  await submit();assert.equal(state[0].next.number,1);
  fail=false;await submit();assert.equal(state[0].next.number,2);
  assert.deepEqual(calls[1],{url:'/api/v1/practice-sessions/s/points',data:{number:1,rating:'practice',skills:['lanes'],parked:true}});
  assert.equal(state[2],null);assert.deepEqual(state[3],[]);
  assert.ok(button('Submit reflection').props.disabled);
});
test('the Google directions action belongs to the selected route', () => {
  const utils = load('lib/route-utils.ts');
  const component = load('app/routes/GoogleMapsLinks.tsx', {'../../lib/useLocale': {useCurrentLocale: () => 'en'}}).default;
  const links = utils.routeNavigationLinks([{latitude: 50, longitude: 5}, {latitude: 50.05, longitude: 5.01}]);
  const html = renderToStaticMarkup(React.createElement(component, {links, routeLabel: 'Route A'}));
  assert.match(html, /<strong>Route A<\/strong>/);
  assert.match(html, /destination=50.05%2C5.01/);
  assert.doesNotMatch(html, /Route B/);
});
test('start options and driving directions never appear together in the guided panels', () => {
  const links = load('lib/route-utils.ts').routeNavigationLinks([{latitude: 50, longitude: 5}, {latitude: 50.05, longitude: 5.01}]);
  for (const language of ['en', 'nl']) {
    const component = load('app/routes/GoogleMapsLinks.tsx', {'../../lib/useLocale': {useCurrentLocale: () => language}}).default;
    const render = mode => renderToStaticMarkup(React.createElement(component, {links, mode}));
    const start = render('start'), drive = render('drive');
    assert.match(start, /Waze/);
    assert.match(start, /Google Maps/);
    assert.doesNotMatch(start, /destination=50.05%2C5.01/);
    assert.match(drive, /destination=50.05%2C5.01/);
    assert.match(drive, language === 'nl' ? /Routebeschrijving/ : /Get directions/);
    assert.doesNotMatch(drive, /Waze/);
    assert.equal(drive.match(/<a /g).length, 1);
  }
});
test('Preview help uses phone origin but preserves the selected stops and finish in both languages', () => {
  const utils=load('lib/route-utils.ts');
  const start={latitude:50.88599,longitude:5.298273};
  const links=utils.routeNavigationLinks([start,{latitude:50.91,longitude:5.32},{latitude:50.86,longitude:5.34},start]);
  for (const locale of ['en','nl']) {
    const component=load('app/routes/GoogleMapsLinks.tsx',{'../../lib/useLocale':{useCurrentLocale:()=>locale}}).default;
    const html=renderToStaticMarkup(React.createElement(component,{links,mode:'drive',previewHelp:true}));
    assert.match(html,locale==='nl'?/Zie je alleen Voorbeeld.*Opnieuw vanaf mijn locatie/:/Only seeing Preview.*Retry from my location/);
    const urls=[...html.matchAll(/href="([^"]+)"/g)].map(m=>m[1].replaceAll('&amp;','&'));
    const retry=new URL(links.googleUrl);
    retry.searchParams.delete('origin');
    assert.deepEqual(urls,[links.googleUrl,retry.href,links.googleStartUrl]);
  }
});
test('route conversion never combines centre fallback routes or stale geometry', () => {
  const {routeToCentre} = load('lib/api.ts', {'./data': {}, './clientSession': {}});
  const fallback = {routeCoordinates: [[99, 99]], roadGeometry: [[99, 99]], routePoints: [{title: 'other route'}]};
  const route = slug => ({slug, centre: {slug: 'alken', _count: {routes: 4}}, points: [{id: slug, sequence: 1, longitude: slug === 'a' ? 5 : 6, latitude: 50}], driving: {coordinates: [[slug === 'a' ? 5 : 6, 50]]}});
  const a = routeToCentre(route('a'), fallback), b = routeToCentre(route('b'), a);
  assert.deepEqual(a.roadGeometry, [[5, 50]]); assert.deepEqual(b.roadGeometry, [[6, 50]]);
  assert.deepEqual(b.routeCoordinates, [[6, 50]]); assert.equal(b.routePoints[0].id, 'b');
});

test('actual practice handlers retain confirmed next-step after reflection, but never on partial ends', async () => {
  const previousWindow = global.window;
  global.window = {sessionStorage: {getItem: () => 'test-token'}};
  try {
    for (const kind of ['COMPLETED', 'ENDED']) {
      const states = []; let cursor = 0;
      const promptComponent = () => null, reflectionComponent = () => null;
      const component = load('app/routes/PracticeControls.tsx', {
        'react': {...React, useEffect: () => {}, useRef: () => ({current: null}), useState: initial => {
          const i = cursor++;
          if (!(i in states)) states[i] = i === 3 ? 'fixture-session' : initial;
          return [states[i], value => {states[i] = typeof value === 'function' ? value(states[i]) : value;}];
        }},
        'next/navigation': {useRouter: () => ({push: () => {}})},
        '../../lib/clientSession': {authFetch: async () => ({ok: true, json: async () => ({completionKind: kind, completionPct: kind === 'COMPLETED' ? 100 : 40})})},
        '../../lib/i18n': {isLocale: () => true},
        '../../lib/useLocale': {useSiteCopy: () => ({route: {completePractice: 'End practice', finishError: 'Error'}})},
        '../../lib/practice-location': load('lib/practice-location.ts'),
        '../../lib/route-progression': helpers,
        './GoogleMapsLinks': {__esModule: true, default: () => null},
        './GpsConsentDialog': {__esModule: true, default: () => null},
        '../practice/SmartReport':{__esModule:true,default:()=>null},
        '../practice/RouteReflection':{__esModule:true,default:reflectionComponent},
        './DrivePreparation': {__esModule: true, default: () => null},
        'next/link': {__esModule: true, default: props => React.createElement('a', props)},
        './NextRoutePrompt': {__esModule: true, default: promptComponent},
      }).default;
      function render() {cursor = 0; return component({routeLabel: 'Route A', nextRoute: steps[1], centreSlug: 'alken', paidCentreAccess: false, routeId: 'a', routeSlug: 'alken-a', practiceReady: true});}
      function nodes(tree) {return Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...nodes(tree.props?.children)] : [];}
      const end = nodes(render()).find(node => node.type === 'button' && Array.isArray(node.props.children) && node.props.children[0] === 'End practice');
      await end.props.onClick();
      // Click handlers deliberately launch an async task; flush its response parsing.
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(nodes(render()).some(node=>node.type===promptComponent),false);
      const forms=nodes(render()).filter(node=>node.type===reflectionComponent);
      assert.equal(forms.length,kind==='COMPLETED'?1:0);
      if(kind==='COMPLETED'){
        forms[0].props.onSaved();
        assert.equal(nodes(render()).find(node=>node.type===promptComponent).props.completed,true);
      }
    }
  } finally {global.window = previousWindow;}
});

test('final fixed-route reflection saves once, rechecks progress and generates E with consent',async()=>{
  const prior=global.window;
  global.window={addEventListener(){},removeEventListener(){}};
  try {
    for (const [total,done] of [[1,0],[2,1],[3,2],[4,2],[4,3]]) {
      const last=total-1;
      let cursor=0, effect, stored=false, generated=0, submitted=0;
      const states=[],ref={current:0};
      const component=load('app/practice/RouteReflection.tsx',{
        react:{...React,useEffect:fn=>{effect=fn},useRef:()=>ref,useState:init=>{
          const i=cursor++;
          if(!(i in states))states[i]=init;
          return [states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];
        }},
        './route-reflection.css':{},'../../lib/useLocale':{useCurrentLocale:()=> 'en'},
        'next/link':{__esModule:true,default:()=>null},
        '../../lib/clientSession':{authFetch:async(url,opts)=>{
          if(url.endsWith('/reflection')){
            assert.equal(url,'/api/v1/practice-sessions/s'+last+'/reflection');
            assert.equal(JSON.parse(opts.body).overallFeeling,'good');
            stored=true;submitted++;
            return {ok:true,json:async()=>({success:true})};
          }
          if(opts.method==='POST'){
            assert.equal(stored,true);assert.equal(JSON.parse(opts.body).consent,true);
            generated++;return {ok:true,json:async()=>({id:'new-e'})};
          }
          return {ok:true,json:async()=>({ownerId:'me',series:'key',configured:true,pointCount:18,reviewed:stored&&done===last,
            steps:[0,1,2,3].slice(0,total).map(i=>({sessionId:'s'+i,reflected:i<done||i===last&&stored}))})};
        }}
      }).default;
      const nodes=t=>Array.isArray(t)?t.flatMap(nodes):t&&typeof t==='object'?[t,...nodes(t.props?.children)]:[];
      function render(){cursor=0;return nodes(component({sessionId:'s'+last,centreSlug:'bree'}));}
      render();const cleanup=effect();await new Promise(r=>setImmediate(r));
      assert.equal(render().find(n=>n.type==='fieldset').props.disabled,true);
      render().find(n=>n.type==='input').props.onChange({target:{checked:true}});
      render().find(n=>n.type==='button'&&n.key==='good').props.onClick();
      const submit=render().find(n=>n.props?.className==='button button-full');
      assert.equal(submit.props.disabled,false);
      submit.props.onClick();await new Promise(r=>setImmediate(r));
      assert.equal(submitted,1);assert.equal(generated,done===last?1:0);
      assert.equal(render().some(n=>n.type==='fieldset'),false);
      cleanup();
    }
  } finally {global.window=prior;}
});
