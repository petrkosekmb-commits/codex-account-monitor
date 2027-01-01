import test from 'node:test';
import assert from 'node:assert/strict';
import {runSwitch} from '../switch-flow.mjs';
test('account-only confirms the target without requesting or claiming continuation',async()=>{
 const state={},calls=[];
 const result=await runSwitch({state,id:2,accountOnly:true,expectedEmail:'target-fixture',save:async()=>{},request:async method=>{calls.push(method);return {accounts:[{current:true,email:'target-fixture'}],pending:null,threads:[]};},apply:()=>{}});
 assert.equal(result.ok,true);assert.deepEqual(calls,['switch']);assert.equal(state.lastSwitch.continuationStatus,'not_requested');assert.equal(state.lastSwitch.confirmedTurnId,undefined);
});
test('account-only cannot conceal an unresolved transition',async()=>{
 const state={};const result=await runSwitch({state,id:2,accountOnly:true,expectedEmail:'target-fixture',save:async()=>{},request:async()=>({accounts:[{current:true,email:'target-fixture'}],pending:{}}),apply:()=>{}});
 assert.equal(result.ok,false);assert.equal(state.lastSwitch.accountStatus,'unconfirmed');
});

test('partial failure refreshes the applied account and retains the pending plan',async()=>{
  const state={activeEmail:'old-fixture'},calls=[];
  const outcome=await runSwitch({state,id:2,threadId:'chat',save:async()=>{},
    request:async method=>{calls.push(method);if(method==='switch')throw new Error('Resume timeout');return {email:'new-fixture',pending:{accountApplied:true}};},
    apply:view=>{state.activeEmail=view.email;state.pending=view.pending;}});
  assert.equal(outcome.ok,false);assert.equal(state.activeEmail,'new-fixture');
  assert.equal(state.pending.accountApplied,true);assert.equal(state.lastSwitch.status,'error');
  assert.deepEqual(calls,['switch','status']);
});
test('resuming an existing plan calls resume once and clears the pending state on success',async()=>{
  const state={},calls=[];let saves=0;
  const outcome=await runSwitch({state,id:2,threadId:'chat',resume:true,save:async()=>{saves++;},
    request:async(method,thread)=>{calls.push([method,thread]);return {pending:null,threads:[{id:"chat",lastTurnId:"continued",lastTurnStatus:"completed",status:"idle"}]};},apply:view=>{state.pending=view.pending;}});
  assert.equal(outcome.ok,true);assert.equal(state.pending,null);assert.equal(state.lastSwitch.phase,'Finished');
  assert.deepEqual(calls,[['resume','chat']]);assert.equal(saves,3);
});
test('unknown send result never retries the switch or continuation automatically',async()=>{
  const calls=[],state={};
  await runSwitch({state,id:1,save:async()=>{},request:async method=>{calls.push(method);throw new Error('Disconnected');},apply:()=>{throw new Error('Must not apply');}});
  assert.deepEqual(calls,['switch','status']);assert.equal(state.lastSwitch.status,'error');
});

