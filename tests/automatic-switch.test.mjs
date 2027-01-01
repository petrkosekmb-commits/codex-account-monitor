import test from 'node:test';
import assert from 'node:assert/strict';
import {automaticSwitch,automaticStandby} from '../automatic-switch.mjs';
const now=1800000000000;
function setup(){
 const slot=(id,used)=>({id,email:`account${id}-fixture`,connected:true,snapshot:{checkedAt:now,limits:{known:true,windows:[{key:'primary',used,resetsAt:now/1000+3600}],credits:{hasCredits:false}}},history:[]});
 const state={activeEmail:'account1-fixture',slots:[slot(1,100),slot(2,50),slot(3,10),slot(4,100)],automation:{enabled:true,attempts:{}}};
 const switcher={ready:true,desktop:true,threads:[{id:'chat',status:'idle',lastTurnId:'sample',lastTurnStatus:'failed',lastTurnErrorCode:'usageLimitExceeded',lastTurnStartedAtMs:now}]};
 const calls=[];let saved=false;
 const options={state,switcher,now,save:async()=>{saved=true;},switchAccount:async(id,thread)=>{assert.ok(saved,'attempt saved before switching');calls.push([id,thread]);state.lastSwitch={status:'complete'};}};
 return {state,switcher,calls,options};
}
test('automatic switch from a confirmed exhausted source chooses most headroom and resumes the recent failed chat',async()=>{
 const x=setup();assert.equal(await automaticSwitch(x.options),true);assert.deepEqual(x.calls,[[3,'chat']]);
});
test('automatic switching stays off until explicitly enabled',async()=>{const x=setup();x.state.automation.enabled=false;await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);});
test('stale or errored source is never proof of exhaustion',async()=>{for(const change of [s=>s.error='authentication failed',s=>s.snapshot.checkedAt=now-700000]){const x=setup();change(x.state.slots[0]);await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);}});
test('pending approval or saved transition prevents automation',async()=>{for(const change of [s=>s.threads[0].waiting=true,s=>s.pending={accountApplied:false}]){const x=setup();change(x.switcher);await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);}});
test('old failure, user interruption or missing turn cannot trigger an automatic message',async()=>{
 for(const change of [s=>{s.lastTurnStatus='interrupted';delete s.lastTurnErrorCode},s=>s.lastTurnStartedAtMs=now-700000,s=>delete s.lastTurnId,s=>s.lastTurnErrorCode='networkError']){
   const x=setup();change(x.switcher.threads[0]);await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
 }
});
test('past reset waits for source verification',async()=>{
 const x=setup();x.state.slots[0].snapshot.limits.windows[0].resetsAt=now/1000-1;
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
});
test('busy before dispatch releases attempt and backs off without disabling automation',async()=>{
 const x=setup(),send=x.options.switchAccount;
 x.options.switchAccount=async()=>{throw Object.assign(Error('busy'),{code:'not_dispatched'})};
 await automaticSwitch(x.options);assert.equal(x.state.automation.enabled,true);assert.deepEqual(x.state.automation.attempts,{});
 x.options.switchAccount=send;await automaticSwitch(x.options);assert.equal(x.calls.length,0);
 x.options.now+=31000;await automaticSwitch(x.options);assert.equal(x.calls.length,1);
});
test('same exhausted window gets only one attempt across repeated checks',async()=>{const x=setup();await automaticSwitch(x.options);await automaticSwitch(x.options);assert.equal(x.calls.length,1);});
test('unknown switch outcome disables automation without retry',async()=>{const x=setup();x.options.switchAccount=async()=>{x.calls.push('attempt');throw new Error('unknown');};await automaticSwitch(x.options);await automaticSwitch(x.options);assert.equal(x.state.automation.enabled,false);assert.equal(x.state.automation.status,'off');assert.equal(x.calls.length,1);});
test('unverified targets are never selected and credits do not make an exhausted account available',async()=>{const x=setup();x.state.slots[1].error='bad';x.state.slots[2].snapshot.checkedAt=now-700000;x.state.slots[3].snapshot.limits.credits.hasCredits=true;await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);});
test('pending transition shows its exact blocking phase without another attempt',async()=>{
  const state={automation:{enabled:true}};
  const changed=await automaticSwitch({state,switcher:{pending:{phase:'BackingUp'}},save:async()=>{},switchAccount:async()=>{throw new Error('Must not switch');}});
  assert.equal(changed,false);assert.match(state.automation.message,/BackingUp/);assert.match(state.automation.message,/nedokončený/);
});

