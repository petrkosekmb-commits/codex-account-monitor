import {readFile} from 'node:fs/promises';
import {availability,sameEmail} from './core.mjs';
export const ids=[1,2,3,4];
export function modesFor(policy){
  const {allowedIds,manualIds=[]}=policy;
  if(!Array.isArray(allowedIds)||!Array.isArray(manualIds))throw Error('policy');
  const all=[...allowedIds,...manualIds];
  if(new Set(all).size!==all.length||all.some(id=>!ids.includes(id))||
    (allowedIds.length<2&&policy.version!==2))throw Error('policy');
  return ids.map(id=>allowedIds.includes(id)?'auto':manualIds.includes(id)?'manual':'off');
}
export async function loadModes(path){
  try{return modesFor(JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,'')));}
  catch(e){return e.code==='ENOENT'?['auto','auto','auto','auto']:ids.map(()=>'off');}
}
export function encodeModes(modes){
  if(!Array.isArray(modes)||modes.length!==4||!modes.every(m=>['auto','manual','off'].includes(m)))throw Error('policy');
  return {version:2,allowedIds:ids.filter(i=>modes[i-1]==='auto'),manualIds:ids.filter(i=>modes[i-1]==='manual')};
}
export function heartbeat(record,now=Date.now()){
  const age=now-Date.parse(record?.at);
  return record?.delivery==='ok'&&record.monitor_online===true&&age>=-5000&&age<180000;
}
export function eligibleTargets(state,source,allowedIds,now){
  // At high usage require a recent reserve reading, even if a cached sample
  // would normally still be usable. The timer checks again every 30 seconds.
  const peak=Math.max(0,...(source.snapshot?.limits?.windows??[]).map(w=>w.used||0));
  const maxAge=peak>=90?90000:peak>=80?180000:Infinity;
  return state.slots.filter(s=>s.id!==source.id&&allowedIds.includes(s.id)&&s.connected&&!s.error&&!s.requiresReauthentication&&s.snapshot?.checkedAt<=now+5000&&now-s.snapshot.checkedAt<=maxAge&&availability(s,now).status==='available');
}
export function readiness(state,sw,allowed,now=Date.now()){
  const source=state.slots.find(s=>sameEmail(s.email,state.activeEmail));
  const others=state.slots.filter(s=>allowed.includes(s.id)&&s!==source);
  const ready=source?eligibleTargets(state,source,allowed,now):[];
  const due=others.map(s=>availability(s,now).nextAt).filter(t=>t>now).sort((a,b)=>a-b)[0];
  const used=Math.max(0,...(source?.snapshot?.limits?.windows??[]).map(w=>w.used||0));
  const level=used>=95?95:used>=90?90:used>=80?80:0;
  const report=(code,text)=>({code,text,level,readyIds:ready.map(s=>s.id),nextAt:due??null});
  if(sw?.switching)return report('switching','Přepínám účet a ověřuji pokračování úlohy.');
  if(sw?.pending||state.lastSwitch?.settlingApply)return report('blocked','Nedokončený přechod. Ověř stav před pokračováním.');
  if(sw?.desktopConflict)return report('blocked','Nelze ověřit jedinou instalaci Codexu. Zkontroluj souběžné verze i po aktualizaci.');
  if(!state.automation?.enabled)return report('off','Automatika vypnuta.');
  if(!sw?.desktop||!sw.ready||sw.error)return report('blocked','Spojení s Codexem není ověřeno. Kontrola se zopakuje.');
  if(!source||!allowed.includes(source.id)||allowed.length<2)return report('blocked','Zkontroluj aktivní účet a režimy účtů.');
  if(sw.threads?.some(t=>t.waiting)&&sw.threads.every(t=>t.waiting||!(t.status==='active'||t.lastTurnStatus==='inProgress'||t.lastTurnErrorCode==='usageLimitExceeded'||t.goal==='usageLimited')))return report('waiting','Čekám na schválení nebo odpověď v Codexu.');
  const auth=[source,...others].find(s=>s.requiresReauthentication);
  if(auth&&(!ready.length||auth===source))return report('auth','Účet '+auth.id+' vyžaduje nové přihlášení.');
  if(source.error||!source.connected||['unknown','stale'].includes(availability(source,now).status))
    return report('waiting','Ověřuji stav aktivního účtu.');
  if(level>=80&&!ready.length){
    const missing=others.find(s=>!s.connected);
    if(missing)return report('waiting','Připoj náhradní účet č. '+missing.id+'.');
    const failing=others.find(s=>s.error);
    if(failing)return report('waiting','Účet '+failing.id+' nelze ověřit. Zkontroluj připojení. Kontrola se zopakuje.');
  }
  if(!ready.length)return report('waiting',(level>=95?'Pozor, zbývá nejvýše 5 %. ':'')+(due?'Automatika čeká na ověření po obnově limitu.':'Náhradní účet zatím nemá ověřený volný limit.'));
  return report('ready','Automatika připravena. Náhradní účet č. '+ready.map(s=>s.id).join(', ')+'.');
}
