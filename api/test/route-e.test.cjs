require('reflect-metadata');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {officialPassageCatalog,passageFingerprint}=require('../dist/src/exam-centres/official-passage-catalog');
const {candidates,selectionKey,reviewedPool,matchScore,pathHash,checkedPoolForDrive}=require('../dist/src/learning/route-e-policy');
const start={latitude:50.9,longitude:5.3,centreId:'test',version:1,reviewedAt:new Date(),reviewedBy:'reviewer',verificationStatus:'VERIFIED'};
function points(){
 const source=officialPassageCatalog.find(s=>s.slug==='alken');
 return source.points.map((entry,i)=>{
  const p={...entry,sourceUrl:source.sourceUrl,sourceRevision:source.sourceRevision};
  const a=2*Math.PI*(i+1)/33;
  return {...p,sourceFingerprint:passageFingerprint(p),centreId:'test',id:'p'+i,verificationStatus:'VERIFIED',verifiedAt:new Date(),verifiedBy:'staff',
   latitude:50.92-.02*Math.cos(a),longitude:5.3+.035*Math.sin(a)};
 });
}
function randomSeed(seed){return ()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);}
test('Route E uses only verified nonduplicate references for the requested centre and current source',()=>{
 const rows=points();
 assert.equal(reviewedPool('alken',start,rows).points.length,32);
 assert.equal(reviewedPool('alken',{...start,reviewedBy:null},rows),null);
 assert.equal(reviewedPool('unknown',start,rows),null);
 rows[0].centreId='other';rows[1].verifiedAt=null;rows[2].sourceFingerprint='stale';rows[3].duplicateOfSequence=1;rows[4].junction='unreviewed';rows[5].latitude=null;
 assert.equal(reviewedPool('alken',start,rows).points.length,26);
});

test('Short catalogues and four-route centres unlock E only after all fixed drives and generate from current road loops',async()=>{
 const {RouteEService}=require('../dist/src/learning/route-e.service');
 const {coverageFingerprint}=require('../dist/src/learning/personalization-policy');
 const {snapshotDistance}=require('../dist/src/learning/practice-progress');
 const {routeEPool}=require('../dist/src/learning/route-e-policy');
 const centre={id:'local',slug:'ghent-east',departure:null,officialPassagePoints:[],routes:[]};
 const sessions=[];
 let saved, reservations=0;
 const db={
   examCentre:{findFirst:async({include})=>{assert.equal(include.routes.take,4);return centre;}},
   practiceSession:{findFirst:async({where})=>sessions.find(s=>s.routeId===where.routeId)??null},
   hometownSession:{findMany:async()=>[]},
   hometownRoute:{findMany:async()=>[],create:async({data})=>{saved=data;return {id:'private-e'};}},
   preparationGeneration:{findUnique:async()=>null,update:async()=>{},updateMany:async()=>{}},
   preparationProfile:{findUnique:async()=>null},auditLog:{create:async()=>{}},
   $transaction:fn=>fn(db),$queryRawUnsafe:async()=>[]
 };
 const driving={evaluate:async anchors=>{
   const coordinates=anchors.map(p=>[p.longitude,p.latitude]);
   return {valid:true,issues:[],coordinates,distanceM:snapshotDistance(coordinates),durationSec:1500};
 }};
 const practice={routingConfigured:()=>true,routingWait:async()=>null,reserveRouting:async()=>{reservations++},getRoute:async(_,id)=>({id})};
 const service=new RouteEService(db,{centreAccess:async()=>({premium:true})},driving,practice);
 const status=()=>service.status('u',centre.slug);
 const generate=series=>service.generate('u',centre.slug,{ownerId:'u',series,requestKey:crypto.randomUUID(),parked:true,consent:true});
 assert.equal((await status()).reviewed,false);
 for(let i=0;i<4;i++){
   const id='route'+i;
   const route={id,centreId:centre.id,status:'PUBLISHED',slug:id,version:1,verificationStatus:'ROAD_VALIDATED',reviewedBy:'reviewer',
     points:[[3.7,51],[3.74,51],[3.74,51.03],[3.7,51.03],[3.7,51]].map(([longitude,latitude],j)=>({
       longitude,latitude,id:id+'-'+j,sequence:j+1,title:'Road '+j
     }))};
   centre.routes.push(route);
   const session={id:'s'+i,routeId:id,startedAt:new Date(),completedAt:new Date(),routeSnapshot:{routeFingerprint:coverageFingerprint(route)}};
   sessions.push(session);
   const missing=await status();
   assert.equal(missing.reviewed,false);assert.equal(missing.steps.length,i+1);
   await assert.rejects(generate(missing.series),/per route/);
   assert.equal(reservations,i);
   session.reflection={userId:'u',difficultyCategories:[],instructorCategories:[],updatedAt:new Date()};
   const ready=await status();
   assert.equal(ready.reviewed,true);assert.equal(ready.practiceBased,true);
   assert.equal((await generate(ready.series)).id,'private-e');
   assert.equal(reservations,i+1);
   assert.deepEqual(saved.snapshot.points[0],[3.7,51]);
   assert.deepEqual(saved.snapshot.points.at(-1),saved.snapshot.points[0]);
   assert.equal(checkedPoolForDrive(centre,saved.snapshot),true);
   route.version++;
   assert.equal(checkedPoolForDrive(centre,saved.snapshot),false);
   route.version--;
 }
 centre.routes[0].centreId='other';
 assert.equal(routeEPool(centre),null);
 centre.routes[0].centreId=centre.id;
 centre.routes[0].foundation={kind:'PUBLISHED_PASSAGE_PRACTICE'};
 assert.equal(routeEPool(centre),null);
});