test('a long-running turn that just failed remains eligible for automatic continuation',async()=>{
 const x=setup();x.switcher.threads[0].lastTurnId='long';x.switcher.threads[0].lastTurnStartedAtMs=now-3600000;
 x.state.automation.observedTurns={chat:{turnId:'long',status:'inProgress'}};
 assert.equal(await automaticSwitch(x.options),true);assert.deepEqual(x.calls,[[3,'chat']]);
});
test('old pinned completed selection cannot redirect automatic continuation',async()=>{
 const x=setup();x.state.automation.threadId='finished';x.switcher.threads.push({id:'finished',status:'idle',lastTurnStatus:'completed'});
 assert.equal(await automaticSwitch(x.options),true);assert.deepEqual(x.calls,[[3,'chat']]);
});
test('multiple active chats prevent restarting unrelated work',async()=>{
 const x=setup();x.switcher.threads[0].status='active';x.switcher.threads[0].lastTurnStatus='inProgress';x.switcher.threads.push({id:'other',status:'active',lastTurnStatus:'inProgress'});
 assert.equal(await automaticSwitch(x.options),false);assert.deepEqual(x.calls,[]);
});

test('uncertain active account explains missing verification instead of implying usable quota',async()=>{const x=setup();x.state.slots[0].error='temporary';await automaticSwitch(x.options);assert.match(x.state.automation.message,/není ověřený/);assert.equal(x.calls.length,0);});

function waitingSetup(){
 const x=setup();x.switcher.threads[0].lastTurnId='blocked-turn';
 for(const s of x.state.slots)s.snapshot.limits.windows[0].used=100;
 return x;
}
function later(x,minutes){
 x.options.now=now+minutes*60000;
 for(const s of x.state.slots)s.snapshot.checkedAt=x.options.now;
}
test('waiting for quota preserves the exact failed turn beyond ten minutes and across restart',async()=>{
 const x=waitingSetup();await automaticSwitch(x.options);assert.equal(x.calls.length,0);
 assert.equal(x.state.automation.waitingContinuation.turnId,'blocked-turn');
 x.state.automation=JSON.parse(JSON.stringify(x.state.automation));later(x,45);x.state.slots[2].snapshot.limits.windows[0].used=20;
 assert.equal(await automaticSwitch(x.options),true);assert.deepEqual(x.calls,[[3,'chat']]);assert.equal(x.state.automation.waitingContinuation,null);
 await automaticSwitch(x.options);assert.equal(x.calls.length,1);
});
for(const reason of ['account','completed','new-turn','window','expired','off'])test(`queued continuation is cancelled by ${reason}`,async()=>{
 const x=waitingSetup();await automaticSwitch(x.options);later(x,45);
 x.state.slots[2].snapshot.limits.windows[0].used=10;
 if(reason==='account')x.state.activeEmail=x.state.slots[2].email;
 if(reason==='completed')x.switcher.threads[0].lastTurnStatus='completed';
 if(reason==='new-turn')x.switcher.threads[0].lastTurnId='manual-turn';
 if(reason==='window')x.state.slots[0].snapshot.limits.windows[0].resetsAt+=3600;
 if(reason==='expired'){x.options.now=now+25*60*60*1000;for(const s of x.state.slots)s.snapshot.checkedAt=x.options.now;}
 if(reason==='off')x.state.automation.enabled=false;
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);assert.equal(x.state.automation.waitingContinuation,null);
});
test('missing queued chat never redirects to a previously known old failure',async()=>{
 const x=waitingSetup(),old={id:'other',lastTurnId:'other-turn',lastTurnStatus:'failed',lastTurnStartedAtMs:now-60000};
 x.switcher.threads.push(old);await automaticSwitch(x.options);later(x,45);x.state.slots[2].snapshot.limits.windows[0].used=10;
 const original=x.switcher.threads[0];x.switcher.threads=[old];
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);assert.equal(x.state.automation.waitingContinuation.threadId,'chat');
 x.switcher.threads=[old,original];await automaticSwitch(x.options);assert.deepEqual(x.calls,[[3,'chat']]);
});

