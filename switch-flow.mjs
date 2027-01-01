function failure(code,message){return Object.assign(new Error(message),{code});}
function assertAccount(view,expectedEmail){
  if(expectedEmail&&!view.accounts?.some(a=>a.current&&a.email?.toLowerCase()===expectedEmail.toLowerCase()))
    throw failure('account_unconfirmed','Cílový účet nebyl po přepnutí potvrzený.');
}
// Only a receipt bound to this plan may identify a continuation after restart.
export function receiptMatches(thread,receipt){
  return !!receipt?.original && !!receipt.message && !!thread?.lastTurnId &&
    thread.lastTurnId!==receipt.original &&
    (receipt.turn ? receipt.turn===thread.lastTurnId : receipt.message===thread.lastMessageId);
}
// A sibling may have started after delivery. Ignore it only for read-only
// confirmation when both independent identifiers and the destination match.
function exactDelivery(thread,receipt){
  return !!receipt?.planId&&!!receipt.turn&&receiptMatches(thread,receipt)&&
    thread.lastMessageId===receipt.message;
}
export function recoverConfirmation(state,view,now=Date.now()){
  const last=state.lastSwitch,proof=last?.receipt;
  if(last?.batch||!proof?.planId||view?.pending||!view?.desktop||!view.ready||last.status==='complete'||
    last.continuationStatus==='failed'||now-last.requestedAt>86400000)return false;
  const target=state.slots.find(s=>s.id===last.id);
  if(!target||!view.accounts?.some(a=>a.current&&a.email?.toLowerCase()===target.email.toLowerCase()))return false;
  const t=view.threads?.find(t=>t.id===last.threadId);
  if(last.planId&&proof.planId!==last.planId)return false;
  const exact=last.automatic&&last.planId===proof.planId&&exactDelivery(t,proof);
  if(!receiptMatches(t,proof)||view.threads.some(x=>x.waiting?(!last.automatic||!x.id||x.id===last.threadId):!exact&&x!==t&&(x.status==='active'||x.lastTurnStatus==='inProgress')))return false;
  const done=t.status==='idle'&&t.lastTurnStatus==='completed';
  const running=t.status==='active'&&t.lastTurnStatus==='inProgress'&&now-last.requestedAt>=90000;
  if(!done&&!running)return false;
  Object.assign(last,{status:'complete',phase:'Finished',accountStatus:'confirmed',continuationStatus:done?'completed':'running',confirmedTurnId:t.lastTurnId,verifiedAt:now});
  delete last.error;delete last.errorCode;
  return true;
}
// Only status reads may be retried. One shared budget bounds snapshot gaps.
export async function verifyContinuation({view,threadId,automatic=false,request,apply,wait=ms=>new Promise(r=>setTimeout(r,ms)),samples=18,beforeTurnId,expectedEmail,receipt}){
  let gapBudget=30;
  const inspect=()=>{
    assertAccount(view,expectedEmail);
    if(view.threads?.some(t=>t.waiting&&(!automatic||!t.id||t.id===threadId)))throw failure('approval_pending','Účet se změnil, ale Codex čeká na schválení nebo odpověď. Dokonči požadavek v chatu.');
    const matched=automatic&&expectedEmail&&!view.pending&&receipt?.original===beforeTurnId&&
      exactDelivery(view.threads?.find(t=>t.id===threadId),receipt);
    if(!matched&&view.threads?.some(t=>!t.waiting&&(t.status==='active'||t.lastTurnStatus==='inProgress')&&t.id!==threadId))
      throw failure('multiple_active_chats','Po přepnutí je současně rozpracovaný další chat. Pokračování nebylo potvrzené.');
    return view.threads?.find(t=>t.id===threadId);
  };
  const poll=async(ms)=>{
    await wait(ms);
    for(const delay of [5000,15000,30000,60000,null]){
      try{view=await request('status');break;}
      catch(error){if(delay===null)throw error;await wait(delay);}
    }
    apply(view);return inspect();
  };
  let initial=inspect();
  while(gapBudget>0&&(!initial?.lastTurnId||(beforeTurnId&&initial.lastTurnId===beforeTurnId))){
    gapBudget--;initial=await poll(1000);
  }
  if(beforeTurnId&&initial?.lastTurnId===beforeTurnId)
    throw failure('new_turn_unconfirmed','Účet se změnil, ale nový tah pokračování není potvrzený. Další zpráva nebyla odeslána.');
  if(!initial?.lastTurnId)throw failure('snapshot_missing','Účet se změnil, ale pokračování vybraného chatu není doložené. Ověř chat ručně.');
  if(receipt&&!receiptMatches(initial,receipt))throw failure('receipt_mismatch','Nová zpráva v chatu neodpovídá tomuto přechodu. Pokračování se neopakuje.');
  const turnId=initial.lastTurnId;
  for(let i=0;i<=samples;i++){
    let thread=inspect();
    while(gapBudget>0&&!thread?.lastTurnId){gapBudget--;thread=await poll(1000);}
    if(!thread?.lastTurnId)throw failure('snapshot_missing','Stav pokračování není dostupný ani po opakované kontrole. Další zpráva nebyla odeslána.');
    if(thread.lastTurnId!==turnId)throw failure('turn_changed','Stav pokračování se změnil; další zpráva nebyla odeslána. Ověř chat ručně.');
    if(['failed','interrupted'].includes(thread.lastTurnStatus)||thread.status==='systemError')
      throw failure('continuation_failed','Účet se změnil, ale pokračování chatu selhalo. Otevři chat a zkontroluj jeho chybu; automatika zprávu neopakuje.');
    if(thread.lastTurnStatus==='completed')return {turnId,status:'completed'};
    if(i===samples){
      if(thread.status==='active'&&thread.lastTurnStatus==='inProgress')return {turnId,status:'running'};
      throw failure('continuation_unconfirmed','Účet se změnil, ale běh pokračování není potvrzený. Ověř chat ručně.');
    }
    await poll(5000);
  }
}

