const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
function load(file,mocks={}){
 const filename=path.resolve(__dirname,'..',file),m=new Module(filename,module);m.paths=module.paths;m.require=id=>mocks[id]??require(id);
 m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);return m.exports;
}
const directory=load('api/src/exam-centres/official-centres.ts');
const {centreArea}=load('lib/centre-area.ts',{'../api/src/exam-centres/official-centres':directory});
const {centres}=load('lib/data.ts');
const component=locale=>load('app/centres/CentreOverviewMap.tsx',{
  './centre-overview.css':{},'../../lib/useLocale':{useCurrentLocale:()=>locale}
}).default;

test('all centre pages show the correct area even with empty private point lists',()=>{
  const prior=process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  process.env.NEXT_PUBLIC_MAPBOX_TOKEN='local-test-only';
  try {
    const MapView=component('en');
    assert.equal(directory.officialCentres.length,32);
    for(const c of directory.officialCentres){
      const coordinates=centreArea(c.slug,{...c,routes:[{points:[]}]});
      assert.deepEqual(coordinates,[c.longitude,c.latitude]);
      assert.deepEqual(centreArea(c.slug,null),coordinates);
      const html=renderToStaticMarkup(React.createElement(MapView,{...c,coordinates}));
      assert.match(html,/centre-area-canvas/);
      assert.ok(html.includes(encodeURIComponent(c.latitude+','+c.longitude)));
      assert.doesNotMatch(html,/Map preview is not available|Preview points|Route A/);
    }
    for(const c of centres)assert.ok(centreArea(c.slug),c.slug);
  }finally{if(prior===undefined)delete process.env.NEXT_PUBLIC_MAPBOX_TOKEN;else process.env.NEXT_PUBLIC_MAPBOX_TOKEN=prior;}
});

function catalogue(locale, authenticated) {
  const mocks={
    '../../lib/useLocale':{useCurrentLocale:()=>locale,useSiteCopy:()=>({route:{routePreparing:'Coming soon'}})},
    '../../lib/clientSession':{}, 'next/link':{__esModule:true,default:props=>React.createElement('a',props)},
  };
  const source=load('app/centres/CentreFoundationInfo.tsx',mocks).default;
  const extra=load('app/centres/RouteEPanel.tsx',{...mocks,'./route-e.css':{},'../../lib/point-skills':load('lib/point-skills.ts')}).default;
  const Catalog=load('app/centres/CentreRouteCatalog.tsx',{
    ...mocks, './CentreFoundationInfo':{__esModule:true,default:source}, './RouteEPanel':{__esModule:true,default:extra},
    react:{...React,useState:value=>[value===null?authenticated:value===true?false:value,()=>{}]}
  }).default;
  return initialCentre=>renderToStaticMarkup(React.createElement(Catalog,{initialCentre}));
}

test('centre catalogue leads with real routes, keeps extras and puts sources and tips in closed disclosures',()=>{
  const render=catalogue('en',null);
  for(const centre of directory.officialCentres){
    const routes=[1,2,3,4,5].map(n=>({slug:centre.slug+'-'+n,durationMin:23+n-1,canAccess:true}));
    const html=render({...centre,routes});
    assert.match(html,/Route A.*23 min.*Route B.*Route C.*Route D.*Route E.*More practice routes.*Extra 1.*Preparation tips.*Official sources/);
    assert.match(html,/actual exam route may vary/);
    assert.equal((html.match(/<details/g)||[]).length,4);
    assert.doesNotMatch(html,/<details[^>]* open|Start practice|Refresh coverage|Source transparency|25 ±2|pointCount/i);
    assert.ok(html.includes('/routes/'+centre.slug+'-5'));
  }
  assert.doesNotMatch(render({slug:'empty',routes:[]}),/Route A|Route E|Start practice/);
});

test('paid preparation and route actions respect access and review status in both languages',()=>{
  const centre={name:'Alken',slug:'alken',city:'Alken',region:'Limburg',access:{premium:true},routes:[
    {slug:'first',canAccess:true},{slug:'second',canAccess:true,needsReview:true},{slug:'third',canAccess:false}
  ]};
  centre.premiumInfo=load('api/src/exam-centres/premium-centre-info.ts').premiumCentreInfo(centre);
  const html=catalogue('nl',centre)(centre);
  assert.match(html,/Start met oefenen.*In controle.*Bekijk toegang.*Voorbereidingstips.*Met je instructeur.*Officiële bronnen/);
  assert.doesNotMatch(html,/href="\/routes\/second"|Google Maps-trajecten/);
  const trial=catalogue('en',{...centre,access:{premium:false},routes:[{slug:'trial',canStartTrial:true}]})(centre);
  assert.match(trial,/Try for 24 hours/);
  assert.doesNotMatch(trial,/With your instructor|Start practice/);
});
test('never borrow another centre’s location or use private coordinates',()=>{
  assert.equal(centreArea('unknown',directory.officialCentres[0]),null);
  assert.equal(centreArea('unknown',{slug:'unknown',longitude:0,latitude:0,routes:[{points:[{longitude:5,latitude:51}]}]}),null);
  assert.deepEqual(centreArea('new',{slug:'new',longitude:4.9,latitude:50.1}),[4.9,50.1]);
  assert.deepEqual(centreArea('ghent-east'),centreArea('sint-denijs-westrem'));
});
test('without a map token or coordinates the Dutch view links to the area by name',()=>{
  const prior=process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  delete process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  try{
    const html=renderToStaticMarkup(React.createElement(component('nl'),{name:'A & B',city:'Gent',coordinates:null}));
    assert.match(html,/Bekijk in Google Maps/);
    assert.match(html,/A%20%26%20B%2C%20Gent%2C%20Belgium/);
    assert.doesNotMatch(html,/centre-area-canvas|niet beschikbaar/);
  }finally{if(prior!==undefined)process.env.NEXT_PUBLIC_MAPBOX_TOKEN=prior;}
});