for(const status of ['failed','completed','inProgress'])test(`new work in another chat cancels old queued continuation after ${status}`,async()=>{
 const x=waitingSetup();await automaticSwitch(x.options);later(x,45);x.state.slots[2].snapshot.limits.windows[0].used=10;
 x.switcher.threads.push({id:'other',lastTurnId:'new-turn',lastTurnErrorCode:'usageLimitExceeded',lastTurnStatus:status,status:status==='inProgress'?'active':'idle',lastTurnStartedAtMs:x.options.now-1000});
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);assert.equal(x.state.automation.waitingContinuation,null);
 await automaticSwitch(x.options);assert.deepEqual(x.calls,status==='completed'?[]:[[3,'other']]);
});

test('changed turn in a known other chat cancels queue even when its timestamp is missing',async()=>{
 const x=waitingSetup(),other={id:'other',lastTurnId:'known-turn',lastTurnStatus:'failed',lastTurnStartedAtMs:now-60000};
 x.switcher.threads.push(other);await automaticSwitch(x.options);later(x,45);x.state.slots[2].snapshot.limits.windows[0].used=10;
 other.lastTurnId='new-turn';delete other.lastTurnStartedAtMs;
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);assert.equal(x.state.automation.waitingContinuation,null);
});

test('current failure supersedes an older saved selection without asking user to pick',async()=>{
 const x=setup();x.state.automation.threadId='other';x.switcher.threads.push({id:'other',lastTurnStatus:'failed',lastTurnStartedAtMs:now-60000});
 assert.equal(await automaticSwitch(x.options),true);assert.deepEqual(x.calls,[[3,'chat']]);
});

for(const replace of [false,true])test(`disabling automation during attempt persistence cancels dispatch (${replace?'replacement':'same object'})`,async()=>{
 const x=setup();let disabled=false;
 x.options.save=async()=>{
  if(!disabled&&x.state.automation.status==='switching'){
   disabled=true;
   if(replace)x.state.automation={enabled:false,status:'off',attempts:x.state.automation.attempts};
   else x.state.automation.enabled=false;
  }
 };
 assert.equal(await automaticSwitch(x.options),false);assert.deepEqual(x.calls,[]);
 assert.deepEqual(x.state.automation.attempts,{},'an unsent attempt must not block later re-enabling');
});

test('new turn can switch during the same exhausted quota window',async()=>{
 const x=setup();x.switcher.threads[0].lastTurnId='first';
 await automaticSwitch(x.options);
 x.switcher.threads[0].lastTurnId='second';
 await automaticSwitch(x.options);
 assert.equal(x.calls.length,2);
 await automaticSwitch(x.options);
 assert.equal(x.calls.length,2);
});
test('legacy quota attempt permits only demonstrably newer work',async()=>{
 for(const newer of [false,true]){
  const x=setup();const window='1:primary@'+(now/1000+3600);
  x.state.automation.attempts[window]={at:now,targetId:2};
  x.switcher.threads[0].lastTurnStartedAtMs=now+(newer?1:0);
  await automaticSwitch(x.options);
  assert.equal(x.calls.length,newer?1:0);
 }
});
test('discovery gap retains the failure transition of the exact running turn',async()=>{
 const x=setup();x.state.slots[0].snapshot.limits.windows[0].used=10;
 const running={id:'chat',lastTurnId:'long-turn',lastTurnStatus:'inProgress',status:'active',lastTurnStartedAtMs:now-60000};
 const done={id:'done',lastTurnId:'short-turn',lastTurnStatus:'completed',status:'idle',lastTurnStartedAtMs:now-30000};
 x.switcher.threads=[running,done];await automaticSwitch(x.options);
 x.switcher.threads=[];x.options.now+=1000;await automaticSwitch(x.options);
 x.state.automation=JSON.parse(JSON.stringify(x.state.automation));
 x.switcher.threads=[{...running,status:'systemError',lastTurnStatus:'failed',lastTurnErrorCode:'usageLimitExceeded'},done];
 x.state.slots[0].snapshot.limits.windows[0].used=100;x.options.now+=1000;
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[[3,'chat']]);
});
test('unknown result remains blocked after restart for the same turn',async()=>{
 const x=setup();x.switcher.threads[0].lastTurnId='same';
 x.options.switchAccount=async()=>{x.calls.push('send');throw Error('lost reply');};
 await automaticSwitch(x.options);
 x.state.automation=JSON.parse(JSON.stringify(x.state.automation));x.state.automation.enabled=true;
 await automaticSwitch(x.options);assert.equal(x.calls.length,1);
});