test('an unchanged old completed turn is not evidence that continuation ran',async()=>{
 const state={},calls=[];const result=await runSwitch({state,id:2,threadId:'chat',beforeTurnId:'old',save:async()=>{},wait:async()=>{},
 request:async method=>{calls.push(method);return {threads:[{id:'chat',lastTurnId:'old',lastTurnStatus:'completed',status:'idle'}]};},apply:()=>{}});
 assert.equal(result.ok,false);assert.equal(calls.filter(x=>x==='switch').length,1);assert.match(state.lastSwitch.error,/nový tah/);
});
test('continuation failing after 55 seconds remains a failure, not a successful switch',async()=>{
 const state={};let ticks=0;const snapshot=()=>({threads:[{id:'chat',lastTurnId:'new',lastTurnStatus:ticks>=11?'failed':'inProgress',status:ticks>=11?'systemError':'active'}]});
 const result=await runSwitch({state,id:2,threadId:'chat',save:async()=>{},wait:async()=>{ticks++;},request:async()=>snapshot(),apply:()=>{}});
 assert.equal(result.ok,false);assert.equal(ticks,11);assert.match(state.lastSwitch.error,/selhalo/);
});
test('wrong active account is rejected even when a new turn completed',async()=>{
 const state={};const result=await runSwitch({state,id:2,threadId:'chat',expectedEmail:'target-fixture',save:async()=>{},
 request:async()=>({accounts:[{current:true,email:'other-fixture'}],threads:[{id:'chat',lastTurnId:'new',lastTurnStatus:'completed'}]}),apply:()=>{}});
 assert.equal(result.ok,false);assert.match(state.lastSwitch.error,/Cílový účet/);
});
test('delayed desktop snapshot is awaited without sending a second continuation',async()=>{
 let requests=0;const state={};const result=await runSwitch({state,id:2,threadId:'chat',beforeTurnId:'old',save:async()=>{},wait:async()=>{},
 request:async method=>{if(method==='switch')requests++;return {threads:[{id:'chat',lastTurnId:method==='switch'?'old':'new',lastTurnStatus:'completed',status:'idle'}]};},apply:()=>{}});
 assert.equal(result.ok,true);assert.equal(requests,1);
});

test('temporary history snapshot gap recovers without resending continuation',async()=>{
 let calls=0,sends=0;const state={};const result=await runSwitch({state,id:4,threadId:'chat',beforeTurnId:'old',save:async()=>{},wait:async()=>{},apply:()=>{},request:async method=>{
 if(method==='switch')sends++;calls++;return {threads:calls===2?[]:[{id:'chat',lastTurnId:'new',lastTurnStatus:calls>=3?'completed':'inProgress',status:calls>=3?'idle':'active'}]};}});
 assert.equal(result.ok,true);assert.equal(sends,1);assert.equal(calls,3);
});
test('permanently missing snapshot remains unverified',async()=>{
 let calls=0;const state={};const result=await runSwitch({state,id:4,threadId:'chat',save:async()=>{},wait:async()=>{},apply:()=>{},request:async()=>({threads:++calls===1?[{id:'chat',lastTurnId:'new',lastTurnStatus:'inProgress',status:'active'}]:[]})});
 assert.equal(result.ok,false);assert.match(state.lastSwitch.error,/není dostupný/);assert.ok(calls<=33);assert.equal(state.lastSwitch.errorCode,'snapshot_missing');
});
test('actual changed turn remains rejected',async()=>{
 let calls=0;const state={};const result=await runSwitch({state,id:4,threadId:'chat',save:async()=>{},wait:async()=>{},apply:()=>{},request:async()=>({threads:[{id:'chat',lastTurnId:++calls===1?'new':'other',lastTurnStatus:'inProgress',status:'active'}]})});
 assert.equal(result.ok,false);assert.match(state.lastSwitch.error,/se změnil/);
});

for(const beforeTurnId of [undefined,'old']){
 test(`missing initial snapshot recovers with baseline ${beforeTurnId??'unknown'}`,async()=>{
  const calls=[],state={};
  const result=await runSwitch({state,id:2,threadId:'chat',beforeTurnId,save:async()=>{},wait:async()=>{},apply:()=>{},request:async method=>{
   calls.push(method);
   return {threads:calls.length===1?[]:[{id:'chat',lastTurnId:'new',lastTurnStatus:'completed',status:'idle'}]};
  }});
  assert.equal(result.ok,true);assert.deepEqual(calls,['switch','status']);
 });
}

test('initial snapshot gap followed by the old turn still waits for a new turn',async()=>{
 const calls=[],state={};
 const result=await runSwitch({state,id:2,threadId:'chat',beforeTurnId:'old',save:async()=>{},wait:async()=>{},apply:()=>{},request:async method=>{
  calls.push(method);const n=calls.length;
  return {threads:n===1||n===3?[]:[{id:'chat',lastTurnId:n<4?'old':'new',lastTurnStatus:'completed',status:'idle'}]};
 }});
 assert.equal(result.ok,true);assert.deepEqual(calls,['switch','status','status','status']);
});