export async function runSwitch({state,id,threadId,resume,batch,automatic=false,accountOnly=false,request,apply,save,now=Date.now,wait,beforeTurnId,expectedEmail,expectedPlan,requireReceipt=false}){
  const previous=state.lastSwitch,previousHistory=state.switchHistory;
  // A rejected resume may not produce a single helper progress event. Keep the
  // original checkpoint, including the source and receipt, through that gap.
  const samePlan=resume&&expectedPlan&&previous?.planId===expectedPlan&&previous.id===id&&
    previous.threadId===threadId&&previous.phase==='Launching'&&previous.accountApplied&&
    (!threadId||(batch&&previous.batch&&previous.receipt?.planId===expectedPlan&&
       Array.isArray(previous.receipt.items)&&previous.receipt.items.length===0&&
       Object.keys(batch).length===Object.keys(previous.batch).length&&Object.keys(batch).every(k=>batch[k]===previous.batch[k]))||
       (previous.receipt?.planId===expectedPlan&&previous.receipt.original===beforeTurnId&&!previous.receipt.turn));
  if(previous&&!samePlan)state.switchHistory=[...(state.switchHistory??[]),{...state.lastSwitch}].slice(-20);
  if(samePlan){
    state.lastSwitch={...previous,status:'requested',resumedAt:now()};
    delete state.lastSwitch.error;delete state.lastSwitch.errorCode;
  }else state.lastSwitch={id,threadId,automatic,...(batch?{batch}:{}),sourceId:state.slots?.find(s=>s.email.toLowerCase()===state.activeEmail?.toLowerCase())?.id,requestedAt:now(),status:'requested',phase:'Preparing',accountStatus:'unconfirmed',continuationStatus:'unconfirmed'};
  try{await save();}
  catch(error){
    state.lastSwitch=previous;
    state.switchHistory=previousHistory;
    if(automatic)return {ok:false,code:'not_dispatched'};
    throw error;
  }
  try{
    const result=await request(resume?'resume':'switch',threadId);
    apply(result);assertAccount(result,expectedEmail);
    if(accountOnly){
      if(!expectedEmail||result.pending)throw failure('account_unconfirmed','Samostatné přepnutí účtu není potvrzené.');
      state.lastSwitch={...state.lastSwitch,status:'complete',phase:'Finished',accountStatus:'confirmed',continuationStatus:'not_requested'};
      return {ok:true};
    }
    const receipt=result.receipt??state.lastSwitch.receipt;
    if(batch){
      const ids=Object.keys(batch),items=receipt?.items;
      if(!automatic||!expectedEmail||!result.ready||!result.desktop||result.pending||!receipt?.planId||
        (state.lastSwitch.planId&&receipt.planId!==state.lastSwitch.planId)||!Array.isArray(items)||items.length!==ids.length||
        new Set(items.map(i=>i.message)).size!==ids.length||new Set(items.map(i=>i.turn)).size!==ids.length||
        !ids.every(key=>items.some(i=>i.threadId===key&&i.original===batch[key]&&i.message&&i.turn&&i.turn!==i.original&&
          ['Resumed','Completed'].includes(i.state))))
          throw failure('receipt_missing','Nejsou potvrzená všechna pokračování. Zprávy se automaticky neopakují.');
      state.lastSwitch={...state.lastSwitch,receipt,status:'complete',phase:'Finished',accountStatus:'confirmed',continuationStatus:'confirmed'};
      return {ok:true};
    }
    if(requireReceipt&&(!receipt?.planId||!receipt.original||!receipt.message||receipt.original!==beforeTurnId||
        (expectedPlan&&expectedPlan!==receipt.planId)||(state.lastSwitch.planId&&state.lastSwitch.planId!==receipt.planId)||result.pending))
      throw failure('receipt_missing','Chybí potvrzení původního přechodu. Ověř stav chatu.');
    state.lastSwitch={...state.lastSwitch,receipt,phase:'VerifyingContinuation',accountStatus:expectedEmail?'confirmed':'unconfirmed'};await save();
    const confirmation=await verifyContinuation({view:result,threadId,automatic,request,apply,wait,beforeTurnId,expectedEmail,receipt});
    state.lastSwitch={...state.lastSwitch,status:'complete',phase:'Finished',continuationStatus:confirmation.status,confirmedTurnId:confirmation.turnId};
    return {ok:true};
  }catch(error){
    state.lastSwitch={...state.lastSwitch,status:'error',error:error.message,errorCode:error.code??'switch_unconfirmed',continuationStatus:error.code==='continuation_failed'?'failed':error.code==='approval_pending'?'waiting':'unconfirmed'};
    if(error.code==='account_unconfirmed')state.lastSwitch.accountStatus='unconfirmed';
    const failed=state.lastSwitch;
    // Only a new launch timeout can arm one delayed attempt. Never migrate old pending plans.
    if(!resume&&threadId&&error.code==='TimeoutException'&&failed.phase==='Launching'&&
       failed.planId&&failed.accountApplied&&failed.receipt?.planId===failed.planId&&!failed.receipt.turn){
      failed.recoverUntil=failed.requestedAt+15*60*1000;
    }
    try{apply(await request('status'));}catch{}
    return {ok:false,code:error.code};
  }finally{await save();}
}