async function witnessedFailure(){
 const x=setup();x.state.slots[0].error='refresh unavailable';
 Object.assign(x.switcher.threads[0],{lastTurnId:'witnessed-turn',status:'active',lastTurnStatus:'inProgress'});
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);
 x.options.now=now+1000;
 Object.assign(x.switcher.threads[0],{status:'idle',lastTurnStatus:'failed',lastTurnErrorCode:'usageLimitExceeded',lastTurnCompletedAtMs:now+1000});
 return x;
}
test('witnessed quota failure switches despite unavailable independent source refresh',async()=>{
 const x=await witnessedFailure();assert.equal(await automaticSwitch(x.options),true);assert.deepEqual(x.calls,[[3,'chat']]);
});
for(const reason of ['account','turn','generic-error','old-completion','future-completion','long-gap','cold-start','other-active','newer-completed','recovered-source','unverified-targets'])test(`direct quota evidence does not bypass ${reason}`,async()=>{
 const x=await witnessedFailure(),t=x.switcher.threads[0];
 if(reason==='account')x.state.activeEmail=x.state.slots[3].email;
 if(reason==='turn')t.lastTurnId='different-turn';
 if(reason==='generic-error')t.lastTurnErrorCode='networkError';
 if(reason==='old-completion')t.lastTurnCompletedAtMs=now-60000;
 if(reason==='future-completion')t.lastTurnCompletedAtMs=now+60000;
 if(reason==='long-gap')x.options.now=now+180000;
 if(reason==='cold-start')x.state.automation.observedTurns={};
 if(reason==='other-active')x.switcher.threads.push({id:'other',status:'active',lastTurnStatus:'inProgress',lastTurnStartedAtMs:now+2000});
 if(reason==='newer-completed')x.switcher.threads.push({id:'other',status:'idle',lastTurnStatus:'completed',lastTurnStartedAtMs:now+2000});
 if(reason==='recovered-source'){delete x.state.slots[0].error;x.state.slots[0].snapshot.checkedAt=now+2000;x.state.slots[0].snapshot.limits.windows[0].used=10;}
 if(reason==='unverified-targets'){x.state.slots[1].error='unverified';x.state.slots[2].error='unverified';}
 // The account case must remain unknown rather than fall back to verified exhaustion.
 if(reason==='account')x.state.slots[3].error='unverified';
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
});
test('quota failure and later quota snapshot cannot send the same turn twice',async()=>{
 const x=await witnessedFailure();await automaticSwitch(x.options);delete x.state.slots[0].error;
 delete x.switcher.threads[0].lastTurnErrorCode;
 await automaticSwitch(x.options);assert.equal(x.calls.length,1);
});
test('witnessed failure waits for verified target across monitor restart',async()=>{
 const x=await witnessedFailure();x.state.slots[1].error='temporary';x.state.slots[2].error='temporary';
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);
 x.state.automation=JSON.parse(JSON.stringify(x.state.automation));x.options.now+=60000;
 delete x.state.slots[2].error;x.state.slots[2].snapshot.checkedAt=x.options.now;
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[[3,'chat']]);
});

test('recovered source permanently retires quota evidence even if its checks later fail',async()=>{
 const x=await witnessedFailure();x.state.slots[1].error='temporary';x.state.slots[2].error='temporary';
 await automaticSwitch(x.options);delete x.state.slots[0].error;
 x.state.slots[0].snapshot.checkedAt=now+2000;x.state.slots[0].snapshot.limits.windows[0].used=20;
 await automaticSwitch(x.options);x.state.slots[0].error='temporary';delete x.state.slots[2].error;
 await automaticSwitch(x.options);assert.equal(x.calls.length,0);
});