test('permanently missing first snapshot is bounded and never resends',async()=>{
 const calls=[],state={};
 const result=await runSwitch({state,id:2,threadId:'chat',beforeTurnId:'old',save:async()=>{},wait:async()=>{},apply:()=>{},request:async method=>{
  calls.push(method);return {threads:[]};
 }});
 assert.equal(result.ok,false);assert.match(state.lastSwitch.error,/není doložené/);
 assert.equal(calls.filter(method=>method==='switch').length,1);assert.equal(calls.length,32);
});

test('a 12-second history gap recovers without duplicate continuation',async()=>{
 const state={};let reads=0,sends=0;
 const result=await runSwitch({state,id:2,threadId:'chat',beforeTurnId:'old',save:async()=>{},wait:async()=>{},apply:()=>{},request:async method=>{
  if(method==='switch')sends++;else reads++;
  return {threads:reads>0&&reads<=12?[]:[{id:'chat',lastTurnId:'new',lastTurnStatus:reads>12?'completed':'inProgress',status:reads>12?'idle':'active'}]};
 }});
 assert.equal(result.ok,true);assert.equal(sends,1);assert.equal(state.lastSwitch.confirmedTurnId,'new');assert.equal(state.lastSwitch.continuationStatus,'completed');
});

test('snapshot gap budget is shared between first and subsequent gaps',async()=>{
 const state={};let reads=0;let slept=0;
 const result=await runSwitch({state,id:2,threadId:'chat',save:async()=>{},wait:async ms=>{slept+=ms;},apply:()=>{},request:async method=>{
  if(method==='status')reads++;
  return {threads:reads===20?[{id:'chat',lastTurnId:'new',lastTurnStatus:'inProgress',status:'active'}]:[]};
 }});
 assert.equal(result.ok,false);assert.equal(slept,35000);assert.equal(state.lastSwitch.errorCode,'snapshot_missing');
});

for(const reason of ['account','approval'])test(`a later ${reason} change prevents confirmation`,async()=>{
 const state={};let reads=0,sends=0;
 const result=await runSwitch({state,id:2,threadId:'chat',expectedEmail:'target-fixture',save:async()=>{},wait:async()=>{},apply:()=>{},request:async method=>{
  if(method==='switch')sends++;else reads++;
  return {accounts:[{current:true,email:reads&&reason==='account'?'other-fixture':'target-fixture'}],threads:[{id:'chat',lastTurnId:'new',lastTurnStatus:reads?'completed':'inProgress',status:reads?'idle':'active',waiting:reads>0&&reason==='approval'}]};
 }});
 assert.equal(result.ok,false);assert.equal(sends,1);assert.equal(state.lastSwitch.errorCode,reason==='account'?'account_unconfirmed':'approval_pending');
});

test('another active chat prevents continuation confirmation',async()=>{
 const state={};
 const result=await runSwitch({state,id:2,threadId:'chat',save:async()=>{},apply:()=>{},wait:async()=>{},
 request:async()=>({threads:[{id:'chat',lastTurnId:'new',lastTurnStatus:'inProgress',status:'active'},{id:'other',lastTurnStatus:'inProgress',status:'active'}]})});
 assert.equal(result.ok,false);
 assert.equal(state.lastSwitch.errorCode,'multiple_active_chats');
});