// Finish only an already applied, chat-free launch. Never dispatch a switch or a turn.
export async function confirmAccountLaunch(state,view,request,save){
  const plan=view?.pending,last=state.lastSwitch;
  if(!view?.ready||!view.desktop||!plan?.id||!plan.accountApplied||plan.phase!=='Launching'||
     !Array.isArray(plan.chats)||plan.chats.length||last?.phase!=='Launching'||!last.accountApplied||
     last.threadId||last.status==='complete'||(last.planId&&last.planId!==plan.id))return null;
  const target=state.slots.find(s=>s.id===last.id)?.email?.toLowerCase();
  const matches=v=>v?.ready&&v.desktop&&v.accounts?.some(a=>a.current&&a.email?.toLowerCase()===target);
  if(!target||target!==plan.targetEmail?.toLowerCase()||!matches(view))return null;
  // Save the exact intent before acknowledging so recovery can survive process loss.
  last.planId=plan.id;last.confirmingLaunch=true;await save();
  const result=await request('confirm-launch',{expectedPlan:plan.id});
  if(!matches(result)||result.pending||result.receipt?.planId!==plan.id||!result.receipt.accountOnly)
    throw Error('Spuštění není potvrzené.');
  finishAccountLaunch(state,result);
  await save();
  return result;
}
export function finishAccountLaunch(state,view){
  const last=state.lastSwitch;
  if(!last?.confirmingLaunch||!last.planId||last.phase!=='Launching'||last.threadId||!last.accountApplied||
    view?.pending||!view?.desktop||!view.ready)return false;
  const target=state.slots.find(s=>s.id===last.id)?.email?.toLowerCase();
  if(!target||!view.accounts?.some(a=>a.current&&a.email?.toLowerCase()===target))return false;
  Object.assign(last,{phase:'Finished',status:'complete',accountStatus:'confirmed',
    continuationStatus:'not_requested',verifiedAt:Date.now(),recoveredLaunch:true});
  delete last.confirmingLaunch;delete last.error;delete last.errorCode;
  if(state.automation?.enabled)state.automation.message='Spuštění Codexu pod cílovým účtem bylo ověřeno.';
  return true;
}

