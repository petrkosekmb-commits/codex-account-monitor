import test from 'node:test';
import assert from 'node:assert/strict';
import {heartbeat,modesFor,encodeModes,readiness} from '../readiness.mjs';
const now=Date.now(),sw={ready:true,desktop:true};
function sample(used=10){
 const slots=[1,2,3,4].map(id=>({id,email:'a'+id+'@example.com',connected:true,snapshot:{checkedAt:now,limits:{known:true,windows:[{used:id===1?used:20,resetsAt:now/1000+120}]}}}));
 return {slots,activeEmail:slots[0].email,automation:{enabled:true}};
}
const status=(state,extra={})=>readiness(state,{...sw,...extra},[1,2],now);
test('legacy excluded slots stop polling',()=>assert.deepEqual(modesFor({allowedIds:[2,1]}),['auto','auto','off','off']));
test('all modes round trip including no automation',()=>{for(const a of [['auto','manual','off','off'],['manual','manual','off','off']])assert.deepEqual(modesFor(encodeModes(a)),a);});
test('overlapping or unknown modes cannot widen scope',()=>{assert.throws(()=>modesFor({allowedIds:[1,2],manualIds:[2]}));assert.throws(()=>encodeModes(['auto','manual','off','bad']));});
for(const n of [80,90,95])test('reserve checks at '+n,()=>{const state=sample(n);assert.equal(status(state).level,n);assert.deepEqual(status(state).readyIds,[2]);state.slots[1].error='retry';assert.equal(status(state).code,'waiting');});
test('high usage rejects old reserve readings until a fresh check',()=>{
 const a=sample(90);a.slots[1].snapshot.checkedAt=now-91000;
 assert.equal(status(a).code,'waiting');a.slots[1].snapshot.checkedAt=now;assert.equal(status(a).code,'ready');
});
test('only explicit reauthentication evidence requests login',()=>{const a=sample();a.slots[1].requiresReauthentication=true;assert.equal(status(a).code,'auth');});
test('recovery requires service confirmation',()=>{const a=sample(),l=a.slots[1].snapshot.limits;l.windows[0].used=100;assert.equal(status(a).nextAt,now+120000);l.windows[0].used=0;l.ordinaryUsageAllowed=false;assert.equal(status(a).code,'waiting');l.ordinaryUsageAllowed=true;assert.equal(status(a).code,'ready');});
test('desktop conflicts and pending transitions block readiness',()=>{for(const extra of [{desktopConflict:true},{pending:{}},{ready:false}])assert.equal(status(sample(),extra).code,'blocked');});
test('stale telemetry cannot indicate successful delivery',()=>{const h={delivery:'ok',monitor_online:true,at:new Date(now).toISOString()};assert.ok(heartbeat(h,now));assert.ok(!heartbeat(h,now+181000));assert.ok(!heartbeat({...h,monitor_online:false},now));});