test('Route E requires one owned completed reflection per current A–D route in the same centre',async()=>{
 const {RouteEService}=require('../dist/src/learning/route-e.service');
 const {coverageFingerprint}=require('../dist/src/learning/personalization-policy');
 const routes=['a','b','c','d'].map(id=>({id,slug:id,version:1,points:[]}));
 const sessions=routes.map((r,i)=>({id:'drive'+i,userId:'u',routeId:r.id,startedAt:new Date(),completedAt:new Date(),completionKind:'COMPLETED',
  routeSnapshot:{routeFingerprint:coverageFingerprint(r),pointsReviewed:true},
  reflection:{userId:'u',updatedAt:new Date(),difficultyCategories:i===0?['speed']:['lanes'],instructorCategories:[]}}));
 const db={
  examCentre:{findFirst:async()=>({id:'test',slug:'alken',routes,departure:start,officialPassagePoints:points()})},
  practiceSession:{findFirst:async({where:w})=>sessions.find(s=>s.userId===w.userId&&s.routeId===w.routeId&&s.completionKind===w.completionKind&&s.completedAt&&
    s.routeSnapshot.routeFingerprint===w.routeSnapshot.equals&&(!w.reflection||s.reflection?.userId===w.reflection.is.userId))??null},
  hometownRoute:{findMany:async()=>[]},hometownSession:{findMany:async()=>[]}
 };
 const service=new RouteEService(db,{centreAccess:async()=>({premium:true})},{},{routingConfigured:()=>true,routingWait:async()=>null});
 const status=()=>service.status('u','alken');
 const d=sessions[3], answer=d.reflection;
 d.reflection=null;sessions.push({...sessions[0],id:'repeat-a'});
 const missing=await status();
 assert.equal(missing.complete,true);assert.equal(missing.reviewed,false);
 await assert.rejects(service.generate('u','alken',{ownerId:'u',series:missing.series,requestKey:crypto.randomUUID(),parked:true,consent:true}),/per route/);
 d.reflection={...answer,userId:'other'};assert.equal((await status()).reviewed,false);
 d.reflection=answer;d.completionKind='ENDED';assert.equal((await status()).reviewed,false);
 d.completionKind='COMPLETED';routes[3].version=2;assert.equal((await status()).reviewed,false);
 routes[3].version=1;for(const session of sessions)delete session.routeSnapshot.pointsReviewed;
 const ready=await status();assert.equal(ready.reviewed,true);
 assert.equal(ready.steps.filter(s=>s.reflected).length,4);assert.equal(ready.focus[0],'lanes');
});