// Manual release of an idle, unsent plan. The helper owns the durable plan
// and verifies the current source/target again under its operation lock.
export function canResetLaunch(view){
  const p=view?.pending,c=p?.chats?.[0];
  if(view?.ready&&!view.switching&&p?.id&&p.accountApplied===true&&
     (p.phase==='Resuming'||(p.phase==='Launching'&&p.chats?.length>1)))
    return Array.isArray(p.chats)&&p.chats.every(x=>!!(x?.id&&x.originalTurnId&&x.continueMessageId));
  return !!(view?.ready&&!view.switching&&p?.id&&p.accountApplied===true&&p.phase==='Launching'&&
    Array.isArray(p.chats)&&(!p.chats.length||(p.chats.length===1&&c?.state==='Pending'&&
    c.id&&c.originalTurnId&&c.continueMessageId)));
}
export async function resetLaunch(state,view,request,save,expectedPlan){
  if(!canResetLaunch(view)||view.pending.id!==expectedPlan)return null;
  const p=view.pending,c=p.chats[0],last=state.lastSwitch;
  const target=state.slots.find(s=>s.email&&s.email.toLowerCase()===p.targetEmail?.toLowerCase());
  if(!target)return null;
  const result=await request('reset-launch',{expectedPlan,...(p.phase==='Resuming'||p.chats.length>1?{abandon:true}:{}),threadId:c?.id??null,
    original:c?.originalTurnId??null,message:c?.continueMessageId??null});
  if(!result?.ready||result.pending||result.receipt?.planId!==expectedPlan||
      result.receipt.action!=='reset-launch'||typeof result.receipt.target!=='boolean')
    throw Error('Reset přechodu není potvrzený. Obnov přehled.');
  if(last)state.switchHistory=[...(state.switchHistory??[]),{...last}].slice(-20);
  state.lastSwitch={planId:expectedPlan,id:target.id,requestedAt:Date.now(),phase:'Finished',status:'reset',
    accountStatus:result.receipt.target?'confirmed':'source_confirmed',continuationStatus:p.phase==='Resuming'?'unconfirmed':c?'skipped':'not_requested'};
  if(state.automation){
    state.automation.waitingContinuation=null;state.automation.retry=null;
    if(!state.automation.enabled){
      state.automation.status='off';
      state.automation.message='Přechod byl zrušen. Automatické přepínání zůstává vypnuté.';
    }
  }
  await save();
  return result;
}

