// Synthetic camera/GPS regression: never requests actual location or a map provider.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript'),React=require('react');
function load(file,mocks={}){const name=path.resolve(__dirname,'..',file),m=new Module(name,module);m.paths=module.paths;m.require=id=>mocks[id]??require(id);m._compile(ts.transpileModule(fs.readFileSync(name,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,name);return m.exports;}
const location=load('lib/practice-location.ts'),utils=load('lib/route-utils.ts');
const route=[[5,50],[5.02,50.02],[5,50]];
const nodes=t=>Array.isArray(t)?t.flatMap(nodes):t&&typeof t==='object'?[t,...nodes(t.props?.children)]:[];
const text=t=>Array.isArray(t)?t.map(text).join(''):t&&typeof t==='object'?text(t.props?.children):typeof t==='string'||typeof t==='number'?String(t):'';

test('GPS reliability rejects weak, stale, future and invalid fixes; distance uses road segments',()=>{
 const now=100000,good={timestamp:now,coords:{latitude:50.01,longitude:5.01,accuracy:8}};
 assert.equal(location.practiceLocation(good,route,now).nearRoute,true);
 assert.ok(location.distanceToPracticeRoute([5.01,50.01],route)<1);
 for(const fix of [{...good,timestamp:now-16000},{...good,timestamp:now+6000},{...good,timestamp:NaN},{...good,coords:{...good.coords,accuracy:1000}},{...good,coords:{...good.coords,latitude:95}},{...good,coords:{...good.coords,accuracy:-1}}])assert.equal(location.practiceLocation(fix,route,now).reliable,false);
 assert.equal(location.practiceLocation({...good,coords:{...good.coords,latitude:51}},route,now).nearRoute,false);
 assert.equal(location.distanceToPracticeRoute([NaN,50],route),Infinity);
 assert.equal(location.distanceToPracticeRoute([5,50],[]),Infinity);
});

function harness(interactive=true){
 const states=[],refs=[],deps=[],maps=[],markers=[];let si=0,ri=0,ei=0,queued=[],tree;
 const oldDocument=global.document,oldToken=process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
 global.document={createElement:()=>({appendChild(){},setAttribute(){},addEventListener(){},classList:{toggle(){}},hidden:false})};process.env.NEXT_PUBLIC_MAPBOX_TOKEN='synthetic-map-token';
 class FakeMap{
  constructor(){this.events={};this.sources={};this.fits=[];this.moves=[];this.layers=[];maps.push(this);}
  on(event,fn){this.events[event]=fn;}
  addSource(id,data){this.sources[id]={...data,setData(value){this.data=value;}};}
  addLayer(layer){this.layers.push(layer);}
  getSource(id){return this.sources[id];}
  fitBounds(bounds,options){this.fits.push({bounds,options});}
  easeTo(options){this.moves.push(options);}
  remove(){}
 }
 class Marker{constructor({element}){this.element=element;markers.push(element);}setLngLat(){return this;}addTo(){return this;}getElement(){return this.element;}remove(){}}
 class Bounds{constructor(a,b){this.points=[a,b];}extend(p){this.points.push(p);return this;}}
 const component=load('app/routes/MapboxRouteMap.tsx',{
  react:{...React,useState:initial=>{const i=si++;if(!(i in states))states[i]=initial;return[states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useRef:initial=>{const i=ri++;return refs[i]??={current:i===0?{}:initial};},useEffect:(fn,next)=>{const i=ei++;if(!deps[i]||next.some((v,j)=>v!==deps[i][j])){deps[i]=next;queued.push(fn);}}},
  'mapbox-gl':{__esModule:true,default:{Map:FakeMap,Marker,LngLatBounds:Bounds}},
  '../../lib/useLocale':{useCurrentLocale:()=> 'en'},'../../lib/route-utils':utils,'../../lib/practice-location':location,
 }).default;
 const centre={routeCoordinates:route,roadGeometry:route,routePoints:route.map(([longitude,latitude])=>({longitude,latitude}))};
 const props={centre,selectedIndex:0,onSelect:interactive?()=>{}:undefined,livePosition:null,liveTrack:[],tracking:false};
 function render(next={}){Object.assign(props,next);si=ri=ei=0;queued=[];tree=component(props);queued.forEach(fn=>fn());return tree;}
 render();maps[0].events.load();render();
 return{map:maps[0],maps,markers,render,text:()=>text(tree),button:name=>nodes(tree).find(n=>n.type==='button'&&text(n)===name),restore(){global.document=oldDocument;if(oldToken===undefined)delete process.env.NEXT_PUBLIC_MAPBOX_TOKEN;else process.env.NEXT_PUBLIC_MAPBOX_TOKEN=oldToken;}};
}

test('GPS cannot replace the full-route overview with an unrelated location',()=>{
 const h=harness();try{
  assert.equal(h.map.fits.length,1);assert.equal(h.map.sources['practice-route'].data.features[0].geometry.coordinates,route);
  h.render({tracking:true,livePosition:[5.1,50.1]});assert.equal(h.map.moves.length,0);assert.equal(h.button('Follow my position').props.disabled,true);assert.match(h.text(),/away from this route/);
  h.button('Show full route').props.onClick();h.render();assert.equal(h.map.fits.length,2);assert.deepEqual(h.map.fits.at(-1).bounds.points.slice(2),route);
  assert.equal(h.maps.length,1);assert.equal(h.map.sources['practice-route'].data.features[0].geometry.coordinates,route);
 }finally{h.restore();}
});

test('follow is explicit, pauses for manual map movement, and cannot follow a fix away from the route',()=>{
 const h=harness();try{
  h.render({tracking:true,livePosition:[5.001,50.001]});assert.equal(h.map.moves.length,0);
  h.button('Follow my position').props.onClick();h.render();assert.equal(h.map.moves.length,1);
  h.render({livePosition:[5.2,50.2]});assert.equal(h.map.moves.length,1);
  h.render({livePosition:[5.002,50.002]});assert.equal(h.map.moves.length,2);
  h.map.events.dragstart();h.render();h.render({livePosition:[5.003,50.003]});assert.equal(h.map.moves.length,2);
  assert.equal(h.button('Follow my position').props['aria-pressed'],false);
 }finally{h.restore();}
});

test('a practice loop draws all roads with only its shared start and finish marker',()=>{
 const h=harness(false);
 try {
  assert.equal(h.markers.length,1);
  assert.match(h.markers[0].className,/mapbox-endpoint-marker/);
  assert.doesNotMatch(h.text(),/shaping points|Follow my position|points are not stops/i);
  assert.equal(h.map.sources['practice-route'].data.features[0].geometry.coordinates,route);
  h.render({tracking:true,livePosition:[5.001,50.001]});
  assert.ok(h.button('Follow my position'));
  assert.equal(h.markers.length,2);
 } finally {h.restore();}
});