test('both directions stay within the selected pair even with more capacity elsewhere',async()=>{
 for(const id of [1,2]){
   const x=setup(),source=x.state.slots[id-1],target=x.state.slots[2-id];
   x.state.activeEmail=source.email;
   source.snapshot.limits.windows[0].used=100;
   target.snapshot.limits.windows[0].used=90;
   x.state.slots[3].snapshot.limits.windows[0].used=0;
   let args;
   const send=x.options.switchAccount;
   x.options.switchAccount=async(...values)=>{args=values;return send(...values);};
   await automaticSwitch({...x.options,allowedIds:[1,2]});
   assert.deepEqual(x.calls,[[target.id,'chat']]);
   assert.equal(args[4],source.email);
 }
});
test('excluded sources and invalid policy never dispatch or retain a queued continuation',async()=>{
 for(const id of [1,3,4]){
   const x=setup(),source=x.state.slots[id-1];
   x.state.activeEmail=source.email;source.snapshot.limits.windows[0].used=100;
   x.state.automation.waitingContinuation={sourceId:id};
   await automaticSwitch({...x.options,allowedIds:id===1?[]:[1,2]});
   assert.deepEqual(x.calls,[]);assert.equal(x.state.automation.waitingContinuation,null);
   assert.deepEqual(x.state.automation.attempts,{});
 }
});
test('wait for the permitted peer even when excluded accounts become available, then resume only once',async()=>{
 const x=setup();x.options.allowedIds=[1,2];
 const peer=x.state.slots[1],outside=x.state.slots[3];
 peer.snapshot.limits.windows[0].used=100;
 outside.snapshot.limits.windows[0].duration=10080;outside.snapshot.limits.resetCredits=1;
 await automaticSwitch(x.options);
 assert.doesNotMatch(x.state.automation.message,/reset/);
 assert.equal(x.state.automation.waitingContinuation.turnId,'sample');
 outside.snapshot.limits.windows[0].used=0;
 x.options.now+=30000;await automaticSwitch(x.options);
 assert.deepEqual(x.calls,[]);assert.deepEqual(x.state.automation.attempts,{});
 peer.snapshot.limits.windows[0].used=65;
 x.options.now+=30000;await automaticSwitch(x.options);await automaticSwitch(x.options);
 assert.deepEqual(x.calls,[[2,'chat']]);
});
test('witnessed failures, retries and source changes during save obey the same restriction',async()=>{
 const x=await witnessedFailure();x.options.allowedIds=[1,2];
 const send=x.options.switchAccount;
 x.options.switchAccount=async()=>{throw Object.assign(Error('busy'),{code:'not_dispatched'});};
 await automaticSwitch(x.options);x.options.now+=31000;
 x.options.switchAccount=send;x.state.slots[1].error='unavailable';
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
 delete x.state.slots[1].error;
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[[2,'chat']]);
 const y=setup();
 y.options.save=async()=>{y.state.activeEmail=y.state.slots[3].email;};
 await automaticSwitch({...y.options,allowedIds:[1,2]});
 assert.deepEqual(y.calls,[]);assert.deepEqual(y.state.automation.attempts,{});
});
test('low capacity lists only allowed backups, never a hidden automatic fallback',()=>{
 const {state}=setup();
 state.slots[0].snapshot.limits.windows[0].used=90;
 assert.deepEqual(automaticStandby(state,[1,2],now),{sourceId:1,readyIds:[2]});
 state.slots[1].error='retry';
 assert.deepEqual(automaticStandby(state,[1,2],now),{sourceId:1,readyIds:[]});
 assert.equal(automaticStandby(state,[2,3],now),null);
});