// A status sample may wake the original plan, never create a second switch.
export function delayedLaunch(state,view,now=Date.now()){
  const l=state.lastSwitch,p=view?.pending,r=l?.receipt,chats=p?.chats;
  if(!l?.threadId||l.status!=='error'||l.errorCode!=='TimeoutException'||l.resumedAt!=null||
     !Number.isFinite(l.requestedAt)||!Number.isFinite(l.recoverUntil)||now<l.requestedAt||
     now>=l.recoverUntil||l.recoverUntil!==l.requestedAt+15*60*1000||
     (l.automatic&&!state.automation?.enabled)||l.recoveryCancelled||view?.desktopConflict||
     !p?.id||p.id!==l.planId||p.phase!=='Launching'||l.phase!=='Launching'||
     !p.accountApplied||!l.accountApplied||r?.planId!==p.id||r.turn||
     !Array.isArray(chats)||!chats.length||!verifiedTarget(state,view)||
     !view.accounts.some(a=>a.current&&a.email?.toLowerCase()===p.targetEmail?.toLowerCase()))return null;
  const group=l.batch;
  if(group){
    if(!l.automatic||chats.length<2||Object.keys(group).length!==chats.length||
       !Array.isArray(r.items)||r.items.length||!group[l.threadId]||
       new Set(chats.map(c=>c.id)).size!==chats.length||
       new Set(chats.map(c=>c.continueMessageId)).size!==chats.length)return null;
  }else if(!unsentLaunch(state,view))return null;
  for(const c of chats){
    if(!c.id||!c.originalTurnId||!c.continueMessageId||c.state!=='Pending'||
       (group&&group[c.id]!==c.originalTurnId))return null;
    const matches=(view.threads??[]).filter(t=>t.id===c.id);
    // An unloaded thread is opened by the helper. It checks the original turn again before sending.
    if(matches.length>1||matches.some(t=>t.waiting||t.status==='active'||t.lastTurnStatus==='inProgress'||
       (t.lastTurnId&&t.lastTurnId!==c.originalTurnId)))return null;
  }
  return {id:l.id,threadId:l.threadId,batch:group,planId:p.id,automatic:!!l.automatic};
}

// A newer turn supersedes a queued continuation. Never treat it as a receipt.
function verifiedTarget(state,view){
  const email=state.slots.find(s=>s.id===state.lastSwitch?.id)?.email?.toLowerCase();
  const active=view?.accounts?.filter(a=>a.current);
  return !!(view?.ready&&view.desktop&&email&&active?.length===1&&active[0].email?.toLowerCase()===email);
}
export function unsentLaunch(state,view){
  const p=view?.pending,l=state.lastSwitch,r=l?.receipt,c=p?.chats?.[0];
  return !!(p?.id&&p.accountApplied&&p.phase==='Launching'&&p.chats?.length===1&&
    c?.state==='Pending'&&c.id&&c.originalTurnId&&c.continueMessageId&&
    l?.phase==='Launching'&&l.accountApplied&&l.status!=='complete'&&l.planId===p.id&&l.threadId===c.id&&
    r?.planId===p.id&&!r.turn&&r.original===c.originalTurnId&&r.message===c.continueMessageId&&
    verifiedTarget(state,view)&&view.accounts.some(a=>a.current&&a.email.toLowerCase()===p.targetEmail?.toLowerCase()));
}
export function newerWork(state,view){
  if(!unsentLaunch(state,view))return false;
  const l=state.lastSwitch,threads=view.threads?.filter(t=>t.id===l.threadId);
  if(threads?.length!==1)return false;
  const t=threads[0];
  return !!(!t.waiting&&t.resumeState==='resumed'&&t.lastTurnId&&t.lastTurnId!==l.receipt.original&&
    t.lastMessageId&&t.lastMessageId!==l.receipt.message&&Number.isFinite(t.lastTurnStartedAtMs)&&
    t.lastTurnStartedAtMs>l.requestedAt);
}
export function finishRetiredLaunch(state,view){
  const l=state.lastSwitch,action=l?.retiringLaunch;
  if(!['retire-launch','skip-launch'].includes(action)||!l.planId||l.planId!==l.receipt?.planId||
     l.phase!=='Launching'||!l.accountApplied||!l.threadId||view?.pending||!verifiedTarget(state,view))return false;
  const outcome=action==='skip-launch'?'skipped':'superseded';
  Object.assign(l,{phase:'Finished',accountStatus:'confirmed',status:'complete',continuationStatus:outcome,verifiedAt:Date.now()});
  delete l.retiringLaunch;delete l.error;delete l.errorCode;
  if(state.automation?.status==='error'&&!state.automation.enabled){
    state.automation.status='off';
    state.automation.message='Účet byl ověřen. Pokračování se neodeslalo. Automatické přepínání zůstává vypnuté.';
  }
  return true;
}
export async function retireLaunch(state,view,request,save,skipPlan=null){
  if(!unsentLaunch(state,view))return null;
  const l=state.lastSwitch;
  if(skipPlan===null?!newerWork(state,view):skipPlan!==l.planId)return null;
  const action=skipPlan===null?'retire-launch':'skip-launch';
  l.retiringLaunch=action;
  await save();
  const result=await request(action,{expectedPlan:l.planId,threadId:l.threadId,original:l.receipt.original,message:l.receipt.message});
  if(result?.receipt?.planId!==l.planId||result.receipt.action!==action||!finishRetiredLaunch(state,result))
    throw Error('Dokončení přechodu není ověřené.');
  await save();
  return result;
}