import {recoverConfirmation} from '../switch-flow.mjs';
for(const mode of ['resume','different','no-receipt','read-gap','message-only'])test('bound continuation: '+mode,async()=>{
 const state={},calls=[],receipt={planId:'plan',message:'msg',original:'old',turn:mode==='message-only'?null:'new'};
 const request=async method=>{
   calls.push(method);
   if(mode==='read-gap'&&calls.length===2)throw Error('timeout');
   return {receipt:mode==='no-receipt'?null:receipt,threads:[{id:'a',lastMessageId:'msg',lastTurnId:mode==='different'?'other':'new',status:'idle',lastTurnStatus:mode==='read-gap'&&calls.length===1?'inProgress':'completed'}]};
 };
 const result=await runSwitch({state,id:2,threadId:'a',resume:true,requireReceipt:true,beforeTurnId:'old',expectedPlan:'plan',request,apply(){},save:async()=>{},wait:async()=>{}});
 assert.equal(result.ok,!['different','no-receipt'].includes(mode));assert.equal(calls.filter(x=>x!=='status').length,1);
});
test('read-only recovery binds account, plan, chat and turn after restart',()=>{
 const state={slots:[{id:2,email:'b'}],lastSwitch:{id:2,status:'requested',requestedAt:100,threadId:'a',receipt:{planId:'plan',original:'old',message:'msg',turn:'new'}}};
 const view={ready:true,desktop:true,accounts:[{email:'b',current:true}],threads:[{id:'a',lastTurnId:'new',status:'idle',lastTurnStatus:'completed'}]};
 assert.equal(recoverConfirmation(state,{...view,pending:{}},200),false);
 assert.equal(recoverConfirmation(state,{...view,accounts:[]},200),false);
 assert.equal(recoverConfirmation(state,view,200),true);assert.equal(state.lastSwitch.status,'complete');
});

import {confirmAccountLaunch,finishAccountLaunch} from '../switch-flow.mjs';
function launchCase(){
 const state={slots:[{id:1,email:'a'}],lastSwitch:{id:1,phase:'Launching',status:'error',accountApplied:true,error:'failed'}};
 const view={ready:true,desktop:true,pending:{phase:'Launching',id:'plan',accountApplied:true,targetEmail:'a',chats:[]},accounts:[{email:'a',current:true}]};
 return {state,view};
}
test('0.3.0 manual reopen acknowledges only the exact pending launch without a new switch',async()=>{
 const {state,view}=launchCase(),calls=[];
 const result=await confirmAccountLaunch(state,view,async(method,args)=>{
   calls.push([method,args]);return {...view,pending:null,receipt:{accountOnly:true,planId:'plan'}};
 },async()=>{});
 assert.deepEqual(calls,[['confirm-launch',{expectedPlan:'plan'}]]);
 assert.equal(result.pending,null);assert.equal(state.lastSwitch.status,'complete');
 assert.equal(state.lastSwitch.continuationStatus,'not_requested');assert.ok(!state.lastSwitch.error);
 assert.equal(await confirmAccountLaunch(state,view,()=>assert.fail(),async()=>{}),null);
});
for(const what of ['offline','wrong-account','unapplied','chat','plan','phase','mismatch'])test('no launch acknowledgement for '+what,async()=>{
 const {state,view}=launchCase();
 if(what==='offline')view.desktop=false;
 if(what==='wrong-account')view.accounts[0].current=false;
 if(what==='unapplied')view.pending.accountApplied=false;
 if(what==='chat')view.pending.chats.push({id:'c'});
 if(what==='plan')state.lastSwitch.planId='other';
 if(what==='phase')view.pending.phase='Resuming';
 if(what==='mismatch')view.pending.targetEmail='b';
 assert.equal(await confirmAccountLaunch(state,view,()=>assert.fail(),async()=>{}),null);
});
test('acknowledgement lost after durable save does not restart app or send continuation',async()=>{
 const {state,view}=launchCase();
 await assert.rejects(confirmAccountLaunch(state,view,async()=>{throw Error('offline')},async()=>{}));
 assert.equal(finishAccountLaunch(state,view),false);
 assert.equal(finishAccountLaunch(state,{...view,pending:null}),true);
});