import {runSwitch,recoverConfirmation} from '../switch-flow.mjs';
function otherWaiter(){
 return {id:'waiting',waiting:true,status:'active',lastTurnStatus:'inProgress',lastTurnId:'approval',lastTurnStartedAtMs:now+1};
}
for(const source of [1,2])for(const running of [true,false]){
 test('automatic handoff ignores only a waiting sibling, source '+source+' running '+running,async()=>{
  const x=setup(),target=3-source,w=otherWaiter(),chat=x.switcher.threads[0];
  const from=x.state.slots[source-1],to=x.state.slots[target-1];
  x.state.activeEmail=from.email;from.snapshot.limits.windows[0].used=100;to.snapshot.limits.windows[0].used=5;
  if(running)Object.assign(chat,{status:'active',lastTurnStatus:'inProgress',lastTurnErrorCode:null});
  x.switcher.threads.unshift(w);x.options.allowedIds=[1,2];
  const calls=[];
  x.options.switchAccount=async(id,threadId,resume,beforeTurnId,expectedSourceEmail)=>{
    assert.deepEqual([id,threadId,resume,beforeTurnId,expectedSourceEmail],[target,'chat',false,'sample',from.email]);
    const receipt={planId:'p',original:'sample',message:'msg',turn:'continued'};
    const view={desktop:true,ready:true,accounts:[{email:to.email,current:true}],threads:[w,
      {id:threadId,status:'idle',lastTurnStatus:'completed',lastTurnId:'continued',lastMessageId:'msg'}],receipt};
    const result=await runSwitch({state:x.state,id,threadId,resume,automatic:true,beforeTurnId,expectedEmail:to.email,requireReceipt:true,
      now:()=>now,save:async()=>{},apply:()=>{},wait:async()=>{},request:async(method,selected)=>{
        if(method!=='status')calls.push([method,selected]);return view;
      }});
    assert.equal(result.ok,true);assert.equal(x.state.lastSwitch.confirmedTurnId,'continued');
    assert.equal(x.state.lastSwitch.continuationStatus,'completed');
    const copy=structuredClone(x.state);copy.lastSwitch.status='error';
    assert.ok(recoverConfirmation(copy,view,now+5000));
    return result;
  };
  assert.ok(await automaticSwitch(x.options));await automaticSwitch(x.options);
  assert.deepEqual(calls,[['switch','chat']]);assert.deepEqual(w,otherWaiter());
 });
}
test('a queued task waiting for input cannot redirect to a different task',async()=>{
 const x=waitingSetup();await automaticSwitch(x.options);
 x.switcher.threads[0].waiting=true;
 x.switcher.threads.push({...otherWaiter(),waiting:false});x.state.slots[2].snapshot.limits.windows[0].used=5;
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
});
test('a waiting sibling that starts working before dispatch blocks closing',async()=>{
 const x=setup(),w=otherWaiter();x.switcher.threads.push(w);
 x.options.save=async()=>{w.waiting=false;};
 await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);assert.equal(Object.keys(x.state.automation.attempts).length,0);
});
test('automatic continuation never answers its own approval',async()=>{
 const x=setup(),w=otherWaiter();
 const result=await runSwitch({state:x.state,id:2,threadId:w.id,automatic:true,apply:()=>{},save:async()=>{},
   request:async()=>({threads:[w]})});
 assert.equal(result.ok,false);assert.equal(result.code,'approval_pending');
});

for(const from of [1,2])test('standby verification recovers queued turn exactly once from '+from,async()=>{
 const x=setup(),source=x.state.slots[from-1],dest=x.state.slots[2-from];
 x.options.allowedIds=[1,2];x.state.activeEmail=source.email;
 source.snapshot.limits.windows[0].used=100;dest.snapshot.limits.windows[0].used=5;
 dest.error='temporary';x.switcher.threads.push(otherWaiter());
 await automaticSwitch(x.options);
 assert.equal(x.state.automation.waitingContinuation.turnId,'sample');
 later(x,2);await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
 x.state.automation=structuredClone(x.state.automation);later(x,3);dest.error=null;
 await automaticSwitch(x.options);await automaticSwitch(x.options);
 assert.deepEqual(x.calls,[[3-from,'chat']]);assert.equal(x.state.automation.waitingContinuation,null);
});

for(const from of [1,2])for(const missing of [false,true])test('one switch for two witnessed quota failures '+from+' missing timestamp '+missing,async()=>{
 const x=setup(),source=x.state.slots[from-1],dest=x.state.slots[2-from];
 x.options.allowedIds=[1,2];x.state.activeEmail=source.email;
 source.snapshot.limits.windows[0].used=50;dest.snapshot.limits.windows[0].used=5;
 const chats=['a','b','other'].map(id=>({id,status:'active',lastTurnStatus:'inProgress',lastTurnId:'old'+id,lastTurnStartedAtMs:now-600000}));
 x.switcher.threads=[...chats,otherWaiter()];
 await automaticSwitch(x.options);later(x,1);
 source.snapshot.limits.windows[0].used=100;
 for(const t of chats)Object.assign(t,{status:'idle',lastTurnStatus:'failed',lastTurnCompletedAtMs:missing?null:now+59000,lastTurnErrorCode:t.id==='other'?'network':'usageLimitExceeded'});
 let calls=0;
 x.options.switchAccount=async(id,threadId,resume,beforeTurnId,email,batch)=>{
  calls++;assert.deepEqual(batch,{a:'olda',b:'oldb'});assert.equal(id,3-from);
  return runSwitch({state:x.state,id,threadId,batch,automatic:true,expectedEmail:dest.email,beforeTurnId,apply:()=>{},save:async()=>{},
   request:async()=>({ready:true,desktop:true,accounts:[{email:dest.email,current:true}],receipt:{planId:'p',items:Object.entries(batch).map(([threadId,original])=>({threadId,original,message:'msg'+threadId,turn:'new'+threadId,state:'Resumed'}))}})});
 };
 await automaticSwitch(x.options);await automaticSwitch(x.options);
 assert.equal(calls,1);assert.equal(x.state.lastSwitch.status,'complete');assert.equal(x.state.lastSwitch.receipt.items.length,2);
});
test('partial group receipt never confirms a batch',async()=>{
 const x=setup(),email=x.state.slots[1].email;
 const result=await runSwitch({state:x.state,id:2,threadId:'a',batch:{a:'x',b:'y'},automatic:true,expectedEmail:email,apply:()=>{},save:async()=>{},
 request:async()=>({ready:true,desktop:true,accounts:[{email,current:true}],receipt:{planId:'p',items:[{threadId:'a',original:'x',message:'m',turn:'n',state:'Resumed'}]}})});
 assert.equal(result.ok,false);assert.equal(result.code,'receipt_missing');
});