// The desktop can come back before the helper persists the Applying checkpoint.
// Acknowledgement is restricted to chat-free plans. Never dispatch a switch here.
function idleIdentity(state,view){
  const l=state.lastSwitch;
  if(!view?.ready||!view.desktop||!l?.planId||l.threadId||l.receipt?.message||l.accountApplied!==false||
     !['requested','error'].includes(l.status)||!['Closing','Applying'].includes(l.phase))return null;
  const sourceEmail=state.slots.find(a=>a.id===l.sourceId)?.email;
  const targetEmail=state.slots.find(a=>a.id===l.id)?.email;
  const active=view.accounts?.filter(a=>a.current);
  if(!sourceEmail||!targetEmail||sourceEmail.toLowerCase()===targetEmail.toLowerCase()||active?.length!==1)return null;
  const current=active[0].email?.toLowerCase();
  const expectedOutcome=current===sourceEmail.toLowerCase()?'unchanged':
    l.phase==='Applying'&&current===targetEmail.toLowerCase()?'target':null;
  return expectedOutcome?{expectedPlan:l.planId,sourceEmail,targetEmail,expectedOutcome}:null;
}
function finishIdleApply(state,view){
  const l=state.lastSwitch,proof=l?.settlingApply;
  if(!proof||view?.pending)return false;
  const identity=idleIdentity(state,view);
  if(!identity||identity.expectedPlan!==proof.planId||identity.expectedOutcome!==proof.outcome)return false;
  const changed=proof.outcome==='target';
  Object.assign(l,{phase:'Finished',status:changed?'complete':'not_applied',accountApplied:changed,
    accountStatus:changed?'confirmed':'source_confirmed',continuationStatus:'not_requested',verifiedAt:Date.now()});
  if(!changed)l.reasonCode=l.errorCode;
  delete l.settlingApply;delete l.error;delete l.errorCode;
  if(!state.automation?.enabled&&state.automation?.status==='error'){
    state.automation.status='off';
    state.automation.message=changed?'Cílový účet byl ověřen. Automatika zůstává vypnutá.':'Zůstal aktivní původní účet. Automatika zůstává vypnutá.';
  }
  return true;
}
export async function reconcileIdleApply(state,view,request,save){
  const p=view?.pending,l=state.lastSwitch;
  if(!p){
    if(!finishIdleApply(state,view))return null;
    await save();return view;
  }
  const args=idleIdentity(state,view);
  if(!args||p.id!==args.expectedPlan||p.phase!==l.phase||p.accountApplied!==false||
     !Array.isArray(p.chats)||p.chats.length||p.targetEmail?.toLowerCase()!==args.targetEmail.toLowerCase())return null;
  const action='settle-apply';
  l.settlingApply={planId:p.id,outcome:args.expectedOutcome};
  await save();
  const result=await request(action,args);
  if(result?.receipt?.planId!==p.id||result.receipt.action!==action||result.receipt.outcome!==args.expectedOutcome||
     !finishIdleApply(state,result))throw Error('Výsledek změny účtu se zatím nepodařilo ověřit.');
  await save();return result;
}