import {retireLaunch,finishRetiredLaunch,newerWork} from '../switch-flow.mjs';
function stalledChat(){
 const {state,view}=launchCase();
 state.automation={status:'error',enabled:false};
 Object.assign(state.lastSwitch,{threadId:'chat',requestedAt:100,planId:'plan',receipt:{planId:'plan',original:'original',message:'unsent',turn:null}});
 view.pending.chats=[{id:'chat',state:'Pending',originalTurnId:'original',continueMessageId:'unsent'}];
 view.threads=[{id:'chat',lastTurnId:'later',lastTurnStartedAtMs:150,lastMessageId:'manual',resumeState:'resumed'}];
 return {state,view};
}
test('new user work retires only an unsent launch, without a switch or delivery claim',async()=>{
 const {state,view}=stalledChat(),calls=[];
 const result=await retireLaunch(state,view,async(action,args)=>{
   calls.push([action,args]);return {...view,pending:null,receipt:{planId:'plan',action}};
 },async()=>{});
 assert.equal(result.pending,null);
 assert.deepEqual(calls,[['retire-launch',{expectedPlan:'plan',threadId:'chat',original:'original',message:'unsent'}]]);
 assert.equal(state.lastSwitch.accountStatus,'confirmed');
 assert.equal(state.lastSwitch.continuationStatus,'superseded');
 assert.equal(state.automation.enabled,false);
 assert.equal(await retireLaunch(state,view,assert.fail,assert.fail),null);
});
for(const mode of ['unconfirmed','sending','wrong-plan','wrong-chat','wrong-target','offline','other-turn','same-message','waiting','same-turn','old','multiple','resuming','sent','no-owner','missing-time']){
 test('do not retire: '+mode,async()=>{
  const {state,view}=stalledChat(),c=view.pending.chats[0],t=view.threads[0];
  if(mode==='unconfirmed')c.state='Unconfirmed';
  if(mode==='sending')c.state='Sending';
  if(mode==='wrong-plan')state.lastSwitch.receipt.planId='different';
  if(mode==='wrong-chat')c.id='another';
  if(mode==='wrong-target')view.accounts[0].email='wrong';
  if(mode==='offline')view.desktop=false;
  if(mode==='other-turn')c.originalTurnId='other';
  if(mode==='same-message')t.lastMessageId='unsent';
  if(mode==='waiting')t.waiting=true;
  if(mode==='same-turn')t.lastTurnId='original';
  if(mode==='old')t.lastTurnStartedAtMs=50;
  if(mode==='multiple')view.pending.chats.push(c);
  if(mode==='resuming')view.pending.phase='Resuming';
  if(mode==='sent')state.lastSwitch.receipt.turn='later';
  if(mode==='no-owner')t.resumeState=null;
  if(mode==='missing-time')delete t.lastTurnStartedAtMs;
  assert.equal(newerWork(state,view),false);
  assert.equal(await retireLaunch(state,view,assert.fail,assert.fail),null);
  if(['sending','unconfirmed','wrong-plan','wrong-target','sent','offline'].includes(mode))
    assert.equal(await retireLaunch(state,view,assert.fail,assert.fail,'plan'),null);
 });
}
test('manual skip needs the exact plan and never sends the queued message',async()=>{
 const {state,view}=stalledChat();view.threads=[];
 assert.equal(await retireLaunch(state,view,assert.fail,assert.fail,'other'),null);
 await retireLaunch(state,view,async action=>{
   assert.equal(action,'skip-launch');return {...view,pending:null,receipt:{planId:'plan',action}};
 },async()=>{},'plan');
 assert.equal(state.lastSwitch.continuationStatus,'skipped');
});
test('a lost acknowledgement only settles when the pending plan is gone on the target',async()=>{
 const {state,view}=stalledChat();
 await assert.rejects(retireLaunch(state,view,async()=>{throw Error('offline')},async()=>{}));
 assert.equal(finishRetiredLaunch(state,view),false);
 assert.equal(finishRetiredLaunch(state,{...view,pending:null,accounts:[]}),false);
 assert.equal(finishRetiredLaunch(state,{...view,pending:null}),true);
 assert.equal(state.lastSwitch.continuationStatus,'superseded');
});