test('incomplete drives cannot submit and duplicate saves never duplicate coaching stats',async()=>{
 const {LearningService}=require('../dist/src/learning/learning.service');
 const row={routeId:'a',completionKind:'ENDED',completedAt:new Date()};
 let writes=0,audits=0;
 const db={practiceSession:{findFirst:async()=>row},$transaction:fn=>fn(db),
  $executeRawUnsafe:async sql=>{assert.match(sql,/ON CONFLICT .* DO NOTHING/);return writes++?0:1;},
  $queryRawUnsafe:async()=>[],auditLog:{create:async()=>{audits++;}}};
 const svc=new LearningService(db,null,{requireAccess:async()=>({})});
 const save=()=>svc.saveReflection('user','s',{overallFeeling:'good'});
 await assert.rejects(save(),/whole route/);
 row.completionKind='COMPLETED';
 assert.equal((await save()).success,true);
 assert.equal((await save()).alreadySaved,true);assert.equal(audits,1);
});
test('long templates are reduced before routing so the mobile link can carry every validated point',()=>{
 const pool=reviewedPool('alken',start,points());
 const base=[start,...[2,6,10,14,18,22,26,30].map(i=>pool.points[i]),start];
 const options=candidates(pool.departure,pool.points,[base],[],[],randomSeed(4));
 assert.ok(options.some(o=>o.anchors.length===5 && o.passages.length===2));
 for(const {anchors,passages} of options){
   assert.ok(anchors.length<=5);
   assert.deepEqual(anchors.filter(p=>passages.includes(p)),passages);
   assert.deepEqual(anchors[0],pool.departure);
   assert.deepEqual(anchors.at(-1),pool.departure);
 }
});
test('Route E changes passages, closes at the same start and respects mobile and search limits',()=>{
 const rows=points(),pool=reviewedPool('alken',start,rows),original=structuredClone(pool);
 const first=candidates(pool.departure,pool.points,[],[],[],randomSeed(4));
 assert.equal(first.length,8);
 const keys=new Set(first.map(o=>selectionKey(o.passages)));assert.equal(keys.size,8);
 for(const o of first){
   assert.deepEqual(o.anchors.at(-1),pool.departure);
   assert.deepEqual(o.anchors[0],pool.departure);
   assert.ok([2,3].includes(o.passages.length));
   assert.deepEqual(o.anchors.slice(1,-1),o.passages);
 }
 const history=first.slice(0,6).map(o=>({...o,selection:selectionKey(o.passages),observedFeatures:['roundabouts']}));
 const next=candidates(pool.departure,pool.points,[],history,['roundabouts'],randomSeed(4));
 assert.ok(next.length>0 && next.length<=8);
 assert.ok(next.every(o=>!history.some(h=>h.selection===selectionKey(o.passages))));
 assert.deepEqual(pool,original);
 assert.deepEqual(candidates(pool.departure,pool.points.slice(0,1),[],[],[]),[]);
});
test('a saved E rejects changed source records and ranking uses only measured features',()=>{
 const rows=points(),pool=reviewedPool('alken',start,rows);
 const centre={slug:'alken',departure:start,officialPassagePoints:rows};
 const drive={centreSlug:'alken',departure:pool.departure,passages:pool.points.slice(0,2),observedFeatures:['roundabouts']};
 assert.equal(checkedPoolForDrive(centre,drive),true);
 rows[0].longitude+=.01;
 assert.equal(checkedPoolForDrive(centre,drive),false);
 assert.ok(matchScore(drive,['roundabouts'])>0);assert.equal(matchScore(drive,['speed','parking']),0);
});
test('resampling an unchanged road does not make a new Route E',()=>{
 const loop=[[5,50],[5.02,50],[5.02,50.02],[5,50]];
 assert.equal(pathHash(loop),pathHash([loop[0],[5.01,50],...loop.slice(1)]));
 assert.notEqual(pathHash(loop),pathHash([...loop].reverse()));
 const {similarRoad,roadSamples,featureMatch}=require('../dist/src/learning/route-e-policy');
 const smallShift=loop.map(([x,y])=>[x+.00012,y]);
 assert.equal(similarRoad(roadSamples(loop),roadSamples(smallShift)),true);
 assert.equal(similarRoad(roadSamples(loop),roadSamples([...loop].reverse())),false);
 assert.equal(featureMatch('merging',['lanes']),true);
 assert.ok(matchScore({observedFeatures:['merging','lanes']},['merging','junctions','roundabouts'])>
   matchScore({observedFeatures:['roundabouts','junctions']},['merging','junctions','roundabouts']));
});

test('Adaptive goals use explicit improvement, instructor overlap and recurrence, not silence',()=>{
 const {routeEProgress}=require('../dist/src/learning/route-e-progress');
 const fixed=[{skills:['speed','lanes'],instructor:[]},{skills:['speed'],instructor:[]}];
 const review=(needs=[],better=[],completed=true)=>({startedAt:new Date(),completionKind:completed?'COMPLETED':'ENDED',
   reflection:{difficultyCategories:needs,improvedCategories:better,instructorCategories:needs,instructorFeedback:true}});
 const recent=[review([],['speed']),review([],['speed'],false),review(['lanes']),review()];
 const result=routeEProgress(fixed,recent);
 assert.equal(result.suggested[0],'lanes');
 assert.equal(result.skills[0].repeated,1);
 assert.equal(result.skills[0].supported,1);
 assert.equal(result.skills[1].better,1);
 assert.equal(result.skills[1].improved,false);
 recent.unshift(review([],['speed']));
 assert.deepEqual(routeEProgress(fixed,recent).suggested,['lanes']);
 recent.unshift(review(['speed']));
 assert.equal(routeEProgress(fixed,recent).suggested[0],'speed');
 assert.equal(routeEProgress(fixed,recent).skills[0].better,0);
 assert.equal(routeEProgress(fixed,Array(16).fill(review())).history.length,12);
});