import {commitState,createStateWriter} from '../state-writer.mjs';
import * as disk from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as fileJoin} from 'node:path';
test('sharing denial retries rename within queue; permanent failure keeps previous snapshot',async()=>{
 const folder=await disk.mkdtemp(fileJoin(tmpdir(),'monitor-writer-'));
 const path=fileJoin(folder,'data'),tmp=fileJoin(folder,'temp');
 try{
  await disk.writeFile(path,'original');
  let n=0;const order=[];
  const save=createStateWriter(value=>commitState(tmp,path,value,async(a,b)=>{
   order.push(await disk.readFile(a,'utf8'));
   if(n++<2)throw Object.assign(Error(),{code:'EPERM'});
   await disk.rename(a,b);
  },async()=>{}));
  await Promise.all([save('A'),save('B')]);assert.deepEqual(order,['A','A','A','B']);
  let failed=0;
  await assert.rejects(commitState(tmp,path,'C',async()=>{failed++;throw Object.assign(Error(),{code:'EBUSY'})},async()=>{}),{code:'EBUSY'});
  assert.equal(failed,8);assert.equal(await disk.readFile(path,'utf8'),'B');
  assert.deepEqual(await disk.readdir(folder),['data']);
 }finally{await disk.rm(folder,{recursive:true,force:true})}
});
test('failed reservation does not mark a never sent attempt; next cycle dispatches once',async()=>{
 const x=setup(),save=x.options.save;
 x.options.save=async()=>{throw Object.assign(Error(),{code:'EPERM'})};
 await assert.rejects(automaticSwitch(x.options),{code:'EPERM'});
 assert.equal(x.calls.length,0);assert.equal(Object.keys(x.state.automation.attempts).length,0);
 x.options.save=save;await automaticSwitch(x.options);await automaticSwitch(x.options);
 assert.equal(x.calls.length,1);
});
test('second failed save does not send and restores the previous outcome',async()=>{
 const x=setup(),original={status:'complete'};
 x.state.lastSwitch=original;
 const result=await runSwitch({state:x.state,id:2,threadId:'chat',automatic:true,request:assert.fail,apply:assert.fail,save:async()=>{throw Error('locked')}});
 assert.equal(result.code,'not_dispatched');assert.equal(x.state.lastSwitch,original);
});
test('unidentified account during discovery does not lose the saved queue',async()=>{
 const x=waitingSetup();await automaticSwitch(x.options);const queued=structuredClone(x.state.automation.waitingContinuation);
 x.state.activeEmail=null;later(x,1);await automaticSwitch(x.options);
 assert.deepEqual(x.state.automation.waitingContinuation,queued);assert.equal(x.calls.length,0);
 x.state.activeEmail=x.state.slots[0].email;later(x,40);x.state.slots[2].snapshot.limits.windows[0].used=10;
 await automaticSwitch(x.options);assert.equal(x.calls.length,1);
});