import {reconcileIdleApply} from '../switch-flow.mjs';
function interrupted(){
 const state={automation:{enabled:true},slots:[{id:1,email:'source'},{id:2,email:'target'}],
   lastSwitch:{planId:'id',id:2,sourceId:1,status:'error',phase:'Applying',accountApplied:false,error:'stack',errorCode:'desktop_busy'}};
 const view={ready:true,desktop:true,accounts:[{email:'source',current:true},{email:'target',current:false}],
   pending:{id:'id',phase:'Applying',accountApplied:false,targetEmail:'target',chats:[]}};
 return {state,view};
}
for(const outcome of ['target','unchanged'])test('interrupted apply confirms '+outcome+' without another switch',async()=>{
 const {state,view}=interrupted(),calls=[];
 if(outcome==='target')view.accounts.reverse().forEach((a,i)=>a.current=i===0);
 const result=await reconcileIdleApply(state,view,async(action,args)=>{
   calls.push([action,args]);return {...view,pending:null,receipt:{planId:'id',action,outcome}};
 },async()=>{});
 assert.deepEqual(calls,[['settle-apply',{expectedPlan:'id',sourceEmail:'source',targetEmail:'target',expectedOutcome:outcome}]]);
 assert.equal(result.pending,null);
 assert.equal(state.lastSwitch.status,outcome==='target'?'complete':'not_applied');
 assert.equal(state.lastSwitch.accountApplied,outcome==='target');
 assert.equal(state.lastSwitch.continuationStatus,'not_requested');
 assert.equal(state.lastSwitch.error,undefined);
 assert.equal(state.automation.enabled,true);
 assert.equal(await reconcileIdleApply(state,view,assert.fail,assert.fail),null);
});
for(const mode of ['unavailable','missing','ambiguous','other','different-plan','chat','lost-chat','already-applied','different-target','wrong-phase','closing-target','receipt']){
 test('never settle uncertain idle apply: '+mode,async()=>{
  const {state,view}=interrupted();
  if(mode==='unavailable')view.desktop=false;
  if(mode==='missing')view.accounts=[];
  if(mode==='ambiguous')view.accounts[1].current=true;
  if(mode==='other')view.accounts[0].email='other';
  if(mode==='different-plan')view.pending.id='new';
  if(mode==='chat')view.pending.chats=[{state:'Pending'}];
  if(mode==='lost-chat')state.lastSwitch.threadId='chat';
  if(mode==='already-applied')view.pending.accountApplied=true;
  if(mode==='different-target')view.pending.targetEmail='other';
  if(mode==='wrong-phase')view.pending.phase='Resuming';
  if(mode==='closing-target'){view.pending.phase=state.lastSwitch.phase='Closing';view.accounts[0].email='target';}
  if(mode==='receipt')state.lastSwitch.receipt={message:'existing'};
  assert.equal(await reconcileIdleApply(state,view,assert.fail,assert.fail),null);
 });
}
test('interrupted apply survives lost receipt without dispatching a second request',async()=>{
 const {state,view}=interrupted();let persisted;
 await assert.rejects(reconcileIdleApply(state,view,async()=>{throw Error('offline')},async()=>{persisted=structuredClone(state)}));
 assert.equal(await reconcileIdleApply(persisted,{...view,pending:null,accounts:[]},assert.fail,assert.fail),null);
 assert.ok(await reconcileIdleApply(persisted,{...view,pending:null},assert.fail,async()=>{}));
 assert.equal(persisted.lastSwitch.status,'not_applied');
});
test('a concurrent plan or wrong receipt cannot be claimed as successful',async()=>{
 const {state,view}=interrupted();
 await assert.rejects(reconcileIdleApply(state,view,async()=>({...view,pending:null,receipt:{action:'settle-apply',planId:'other',outcome:'unchanged'}}),async()=>{}));
 assert.equal(state.lastSwitch.status,'error');
});

