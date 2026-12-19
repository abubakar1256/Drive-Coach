require('reflect-metadata');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {appendPoint,pointAnswers}=require('../dist/src/learning/point-reflections');
const answer={number:1,parked:true,rating:'practice',skills:['lanes']};

test('point responses require parked confirmation, a valid rating and appropriate categories',()=>{
 for(const overrides of [{parked:false},{number:0},{rating:'skip'},{skills:[]},{skills:['unknown']},{skills:['lanes','lanes']},{rating:'good'},{visited:5}])
   assert.throws(()=>appendPoint([],1,{...answer,...overrides}));
 assert.equal(appendPoint([],1,{...answer,rating:'unsure',skills:[]}).length,1);
});
test('retries do not skip a point, repeated start/finish numbers stay distinct and only visited points count',()=>{
 const one=appendPoint([],1,answer);
 assert.equal(appendPoint(one,1,answer),one);
 assert.throws(()=>appendPoint(one,1,{...answer,number:2}));
 assert.throws(()=>appendPoint(one,3,{...answer,number:3}));
 assert.throws(()=>appendPoint(one,3,{...answer,skills:['priority']}));
 const both=appendPoint(one,2,{...answer,number:2});
 assert.deepEqual(pointAnswers(both,2,2),both);
 assert.deepEqual(pointAnswers(both,1,2),one);
 assert.deepEqual(pointAnswers([both[1]],2,2),[]);
 assert.deepEqual(pointAnswers([one[0],{...both[1],rating:'skip'}],2,2),one);
});