test('two quota failures and a third active cannot select the active sibling',async()=>{
 for(const phase of ['notLoaded','systemError','idle']){
  const x=setup();x.options.allowedIds=[1,2];x.state.slots[0].snapshot.limits.windows[0].used=75;
  const turns=['one','two','three'].map(id=>({id,status:'active',lastTurnStatus:'inProgress',lastTurnId:'old'+id,lastTurnStartedAtMs:now-600000}));
  x.switcher.threads=turns;await automaticSwitch(x.options);
  x.state.slots[0].snapshot.limits.windows[0].used=100;later(x,1);
  const fail=(t,status)=>Object.assign(t,{status,lastTurnStatus:'failed',lastTurnErrorCode:'usageLimitExceeded',lastTurnCompletedAtMs:x.options.now-1000});
  fail(turns[0],phase);fail(turns[1],phase);
  await automaticSwitch(x.options);assert.deepEqual(x.calls,[]);
  later(x,2);fail(turns[2],'idle');
  const receipts=[];
  x.options.switchAccount=async(id,t,resume,old,email,batch)=>{receipts.push(batch);x.state.lastSwitch={status:'complete'}};
  await automaticSwitch(x.options);await automaticSwitch(x.options);
  assert.deepEqual(receipts,[{one:'oldone',two:'oldtwo',three:'oldthree'}]);
 }
});
test('a later sibling cannot invalidate an exact automatic receipt, but weaker evidence is rejected',async()=>{
 for(const mode of ['exact','wrong-message','wrong-turn','manual']){
  const state={slots:[{id:2,email:'dest'}]};
  const initial={planId:'p',original:'old',message:'msg',turn:'next'};
  const result=await runSwitch({state,id:2,threadId:'a',automatic:mode!=='manual',beforeTurnId:'old',expectedEmail:'dest',save:async()=>{},apply:()=>{},wait:async()=>{},requireReceipt:true,
   request:async()=>({accounts:[{email:'dest',current:true}],receipt:initial,threads:[
    {id:'a',status:'idle',lastTurnStatus:'completed',lastTurnId:mode==='wrong-turn'?'other':'next',lastMessageId:mode==='wrong-message'?'bad':'msg'},
    {id:'b',status:'active',lastTurnStatus:'inProgress'}]})});
  assert.equal(result.ok,mode==='exact');
 }
});

for(const mode of ['exact','old','wrong','no-source','unknown-end','not-exhausted'])test('2 to 1 short turn during sample interval '+mode,async()=>{
 const x=setup();x.options.allowedIds=[1,2];x.state.activeEmail=x.state.slots[1].email;
 x.state.slots[0].snapshot.limits.windows[0].used=25;
 const main={id:'a',lastTurnId:'one',status:'active',lastTurnStatus:'inProgress',lastTurnStartedAtMs:now-60000};
 const brief={id:'b',lastTurnId:'previous',status:'idle',lastTurnStatus:'completed',lastTurnStartedAtMs:now-120000};
 x.switcher.threads=[main,brief];await automaticSwitch(x.options);later(x,1);
 x.state.slots[1].snapshot.limits.windows[0].used=mode==='not-exhausted'?50:100;
 if(mode==='no-source')x.state.automation.observedTurns.b.sourceId=1;
 Object.assign(main,{status:'systemError',lastTurnStatus:'failed',lastTurnErrorCode:'usageLimitExceeded',lastTurnCompletedAtMs:now+54000});
 Object.assign(brief,{lastTurnId:'two',lastTurnStartedAtMs:mode==='old'?now-1000:now+500,
    lastTurnStatus:'failed',lastTurnErrorCode:mode==='wrong'?'networkError':'usageLimitExceeded',
    lastTurnCompletedAtMs:mode==='unknown-end'?null:now+50000});
 const batches=[];
 x.options.switchAccount=async(id,t,resume,old,email,batch)=>{assert.equal(id,1);batches.push(batch);x.state.lastSwitch={status:'complete'}};
 await automaticSwitch(x.options);await automaticSwitch(x.options);
 if(mode==='exact')assert.deepEqual(batches,[{a:'one',b:'two'}]);
 else assert.equal(batches.some(group=>group?.b),false);
});

test('verified launch timeout pauses without clearing the automation preference',async()=>{
 const x=setup();
 x.options.switchAccount=async()=>{x.state.lastSwitch={automatic:true,phase:'Launching',accountApplied:true,
   errorCode:'TimeoutException',planId:'p',receipt:{planId:'p'},recoverUntil:now+900000,status:'error'};};
 await automaticSwitch(x.options);
 assert.equal(x.state.automation.enabled,true);
 assert.equal(x.state.automation.status,'waiting');
 assert.match(x.state.automation.message,/připojení/);
});