import {canResetLaunch,resetLaunch} from '../switch-flow.mjs';
test('a refused resume keeps the original launch receipt across restart',async()=>{
 const {state,view}=stalledChat();
 const proof=structuredClone(state.lastSwitch);
 const saved=[];
 await runSwitch({state,id:1,threadId:'chat',resume:true,expectedPlan:'plan',beforeTurnId:'original',
   apply:()=>{},save:async()=>saved.push(structuredClone(state.lastSwitch)),request:async method=>{
     if(method==='status')return view;
     assert.equal(method,'resume');throw Object.assign(Error('rejected'),{code:'SwitchPreconditionException'});
   }});
 for(const l of saved){
   assert.equal(l.phase,'Launching');assert.equal(l.requestedAt,proof.requestedAt);
   assert.deepEqual(l.receipt,proof.receipt);assert.equal(l.planId,'plan');
 }
 assert.equal(state.lastSwitch.status,'error');assert.equal(newerWork(state,view),true);
});
test('reset does not rely on stale lastSwitch or a loaded thread, never retries a turn',async()=>{
 const {state,view}=stalledChat();
 state.lastSwitch={status:'error',phase:'Preparing'};view.desktop=false;view.threads=[];
 view.accounts=[{email:'source',current:true}];
 state.automation.waitingContinuation={threadId:'chat'};state.automation.attempts=['prior'];
 const ops=[];
 const result=await resetLaunch(state,view,async(action,args)=>{
   ops.push(action);
   assert.deepEqual(args,{expectedPlan:'plan',threadId:'chat',original:'original',message:'unsent'});
   return {...view,pending:null,receipt:{action,planId:'plan',target:false}};
 },async()=>ops.push('save'),'plan');
 assert.deepEqual(ops,['reset-launch','save']);assert.equal(result.pending,null);
 assert.equal(state.lastSwitch.accountStatus,'source_confirmed');assert.equal(state.lastSwitch.status,'reset');
 assert.equal(state.automation.enabled,false);assert.equal(state.automation.status,'off');
 assert.deepEqual(state.automation.attempts,['prior']);assert.equal(state.automation.waitingContinuation,null);
 assert.equal(await resetLaunch(state,result,assert.fail,assert.fail,'plan'),null);
});
test('reject stale, active, uncertain and mismatched reset results',async()=>{
 const {state,view}=stalledChat(),before=structuredClone(state);
 for(const change of [v=>v.ready=false,v=>v.switching=true,v=>v.pending.phase='Preparing',
    v=>v.pending.accountApplied=false,v=>v.pending.chats.push({}),v=>v.pending.chats[0].originalTurnId=null,
    ...['Sending','Unconfirmed','Failed'].map(s=>v=>v.pending.chats[0].state=s)]){
   const v=structuredClone(view);change(v);
   assert.equal(canResetLaunch(v),false);assert.equal(await resetLaunch(state,v,assert.fail,assert.fail,'plan'),null);
 }
 assert.equal(await resetLaunch(state,view,assert.fail,assert.fail,'other'),null);
 await assert.rejects(resetLaunch(state,view,async()=>({...view,pending:null,receipt:{action:'reset-launch',planId:'other',target:true}}),assert.fail,'plan'));
 assert.deepEqual(state,before);
});

test('abandon stalled resumption only for identical inactive plan without repeating delivery',async()=>{
 for(const size of [1,3]){
 const {state,view}=stalledChat();
 view.pending.phase='Resuming';view.pending.chats[0].state='Unconfirmed';
 for(let i=1;i<size;i++)view.pending.chats.push({...view.pending.chats[0],id:'chat'+i,state:'Pending'});
 const calls=[];
 const invoke=async(action,args)=>{
  calls.push(action);assert.equal(args.abandon,true);assert.equal(args.expectedPlan,'plan');
  return {...view,pending:null,receipt:{action,planId:'plan',target:true}};
 };
 for(const v of [{...view,switching:true},{...view,ready:false}])assert.equal(await resetLaunch(state,v,assert.fail,assert.fail,'plan'),null);
 assert.equal(await resetLaunch(state,view,assert.fail,assert.fail,'other'),null);
 await resetLaunch(state,view,invoke,async()=>{},'plan');
 assert.deepEqual(calls,['reset-launch']);assert.equal(state.lastSwitch.continuationStatus,'unconfirmed');
 }
});

