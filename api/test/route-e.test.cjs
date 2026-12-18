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
});
