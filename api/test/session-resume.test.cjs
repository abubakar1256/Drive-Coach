const {test}=require('node:test');
const assert=require('node:assert/strict');
const {LearningService}=require('../dist/src/learning/learning.service');

test('session history exposes only recording eligibility, scoped to the authenticated owner',async()=>{
 const service=new LearningService({$queryRawUnsafe:async(sql,...params)=>{
  assert.match(sql,/jsonb_typeof\(ps\."routeSnapshot"\) = 'object'/);
  assert.match(sql,/WHERE ps\."userId" = \$1/);
  assert.deepEqual(params,['owner']);
  return [
   {id:'active',routeId:'a',completedAt:null,recordingEligible:true,routeSnapshot:{geometry:[[5,50],[6,51]]}},
   {id:'legacy',routeId:'a',completedAt:null,recordingEligible:null},
   {id:'json-null',routeId:'a',completedAt:null,recordingEligible:false},
   {id:'ended',routeId:'a',completedAt:new Date(),recordingEligible:true},
  ];
 }});
 const sessions=await service.listSessions('owner');
 assert.deepEqual(sessions.map(s=>s.recordingEligible),[true,false,false,false]);
 assert.ok(sessions.every(s=>!Object.hasOwn(s,'routeSnapshot')&&!Object.hasOwn(s,'geometry')));
});