import {delayedLaunch} from '../switch-flow.mjs';
function lateFixture(group=false){
  const one={id:'a',originalTurnId:'old',continueMessageId:'msg',state:'Pending'};
  const two={...one,id:'b',originalTurnId:'old2',continueMessageId:'msg2'};
  const pending={id:'plan',phase:'Launching',accountApplied:true,targetEmail:'target',chats:group?[two,one]:[one]};
  const view={ready:true,desktop:true,accounts:[{email:'target',current:true}],pending,threads:[]};
  const receipt=group?{planId:'plan',items:[]}:{planId:'plan',original:'old',message:'msg'};
  const lastSwitch={planId:'plan',requestedAt:1000,recoverUntil:901000,id:1,sourceId:2,threadId:'a',automatic:true,
    phase:'Launching',accountApplied:true,receipt,status:'error',errorCode:'TimeoutException',...(group?{batch:{a:'old',b:'old2'}}:{})};
  const state={lastSwitch,automation:{enabled:true},slots:[{id:1,email:'target'}]};
  return {state,view,lastSwitch,pending,receipt};
}
test('late desktop after nine minutes can only resume a matching unsent launch',()=>{
 for(const group of [false,true]){
   const x=lateFixture(group);
   assert.equal(delayedLaunch(x.state,x.view,541000).planId,'plan');
   assert.equal(delayedLaunch(x.state,x.view,901000),null);
   for(const mutate of [
     a=>a.lastSwitch.resumedAt=6000,a=>a.lastSwitch.recoveryCancelled=true,a=>a.state.automation.enabled=false,
     a=>a.view.desktop=false,a=>a.view.desktopConflict=true,a=>a.view.accounts[0].current=false,
     a=>a.pending.targetEmail='other',a=>a.pending.id='new',a=>a.receipt.turn='delivered',
     a=>a.pending.chats[0].state='Sending',a=>a.pending.chats[0].state='Unconfirmed',
     a=>a.pending.chats[0].originalTurnId='other',a=>a.lastSwitch.recoverUntil=undefined,
     a=>a.view.threads=[{id:'a',lastTurnId:'other'}],a=>a.view.threads=[{id:'a',waiting:true}]
   ]){const y=lateFixture(group);mutate(y);assert.equal(delayedLaunch(y.state,y.view,541000),null);}
 }
});
test('timeout persists bounded intent, then a late recovery claims the same plan before a single dispatch',async()=>{
 for(const group of [false,true]){
  const {state,view,lastSwitch}=lateFixture(group);
  const batch=lastSwitch.batch;
  delete state.lastSwitch;
  let time=1000,calls=0,saved;
  const opts={state,id:1,threadId:'a',batch,automatic:true,now:()=>time,beforeTurnId:'old',expectedEmail:'target',
    requireReceipt:true,save:async()=>{saved=structuredClone(state);},apply:()=>{},request:async method=>{
      if(method==='status')return view;
      if(method==='switch'){state.lastSwitch={...lastSwitch};delete state.lastSwitch.recoverUntil;}
      else {assert.equal(method,'resume');assert.equal(saved.lastSwitch.resumedAt,time);calls++;}
      throw Object.assign(new Error('timeout'),{code:'TimeoutException'});
    }};
  await runSwitch(opts);
  time+=540000;
  assert.equal(delayedLaunch(saved,view,time).planId,'plan');
  await runSwitch({...opts,resume:true,expectedPlan:'plan'});
  assert.equal(calls,1);assert.equal(delayedLaunch(saved,view,time),null);
  assert.equal(saved.lastSwitch.sourceId,2);assert.equal(saved.lastSwitch.requestedAt,1000);
 }
});
