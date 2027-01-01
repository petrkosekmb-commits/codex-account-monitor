import {recordAutomationDecision} from './automation-history.mjs';
import {availability,sameEmail,weeklyLimitExhausted} from './core.mjs';
import {currentChat} from './current-chat.mjs';

import {eligibleTargets} from './readiness.mjs';
export function automaticStandby(state,allowedIds,now=Date.now()){
  const source=state.slots.find(s=>sameEmail(s.email,state.activeEmail));
  if(!state.automation?.enabled||!source||!allowedIds.includes(source.id)||source.error||
      availability(source,now).status!=='available'||!source.snapshot.limits.windows.some(w=>w.used>=90))return null;
  return {sourceId:source.id,readyIds:eligibleTargets(state,source,allowedIds,now).map(s=>s.id)};
}

export async function automaticSwitch({state,switcher,save,switchAccount,allowedIds=[1,2,3,4],now=Date.now()}){
  const auto=state.automation??={enabled:false,attempts:{},status:'off'};
  let changed=false;
  const setWaiting=value=>{if(JSON.stringify(auto.waitingContinuation??null)!==JSON.stringify(value)){auto.waitingContinuation=value;changed=true;}};
  const pause=async message=>{auto.status=auto.enabled?'waiting':'off';auto.message=message;if(recordAutomationDecision(state,switcher,message,now)||changed)await save();return false;};
  if(!auto.enabled){setWaiting(null);return pause('Automatické přepínání je vypnuté.');}
  if(switcher?.pending)return pause('Přepínání blokuje nedokončený přechod ve fázi '+switcher.pending.phase+'. Ověř jeho stav v přehledu a obnov jej nebo zruš, pokud ještě nezměnil účet.');
  if(!switcher?.ready||!switcher.desktop||switcher.switching)return pause('Čekám na ověřené spojení s aplikací Codex.');
  // Keep observing all turn IDs, even while another conversation needs input.
  // Never send to a waiter, or replace a queued turn with a different chat.
  const work=(switcher.threads??[]).filter(t=>!t.waiting);
  const waitingReason='Nejdřív dokonči čekající schválení nebo odpověď v Codexu.';
  if(!work.length&&switcher.threads?.length)return pause(waitingReason);
  // Track the failure transition, not the start of a potentially long-running turn.
  const source=state.slots.find(s=>sameEmail(s.email,state.activeEmail));
  if(allowedIds.length<2||(source&&!allowedIds.includes(source.id))){
    setWaiting(null);
    return pause(allowedIds.length<2?'Zkontroluj nastavení účtů pro automatické přepínání.':'Aktivní účet je mimo automatické přepínání.');
  }
  if(!source)return pause('Právě používaný účet se nepodařilo určit.');
  const previous=auto.observedTurns??{};
  // Discovery gaps must not erase the in-progress turn needed to date a failure.
  const retained=Object.fromEntries(Object.entries(previous).filter(([,turn])=>
    Number.isFinite(turn?.seenAt)&&now-turn.seenAt<24*60*60*1000));
  auto.observedTurns={...retained,...Object.fromEntries((switcher.threads??[]).map(t=>{
    const old=previous[t.id];
    const same=!!old&&old.turnId===t.lastTurnId;
    const failed=['failed','interrupted'].includes(t.lastTurnStatus);
    const failedAt=failed?(same&&old.status==='inProgress'?now:same?old.failedAt:null):null;
    // Only a failure witnessed on this exact account is evidence when its
    // independent quota refresh is unavailable. Old failures are not inherited.
    const sameSource=same&&source&&old.sourceId===source.id;
    const quotaFailure=t.lastTurnStatus==='failed'&&t.lastTurnErrorCode==='usageLimitExceeded';
    const recentTransition=sameSource&&old.status==='inProgress'&&Number.isFinite(old.seenAt)&&
      now>=old.seenAt&&now-old.seenAt<=120000&&Number.isFinite(t.lastTurnCompletedAtMs)&&
      t.lastTurnCompletedAtMs>=old.seenAt-1000&&t.lastTurnCompletedAtMs<=now+1000;
    const knownExhaustion=t.lastTurnCompletedAtMs==null&&sameSource&&old.status==='inProgress'&&
      now>=old.seenAt&&now-old.seenAt<=120000&&availability(source,now).status==='exhausted'&&!source.error;
    // A short turn can start and fail between two observations of the same
    // chat. Require both timestamps and a fresh independent quota snapshot.
    const shortFailure=quotaFailure&&!same&&old?.sourceId===source.id&&old.status==='completed'&&
      !!old.turnId&&!!t.lastTurnId&&Number.isFinite(old.seenAt)&&now-old.seenAt<=120000&&
      Number.isFinite(t.lastTurnStartedAtMs)&&Number.isFinite(t.lastTurnCompletedAtMs)&&
      t.lastTurnStartedAtMs>old.seenAt&&t.lastTurnCompletedAtMs>=t.lastTurnStartedAtMs&&
      t.lastTurnCompletedAtMs<=now&&!source.error&&availability(source,now).status==='exhausted'&&
      source.snapshot.checkedAt>=t.lastTurnCompletedAtMs;
    const quotaFailedAt=shortFailure?now:quotaFailure&&sameSource?(recentTransition||knownExhaustion?now:old.quotaFailedAt??null):null;
    return [t.id,{turnId:t.lastTurnId,status:t.lastTurnStatus,failedAt,seenAt:now,sourceId:source?.id??null,quotaFailedAt}];
  }))};
  if(JSON.stringify(previous)!==JSON.stringify(auto.observedTurns))changed=true;
  if(auto.waitingContinuation&&auto.waitingContinuation.sourceId!==source?.id)setWaiting(null);

  const sourceStatus=availability(source,now).status;
  for(const [id,turn] of Object.entries(auto.observedTurns)){
    if(!Number.isFinite(turn.quotaFailedAt))continue;
    const recovered=sourceStatus==='available'&&!source.error&&source.snapshot.checkedAt>turn.quotaFailedAt;
    const superseded=work.some(t=>t.id!==id&&t.lastTurnStartedAtMs>turn.quotaFailedAt&&
      !Number.isFinite(auto.observedTurns[t.id]?.quotaFailedAt));
    if(recovered||superseded){turn.quotaFailedAt=null;changed=true;}
  }
  const already=t=>Object.values(auto.attempts??{}).some(a=>a.sourceId===source.id&&
    ((a.threadId===t.id&&a.turnId===t.lastTurnId)||a.batch?.[t.id]===t.lastTurnId));
  const quota=t=>!t.waiting&&['idle','systemError','notLoaded'].includes(t.status)&&t.lastTurnStatus==='failed'&&
    t.lastTurnErrorCode==='usageLimitExceeded'&&t.id&&t.lastTurnId;
  // A terminal quota failure may have a non-idle desktop status. Never fall
  // back to a lone still-running sibling while those turns are settling.
  const interrupted=Object.entries(auto.observedTurns).filter(([id,seen])=>
    id&&seen?.turnId&&seen.sourceId===source.id&&Number.isFinite(seen.quotaFailedAt)&&
    now>=seen.quotaFailedAt&&now-seen.quotaFailedAt<86400000&&
    !already({id,lastTurnId:seen.turnId}));
  const affected=interrupted.map(([id,seen])=>work.find(t=>t.id===id&&t.lastTurnId===seen.turnId));
  if(affected.some(t=>!t||!quota(t)))
    return pause('Čekám na ověření všech chatů přerušených limitem.');
  if(affected.length&&work.some(t=>t.status==='active'||t.lastTurnStatus==='inProgress'))
    return pause('Více chatů je rozpracovaných. Přepnutí by přerušilo další práci; nejdřív ji dokonči.');
  const held=auto.waitingContinuation?.batch;
  const group=held?{...held,...Object.fromEntries(affected.filter(t=>!Object.hasOwn(held,t.id)).map(t=>[t.id,t.lastTurnId]))}:(affected.length>1?Object.fromEntries(affected.map(t=>[t.id,t.lastTurnId])):null);
  const sameGroup=()=>Object.entries(group??{}).every(([id,turn])=>(switcher.threads??[]).some(t=>quota(t)&&t.id===id&&t.lastTurnId===turn));
  if(group&&!sameGroup()){
    if((switcher.threads??[]).some(t=>Object.hasOwn(group,t.id)&&(t.lastTurnId!==group[t.id]||t.lastTurnStatus==='completed')))setWaiting(null);
    return pause('Čekám na ověření všech chatů přerušených limitem.');
  }
  const first=auto.waitingContinuation?.threadId??affected[0]?.id;
  const resolved=group&&Object.hasOwn(group,first)?{thread:work.find(t=>t.id===first)}:
    affected.length===1&&!auto.waitingContinuation?{thread:affected[0]}:currentChat(work,auto.observedTurns);
  if(group&&(!resolved.thread||!Object.hasOwn(group,resolved.thread.id)))return pause('Výběr chatů se změnil.');
  const witnessed=resolved.thread&&auto.observedTurns[resolved.thread.id];
  const directFailure=resolved.thread?.lastTurnStatus==='failed'&&resolved.thread.lastTurnErrorCode==='usageLimitExceeded'&&
    witnessed?.sourceId===source.id&&Number.isFinite(witnessed.quotaFailedAt)&&
    now>=witnessed.quotaFailedAt&&now-witnessed.quotaFailedAt<24*60*60*1000&&
    // A successful later check of available quota supersedes the failure.
    !(sourceStatus==='available'&&!source.error&&source.snapshot.checkedAt>witnessed.quotaFailedAt);
  if(!directFailure&&(source.error||sourceStatus==='stale'||sourceStatus==='unknown'))return pause('Stav právě používaného účtu není ověřený. Čekám na úspěšnou kontrolu; vyčerpání zatím nelze potvrdit.');
  if(!directFailure&&sourceStatus!=='exhausted'){setWaiting(null);return pause('Právě používaný účet nemá potvrzené vyčerpání limitu.');}
  if(!directFailure&&source.snapshot.limits.windows.filter(w=>w.used>=100).every(w=>!w.resetsAt||w.resetsAt*1000<=now)){
    setWaiting(null);
    return pause('Termín obnovy uplynul. Čekám na nové ověření vyčerpání.');
  }
  const window=directFailure?source.id+':usageFailure:'+resolved.thread.lastTurnId:source.id+':'+source.snapshot.limits.windows.filter(w=>w.used>=100).map(w=>w.key+'@'+w.resetsAt).join(',');
  auto.attempts??={};
  const queued=auto.waitingContinuation;
  const queuedThread=(switcher.threads||[]).find(t=>t.id===queued?.threadId);
  if(queuedThread?.waiting)return pause(waitingReason);
  const newerWork=queued&&work.some(t=>t.id!==queued.threadId&&t.lastTurnId&&
    (t.lastTurnStartedAtMs>queued.queuedAt||(queued.observedTurnIds&&queued.observedTurnIds[t.id]!==t.lastTurnId)));
  if(queued&&(newerWork||queued.window!==window||now-queued.queuedAt>24*60*60*1000||
    (queuedThread?.lastTurnId&&(queuedThread.lastTurnId!==queued.turnId||queuedThread.lastTurnStatus==='completed')))){
    setWaiting(null);
    return pause('Původní čekání bylo zrušeno kvůli novému stavu chatu nebo limitu. Při další kontrole znovu určím rozpracovaný chat.');
  }
  // Remember only a previously eligible, exact turn. A missing snapshot is not
  // permission to resume another chat; manual work/account changes invalidate it.
  if(auto.waitingContinuation&&!queuedThread?.lastTurnId)return pause('Čekající chat se nyní ověřuje. Pokračování zůstává uložené.');
  const selected=auto.waitingContinuation?queuedThread:resolved.thread;
  if(work.some(t=>(t.status==='active'||t.lastTurnStatus==='inProgress')&&t.id!==selected?.id))return pause('Více chatů je rozpracovaných. Přepnutí by přerušilo další práci; nejdřív ji dokonči.');
  if(!selected)return pause(resolved.reason);
  if(!selected.id||switcher.threads.some(t=>t.waiting&&(!t.id||t.id===selected.id)))return pause(waitingReason);
  const turnIdentity=selected.lastTurnId;
  if(!turnIdentity)return pause('Čekám na ověření konkrétní rozpracované úlohy.');
  // A stale or deliberately stopped conversation is not permission to send a message.
  const seen=auto.observedTurns[selected.id];
  const lastChange=selected.lastTurnCompletedAtMs??seen?.failedAt??selected.lastTurnStartedAtMs;
  const recent=Number.isFinite(lastChange)&&now-lastChange<=120000&&lastChange<=now+1000;
  const active=selected.lastTurnStatus==='inProgress'||selected.status==='active';
  const limited=selected.goal==='usageLimited'||selected.lastTurnErrorCode==='usageLimitExceeded';
  if(!queued&&!directFailure&&!active&&!(limited&&recent))
    return pause('Přerušení nelze přiřadit k aktuálnímu limitu. Pokračování vyžaduje ruční volbu.');
  if(queued&&!active&&!limited&&!directFailure){setWaiting(null);return pause('Důvod přerušení se změnil. Zkontroluj chat.');}
  if(auto.retry?.turnId===turnIdentity&&auto.retry.after>now)
    return pause('Příprava se nezdařila. Vyčkám na další kontrolu bez odeslání zprávy.');
  const attemptKey=JSON.stringify([window,selected.id,turnIdentity]);
  const legacyAttempt=auto.attempts[window];
  // A legacy record has no turn identity. Only demonstrably newer work may pass.
  const legacyBlocks=legacyAttempt&&!(selected.lastTurnStartedAtMs>legacyAttempt.at);
  const alreadySent=already(selected);
  if(auto.attempts[attemptKey]||legacyBlocks||alreadySent){
    setWaiting(null);
    return pause('Tento vyčerpaný limit už vyvolal jeden pokus. Výsledek ověř ručně.');
  }
  if(selected.lastTurnId&&!auto.waitingContinuation)setWaiting({...(group?{batch:group}:{}),sourceId:source.id,window,threadId:selected.id,turnId:selected.lastTurnId,queuedAt:now,observedTurnIds:Object.fromEntries((switcher.threads||[]).filter(t=>t.id!==selected.id).map(t=>[t.id,t.lastTurnId??null]))});
  const candidates=eligibleTargets(state,source,allowedIds,now);
  const headroom=s=>Math.min(...s.snapshot.limits.windows.map(w=>100-w.used));
  candidates.sort((a,b)=>headroom(b)-headroom(a)||a.id-b.id);
  const target=candidates[0];
  if(!target&&state.slots.some(s=>allowedIds.includes(s.id)&&s.connected&&!s.error&&!s.requiresReauthentication&&availability(s,now).status==='exhausted'&&weeklyLimitExhausted(s)&&s.snapshot?.limits.resetCredits>0))return pause('Žádný účet nemá ověřený volný limit. Chcete použít uložený reset? Potvrďte jej na kartě vybraného účtu.');
  if(!target)return pause(auto.waitingContinuation?'Čekající chat je uložený. Jakmile bude dostupný ověřený volný účet, automatika naváže.':'Žádný připojený účet nemá ověřený volný zahrnutý limit.');
  const attempt={...(group?{batch:group}:{}),at:now,sourceId:source.id,targetId:target.id,threadId:selected.id,turnId:selected.lastTurnId??null};
  const reservedQueue=auto.waitingContinuation;
  auto.attempts[attemptKey]=attempt;auto.status='switching';auto.message='Přepínám na účet '+target.id+'.';
  setWaiting(null);
  // Persist before any side effect. A restart or unknown result must not resend it.
  try{
    recordAutomationDecision(state,switcher,auto.message,now);
    await save();
  }catch(e){
    // No dispatch is possible before this save completes.
    if(auto.attempts[attemptKey]===attempt)delete auto.attempts[attemptKey];
    if(state.automation===auto&&auto.enabled){auto.status='waiting';setWaiting(reservedQueue);}
    throw e;
  }
  // Disabling or replacing automation during persistence must cancel the
  // unsent operation. Its reserved attempt is safe to release before dispatch.
  if(!sameGroup()||!switcher.threads.some(t=>t.id===selected.id&&!t.waiting&&t.lastTurnId===turnIdentity)||
     switcher.threads.some(t=>!t.waiting&&t.id!==selected.id&&(t.status==='active'||t.lastTurnStatus==='inProgress'))||
     state.automation!==auto||!auto.enabled||!sameEmail(state.activeEmail,source.email)||
     !allowedIds.includes(source.id)||!eligibleTargets(state,source,allowedIds,now).includes(target)){
    if(auto.attempts[attemptKey]===attempt)delete auto.attempts[attemptKey];
    if(state.automation?.attempts?.[attemptKey]===attempt)delete state.automation.attempts[attemptKey];
    await save();return false;
  }
  try{
    const result=await switchAccount(target.id,selected.id,false,selected.lastTurnId,source.email,...(group?[group]:[]));
    if(result?.code==='not_dispatched')throw Object.assign(new Error('Příprava zastavena'),{code:result.code});
    auto.retry=null;
    if(state.lastSwitch?.status!=='complete')throw new Error('Přepnutí nebylo potvrzeno.');
    auto.status='waiting';auto.message='Účet byl přepnut; čekám na další potvrzené vyčerpání.';
  }catch(error){
    if(error.code==='not_dispatched'){
      delete auto.attempts[attemptKey];
      if(state.automation===auto&&auto.enabled&&!auto.waitingContinuation)setWaiting(reservedQueue);
      const count=auto.retry?.turnId===turnIdentity?auto.retry.count+1:1;
      auto.retry={turnId:turnIdentity,count,after:now+Math.min(300000,30000*2**Math.min(count-1,4))};
      changed=true;
      return pause('Přepnutí ještě nezačalo. Automatika znovu ověří účty i rozpracovanou úlohu.');
    }
    const last=state.lastSwitch;
    if(last?.automatic&&last.accountApplied&&last.phase==='Launching'&&last.errorCode==='TimeoutException'&&
       last.planId&&last.receipt?.planId===last.planId&&last.recoverUntil>now&&state.automation===auto&&auto.enabled){
      return pause('Čekám na připojení Codexu. Další přepnutí je pozastavené do ověření původního přechodu.');
    }
    auto.enabled=false;auto.status='error';auto.message='Přepnutí nebylo ověřené. Automatika se vypnula; zkontroluj Codex a připravený přechod.';
  }
  recordAutomationDecision(state,switcher,auto.message,Date.now());
  await save();return true;
}
