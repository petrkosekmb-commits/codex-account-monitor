import {recordAutomationDecision,publicAutomationHistory} from './automation-history.mjs';
import http from 'node:http';
import {createStateWriter,commitState} from './state-writer.mjs';
import {loadAccountState} from './account-state.mjs';
import {readFile,writeFile,mkdir,rename,open,unlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import {EMAILS,record,sameEmail,view,availability,weeklyLimitExhausted} from './core.mjs';
import {Rpc} from './rpc.mjs';
import {Switcher,bridgeInstalled} from './switcher.mjs';
import {delayedLaunch,resetLaunch,canResetLaunch,runSwitch,reconcileIdleApply,recoverConfirmation,confirmAccountLaunch,finishAccountLaunch,unsentLaunch,newerWork,retireLaunch,finishRetiredLaunch} from './switch-flow.mjs';
import {automaticSwitch,automaticStandby} from './automatic-switch.mjs';
import {currentChat,continuationView,accountOnlyAllowed} from './current-chat.mjs';
import {observeAccountHealth} from './account-health.mjs';
import {readAccountConfig,validateAccounts} from './config.mjs';
const ROOT=dirname(fileURLToPath(import.meta.url));
const DATA=process.env.ACCOUNT_MONITOR_DATA||join(process.env.LOCALAPPDATA||process.env.USERPROFILE,'CodexAccountMonitor');
const accounts=await readAccountConfig(join(DATA,'accounts.json'),EMAILS);
await mkdir(DATA,{recursive:true});
const statePath=join(DATA,'state.json'),lockPath=join(DATA,'monitor.lock');
let lock;
try{lock=await open(lockPath,'wx');}catch(openError){
  if(openError.code!=='EEXIST')throw openError;
  let pid;
  try{
    pid=JSON.parse(await readFile(lockPath,'utf8')).pid;
    if(!Number.isInteger(pid)||pid<=0)throw new Error('Invalid lock owner.');
    process.kill(pid,0);
    const runtime=JSON.parse(await readFile(join(DATA,'runtime.json'),'utf8'));
    const endpoint=new URL(runtime.url);
    if(runtime.pid!==pid||endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1')throw new Error('Invalid runtime owner.');
    const response=await fetch(runtime.url+'/api/state',{headers:{'X-Monitor-Key':runtime.key},signal:AbortSignal.timeout(1500)});
    if(!response.ok)throw new Error('Runtime health check failed.');
    console.log('Přehled už běží a jeho rozhraní odpovídá.');process.exit(0);
  }catch(e){
    if(e.code!=='ESRCH')throw new Error('Zámek přehledu existuje, ale běh nelze ověřit. Hostitel zkusí spuštění znovu.');
    await unlink(lockPath);lock=await open(lockPath,'wx');
  }
}
await lock.writeFile(JSON.stringify({pid:process.pid}));await lock.close();
import {loadModes,encodeModes,readiness,heartbeat} from './readiness.mjs';
const policyPath=join(DATA,'automatic-accounts.json');
let modes=await loadModes(policyPath),automaticAccountIds=encodeModes(modes).allowedIds;
const disabled=id=>modes[id-1]==='off';
const haPath=process.env.ACCOUNT_MONITOR_HA_STATUS||null;
let haOnline=null;
async function checkHa(){
  if(!haPath)return;
  try{haOnline=heartbeat(JSON.parse(await readFile(haPath,'utf8')));}
  catch{haOnline=false;}
}
await checkHa();
const heartbeatTimer=setInterval(checkHa,30000);heartbeatTimer.unref();
const state=await loadAccountState(statePath,accounts);
delete state.standby; // Older cached selections may include accounts outside the current policy.
const key=randomBytes(32).toString('hex');
const live=new Set();let login=null,busy=false,saveTail=Promise.resolve(),stopping=false;
let switcher=null,switcherView=null,switching=false,switcherError=null;
let retryAt=0,restarts=0;
function startHelper(){
  retryAt=Date.now()+Math.min(300000,15000*2**Math.min(5,restarts++));
  if(!bridgeInstalled())return;
  switcher=null;switcherView=null;
  try{
    switcher=new Switcher(join(DATA,'switcher'),join(process.env.USERPROFILE,'.codex'),accounts).start();
    switcher.listeners.add(m=>{
      if(m.notification==='loginUrl'&&login){login.url=m.url;login.status='waiting';}
      if(m.notification==='switchProgress'&&switching){
        const receipt=m.planId&&Array.isArray(m.items)&&state.lastSwitch?.batch?
          {planId:m.planId,items:m.items}:m.planId&&m.message?{planId:m.planId,message:m.message,original:m.original,turn:m.turn}:state.lastSwitch?.receipt;
        state.lastSwitch={...state.lastSwitch,phase:m.phase,accountApplied:m.accountApplied,planId:m.planId??state.lastSwitch?.planId,receipt};void save().catch(()=>{});}
    });
  }catch{switcherError='Pomocník přepínání neprošel kontrolou nebo se nespustil.';}
}
startHelper();
const enqueueState=createStateWriter(async copy=>{const tmp=statePath+'.'+randomBytes(12).toString('hex')+'.tmp';await commitState(tmp,statePath,copy);});
function save(){const copy=JSON.stringify({...state,refreshing:false},null,2);saveTail=enqueueState(copy);return saveTail;}
function profileHome(id){const email=state.slots.find(s=>s.id===id).email.toLowerCase();return join(DATA,'profiles',createHash('sha256').update(email).digest('hex').slice(0,24));}
async function query(rpc){const {account}=await rpc.request('account/read',{refreshToken:false});if(account?.type!=='chatgpt'||!account.email)throw new Error('Chybí přihlášení účtu ChatGPT.');const raw=await rpc.request('account/rateLimits/read');return {account,raw};}
async function withRpc(home,fn){const rpc=new Rpc(home);live.add(rpc);try{await rpc.start();return await fn(rpc);}finally{live.delete(rpc);rpc.close();}}
async function reconcileLaunch(){
  if(!switcherView?.desktop)return;
  if(['Closing','Applying'].includes(switcherView.pending?.phase)||state.lastSwitch?.settlingApply){
    try{
      const result=await reconcileIdleApply(state,switcherView,(method,args)=>switcher.request(method,args,15000),save);
      if(result){switcherView=result;applySwitcherView();switcherError=null;}
    }catch{switcherError='Čekám na ověření účtu. Přepnutí se samo neopakuje.';}
    return;
  }
  if(finishRetiredLaunch(state,switcherView)||finishAccountLaunch(state,switcherView)){await save();return;}
  if(switcherView.pending?.phase!=='Launching')return;
  try{
    const request=(method,args)=>switcher.request(method,args,15000);
    const confirmed=await retireLaunch(state,switcherView,request,save) ??
      await confirmAccountLaunch(state,switcherView,request,save);
    if(confirmed){switcherView=confirmed;applySwitcherView();switcherError=null;}
  }catch{switcherError='Čekám na ověření spuštěné aplikace. Účet se znovu nepřepne.';}
}
async function refresh(allowResetCredits=false){
  if(busy||login?.bridge||login?.rpc)return;busy=true;state.refreshing=true;
  try{
    if(switcher){
      try{switcherView=await switcher.request('refresh',{allowResetCredits,priority:!!(state.automation?.enabled&&state.automation.waitingContinuation&&!switcherView?.pending),monitored:accounts.filter((_,i)=>!disabled(i+1))});applySwitcherView();switcherError=null;await reconcileLaunch();}
      catch{switcherError='Účty nebo spojení s aplikací se nepodařilo ověřit.';for(const s of state.slots)if(s.connected&&!disabled(s.id))s.error=switcherError;}
      await save();return;
    }
    if(bridgeInstalled()||modes.includes('off')){switcherError='Chybí ověřený pomocník. Kontroly pozastaveny.';return;}
    try{
      const {account,raw}=await withRpc(null,query);state.activeEmail=account.email;
      const slot=state.slots.find(s=>sameEmail(s.email,account.email));
      if(slot)record(slot,account,raw);
      delete state.activeError;
    }catch{state.activeError='Aktivní účet se nepodařilo ověřit.';const s=state.slots.find(s=>sameEmail(s.email,state.activeEmail));if(s&&!s.connected)s.error=state.activeError;}
    for(const slot of state.slots.filter(s=>s.connected)){
      try{const {account,raw}=await withRpc(profileHome(slot.id),query);record(slot,account,raw);}
      catch{slot.error='Kontrola selhala. Zkus obnovit nebo znovu přihlásit tento účet.';}
    }
    await save();
  }finally{busy=false;state.refreshing=false;}
}
function applySwitcherView(){
  state.activeEmail=switcherView?.accounts.find(a=>a.current)?.email??null;
  for(const slot of state.slots){
    const account=switcherView?.accounts.find(a=>sameEmail(a.email,slot.email));
    if(disabled(slot.id))continue;
    observeAccountHealth(slot,account);
    slot.connected=!!account;
    slot.requiresReauthentication=account?.requiresReauthentication===true;
    slot.credentialDiagnostic=account?.diagnostic??null;
    slot.subscription=account?.subscription??null;
    if(account?.current){state.activeEmail=account.email;if(account.raw&&!account.error)delete state.activeError;}
    if(account?.raw&&!account.error)record(slot,{email:account.email,planType:account.plan},account.raw,account.checkedAt);
    else if(account?.error)slot.error=account.error;
  }
}
async function beginLogin(id){
  if(login||busy)throw new Error('Probíhá jiná kontrola nebo přihlášení.');
  const slot=state.slots.find(s=>s.id===id);if(!slot)throw new Error('Neplatný účet.');
  if(switcher){
    const operation=login={id,status:'starting',startedAt:Date.now(),bridge:true};
    try{switcherView=await switcher.request('login',{email:slot.email},16*60*1000);applySwitcherView();await save();if(login===operation)login={id,status:'done',message:'Účet je připojený pro přepínání i průběžnou kontrolu.'};}
    catch(e){if(login===operation)login={id,status:'error',message:e.message};}
    return;
  }
  const rpc=new Rpc(profileHome(id));live.add(rpc);
  login={id,rpc,status:'starting',startedAt:Date.now()};
  rpc.listeners.add(m=>{
    if(m.method==='account/login/completed')void finishLogin(rpc,m.params);
  });
  try{
    await mkdir(profileHome(id),{recursive:true});
    await rpc.start();const result=await rpc.request('account/login/start',{type:'chatgpt'});
    if(!result.authUrl||!/^https:\/\/(auth\.openai\.com|chatgpt\.com)\//.test(result.authUrl))throw new Error('Chybí ověřená přihlašovací adresa.');
    if(login?.rpc===rpc){login.url=result.authUrl;login.loginId=result.loginId;login.status='waiting';}
  }catch{live.delete(rpc);rpc.close();login={id,status:'error',message:'Přihlášení nelze spustit. Přihlašovací údaje se neukládají do nechráněného souboru.'};}
}
async function finishLogin(rpc,params){
  if(login?.rpc!==rpc)return;
  const id=login.id,slot=state.slots.find(s=>s.id===id);
  try{
    if(!params.success)throw new Error('Přihlášení nebylo dokončeno.');
    const {account,raw}=await query(rpc);
    if(!sameEmail(account.email,slot.email))throw new Error('Byl přihlášen jiný účet. Otevři odkaz v samostatném profilu prohlížeče a přihlas vybranou adresu.');
    record(slot,account,raw);slot.connected=true;await save();login={id,status:'done',message:'Účet je připojený pro průběžnou kontrolu.'};
  }catch(e){login={id,status:'error',message:e.message};}
  finally{live.delete(rpc);rpc.close();}
}
async function cancelLogin(){
  const old=login;login=null;
  if(old?.bridge){try{await switcher.request('cancel',{},10000);}catch{}return;}
  if(old?.rpc){if(old.loginId)try{await old.rpc.request('account/login/cancel',{loginId:old.loginId},5000);}catch{}live.delete(old.rpc);old.rpc.close();}
}
function publicView(){const result=view(state);
  result.modes=modes;
  result.haOnline=haOnline;
  result.slots=result.slots.map(s=>disabled(s.id)?{id:s.id,email:s.email,connected:false,history:[],snapshot:null,availability:{status:'off',label:'Vypnutý',nextAt:null}}:s);
  result.available=result.available.filter(id=>!disabled(id));
  result.nextExpected=result.slots.filter(s=>s.availability.nextAt).map(s=>({id:s.id,at:s.availability.nextAt})).sort((a,b)=>a.at-b.at)[0]??null;
  result.readiness=readiness(state,{...switcherView,switching,error:switcherError},automaticAccountIds);
  result.version='0.4.6';result.automaticAccountIds=automaticAccountIds;result.standby=automaticStandby(state,automaticAccountIds);result.automation=state.automation??{enabled:false,status:"off"};result.activeError=state.activeError??null;result.login=login?{id:login.id,status:login.status,url:login.url??null,message:login.message??null}:null;
  result.automationHistory=publicAutomationHistory(state.automationHistory);
  result.switcher={installed:!!switcher,ready:!!switcherView?.ready,desktop:!!switcherView?.desktop,error:switcherError,switching,
    threads:switcherView?.threads??[],pending:switcherView?.pending??null,lastSwitch:state.lastSwitch??null,history:state.switchHistory??[]};result.switcher.canReset=!switching&&canResetLaunch(switcherView);result.switcher.canSkip=!switching&&unsentLaunch(state,switcherView);result.switcher.newerWork=newerWork(state,switcherView);result.accountOnlyAllowed=!switching&&!switcherView?.pending&&!!switcherView?.desktop&&accountOnlyAllowed(switcherView?.threads);result.continuation=continuationView(switcherView?.threads,state.automation?.observedTurns);return result;}
async function switchAccount(id,threadId,resume=false,expectedTurnId,expectedSourceEmail,batch,late=null){
  if(disabled(id)||!switcher||!switcherView?.ready||switching||busy||login?.bridge||login?.rpc)throw Object.assign(new Error('Přepínač není připravený nebo právě probíhá jiná operace.'),{code:'not_dispatched'});
  const slot=state.slots.find(s=>s.id===id);if(!slot?.connected)throw new Error('Nejdřív jednou přihlas vybraný účet.');
  if(resume){
    const chats=switcherView?.pending?.chats??[];
    if(chats.length>1&&!late?.batch)throw new Error('Připravený přechod nemá jednoznačně určený chat.');
    if(late&&late.planId!==delayedLaunch(state,switcherView)?.planId)throw new Error('Změna přechodu.');
    threadId=late?.threadId??chats[0]?.id;
  }else if(!threadId){
    const selected=currentChat(switcherView?.threads,state.automation?.observedTurns);
    if(!selected.thread&&!accountOnlyAllowed(switcherView?.threads))throw new Error(selected.reason);
    threadId=selected.thread?.id;
  }
  const expectedPlan=resume?switcherView.pending?.id:null;
  const beforeTurnId=resume?switcherView.pending?.chats?.find(c=>c.id===threadId)?.originalTurnId:switcherView?.threads?.find(t=>t.id===threadId)?.lastTurnId;
  if(expectedTurnId&&expectedTurnId!==beforeTurnId)throw Object.assign(new Error('Úloha se změnila.'),{code:'not_dispatched'});
  switching=true;busy=true;
  let notDispatched=false;
  try{
    const result=await runSwitch({state,id,threadId,resume,batch,automatic:late?.automatic??(!!expectedSourceEmail&&!!expectedTurnId&&!resume),accountOnly:!threadId,save,beforeTurnId,expectedEmail:slot.email,expectedPlan,requireReceipt:true,
      request:(method,selected)=>switcher.request(method,method==='status'?{}:{email:slot.email,threadId:selected,beforeTurnId,expectedPlan,accountOnly:!threadId,expectedSourceEmail,batch,...(late?{late:true,originalAuto:late.automatic}:{})},method==='status'?10000:11*60*1000),
      apply:result=>{switcherView=result;applySwitcherView();}});
    notDispatched=result.code==='not_dispatched';
    if(result.ok)switcherError=null;
    else if(!threadId&&['Applying','Closing'].includes(switcherView?.pending?.phase)){
      await reconcileLaunch();
      if(state.lastSwitch?.status==='complete')return {ok:true};
    }
    return result;
  }
  finally{busy=false;switching=false;if(!notDispatched)await save();}
}
const html=(await readFile(join(ROOT,'index.html'),'utf8')).replace('__MONITOR_KEY__',key);
let origin;
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'");
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
  if(req.headers.host!==new URL(origin).host)return send(403,{error:'Nepovolený hostitel.'});
  if(req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'Nepovolený původ požadavku.'});
  if(req.url==='/'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html);}
  if(req.url==='/favicon.svg'&&req.method==='GET'&&existsSync(join(ROOT,'favicon.svg'))){res.writeHead(200,{'Content-Type':'image/svg+xml'});return res.end(await readFile(join(ROOT,'favicon.svg')));}
  if(req.headers['x-monitor-key']!==key)return send(403,{error:'Chybí místní oprávnění.'});
  try{
    if(req.url==='/api/state'&&req.method==='GET')return send(200,publicView());
    if(req.url==='/api/refresh'&&req.method==='POST'){if(login?.rpc||login?.bridge)return send(409,{error:'Nejdřív dokonči přihlášení.'});void refresh().catch(()=>{});return send(202,{ok:true});}
    if(req.url==='/api/modes'&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>512)return send(413,{error:'Příliš dlouhý požadavek.'});}
      let data,policy;
      try{data=JSON.parse(body);policy=encodeModes(data.modes);}catch{return send(400,{error:'Neplatné režimy účtů.'});}
      if(JSON.stringify(data.expected)!==JSON.stringify(modes)||busy||switching||autoBusy||stopping||login?.bridge||login?.rpc||switcherView?.pending||state.lastSwitch?.settlingApply)
        return send(409,{error:'Obnov přehled a počkej na dokončení kontroly.'});
      if(state.automation?.enabled&&(policy.allowedIds.length<2||state.slots.some(s=>sameEmail(s.email,state.activeEmail)&&!policy.allowedIds.includes(s.id))))
        return send(409,{error:'Před vyřazením aktivního účtu nebo poslední náhrady vypni automatiku.'});
      busy=true;
      try{
        const tmp=policyPath+'.'+randomBytes(8).toString('hex')+'.tmp';
        await writeFile(tmp,JSON.stringify(policy),{flag:'wx',mode:0o600});await rename(tmp,policyPath);
        const previous=modes;modes=data.modes;automaticAccountIds=policy.allowedIds;
        for(const s of state.slots)if(previous[s.id-1]==='off'&&!disabled(s.id))s.error='Čekám na novou kontrolu.';
        if(state.automation){state.automation.waitingContinuation=null;state.automation.retry=null;}
        await save();
      }finally{busy=false;}
      void refresh(false).catch(()=>{});return send(200,{ok:true});
    }
    if(req.url==='/api/reset-credit'&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      let input;try{input=JSON.parse(body);}catch{return send(400,{error:'Neplatný požadavek.'});}
      const slot=state.slots.find(s=>s.id===input.id);
      if(disabled(input.id))return send(409,{error:'Účet je vypnutý.'});
      if(input.confirmed!==true||!slot||!sameEmail(input.expectedEmail,slot.email))return send(400,{error:'Použití resetu vyžaduje potvrzení konkrétního účtu.'});
      if(busy||switching||autoBusy||login?.bridge||login?.rpc||!switcher||!switcherView?.ready||switcherView.pending)return send(409,{error:'Probíhá jiná operace. Vyčkej na její dokončení.'});
      if(sameEmail(slot.email,state.activeEmail))return send(409,{error:'Reset právě aktivního účtu potvrď přímo v nastavení využití Codexu.'});
      if(slot.error||!slot.connected||availability(slot).status!=='exhausted'||!weeklyLimitExhausted(slot)||!(slot.snapshot?.limits.resetCredits>0))return send(409,{error:'Reset je povolen jen při ověřeném vyčerpání týdenního limitu a dostupném resetu. Nejdřív obnov údaje.'});
      busy=true;
      try{
        switcherView=await switcher.request('manual-reset',{email:slot.email,confirmed:true},180000);applySwitcherView();await save();
        return send(200,{ok:true,message:'Potvrzený požadavek byl zpracován. Výsledek ověř v záznamu použití resetu.'});
      }finally{busy=false;}
    }
    if(req.url==='/api/automation'&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      const options=JSON.parse(body);
      if(typeof options.enabled!=='boolean'||options.threadId&&!/^[a-f0-9-]{36}$/i.test(options.threadId))return send(400,{error:'Neplatné nastavení automatiky.'});
      if(options.enabled&&automaticAccountIds.length<2)return send(409,{error:'Oprav výběr účtů v souboru automatic-accounts.json a restartuj monitor.'});
      if(options.enabled&&(!switcherView?.ready||!switcherView.desktop||switcherView.pending||switching||busy||login?.bridge||login?.rpc))return send(409,{error:'Nejdřív ověř spojení a dokonči připravený přechod.'});
      if(!options.enabled&&state.lastSwitch?.automatic&&state.lastSwitch.status!=='complete')
        state.lastSwitch.recoveryCancelled=true;
      state.automation={enabled:options.enabled,attempts:state.automation?.attempts??{},status:options.enabled?'waiting':'off'};
      await save();return send(200,{ok:true});
    }
    if((req.url==='/api/skip-launch'||req.url==='/api/reset-launch')&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      const {expectedPlan,confirmed}=JSON.parse(body);
      if(confirmed!==true||!expectedPlan)return send(400,{error:'Potvrď dokončení bez zprávy.'});
      if(!switcher||busy||switching||autoBusy||login||stopping||switcherView?.pending?.id!==expectedPlan)
        return send(409,{error:'Přechod se změnil nebo probíhá kontrola. Obnov přehled.'});
      busy=true;
      try{
        const fresh=await switcher.request('status',{},5000);
        const release=req.url==='/api/reset-launch'?resetLaunch:retireLaunch;
        const result=await release(state,fresh,(method,args)=>switcher.request(method,args,15000),save,expectedPlan);
        if(!result)return send(409,{error:'Nelze potvrdit cílový účet nebo neodeslanou zprávu.'});
        switcherView=result;applySwitcherView();switcherError=null;
        return send(200,{ok:true});
      }finally{busy=false;}
    }
    if(req.url==='/api/dismiss-switch'&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      let expectedPlan;try{expectedPlan=JSON.parse(body).expectedPlan;}catch{}
      if(!switcher||switching||busy||autoBusy||login||stopping||!expectedPlan||expectedPlan!==switcherView?.pending?.id)
        return send(409,{error:'Přechod už není aktuální nebo právě probíhá kontrola.'});
      busy=true;
      try{
        const result=await switcher.request('dismiss',{expectedPlan});
        if(result.pending||result.receipt?.action!=='dismiss'||result.receipt.planId!==expectedPlan)
          return send(409,{error:'Zrušení přechodu nebylo potvrzeno.'});
        switcherView=result;applySwitcherView();switcherError=null;
        const l=state.lastSwitch;
        if(l?.planId===expectedPlan){
          Object.assign(l,{phase:'Finished',status:'not_applied',accountApplied:false,accountStatus:'source_confirmed',continuationStatus:'not_requested'});
          delete l.error;delete l.errorCode;delete l.settlingApply;
        }
        await save();return send(200,{ok:true});
      }finally{busy=false;}
    }
    if(req.url==='/api/replace-account'&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      let input;try{input=JSON.parse(body);}catch{return send(400,{error:'Neplatný požadavek.'});}
      const {id,expectedEmail}=input,email=typeof input.email==='string'?input.email.trim():'';
      const slot=state.slots.find(s=>s.id===id);
      if(!Number.isInteger(id)||!slot||!sameEmail(slot.email,expectedEmail))return send(409,{error:'Karta účtu se změnila. Obnov přehled.'});
      if(!email.includes('@'))return send(400,{error:'Zadej platnou e-mailovou adresu.'});
      if(disabled(id))return send(409,{error:'Účet je vypnutý.'});
      const nextAccounts=state.slots.map(s=>s.id===id?email:s.email);
      try{validateAccounts({accounts:nextAccounts});}catch{return send(400,{error:'Zadej platnou e-mailovou adresu, která není na jiné kartě.'});}
      if(sameEmail(email,slot.email))return send(400,{error:'Zadej jinou e-mailovou adresu.'});
      if(busy||switching||autoBusy||stopping||login?.bridge||login?.rpc||switcherView?.pending)return send(409,{error:'Probíhá jiná operace nebo čeká přechod. Nejdřív jej dokonči.'});
      busy=true;
      try{
        if(switcher){const fresh=await switcher.request('status',{},10000);switcherView=fresh;
          if(fresh.pending||fresh.switching) return send(409,{error:'Nejdřív dokonči rozpracovaný přechod.'});}
        if(state.lastSwitch?.status==='requested'||state.lastSwitch?.status==='error'&&state.lastSwitch.accountApplied&&state.lastSwitch.phase!=='Finished')return send(409,{error:'Nejdřív dokonči rozpracovaný přechod.'});
        const configPath=join(DATA,'accounts.json'),backupDir=join(DATA,'backups');
        await mkdir(backupDir,{recursive:true});
        const original=await readFile(configPath).catch(e=>{if(e.code==='ENOENT')return JSON.stringify({accounts});throw e;});
        await writeFile(join(backupDir,'accounts-config-'+Date.now()+'-'+randomBytes(8).toString('hex')+'.json'),original,{flag:'wx',mode:0o600});
        const tmp=configPath+'.replacement.tmp';
        await writeFile(tmp,JSON.stringify({accounts:nextAccounts},null,2),{mode:0o600});
        state.automation={enabled:false,attempts:{},status:'off',message:'Seznam účtů se změnil. Automatiku můžeš po ověření účtů znovu zapnout.'};
        await save();await rename(tmp,configPath);
        // The supervised host reloads configuration; startup archives and migrates state by identity.
        send(202,{ok:true,restarting:true});
        setTimeout(()=>{void stop(75);},300);
        return;
      }finally{if(!res.writableEnded||res.statusCode!==202)busy=false;}
    }
    if(req.url==='/api/login'&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      const id=JSON.parse(body).id;if(disabled(id))return send(409,{error:'Účet je vypnutý.'});if(!Number.isInteger(id)||id<1||id>4)return send(400,{error:'Neplatný účet.'});
      if(state.slots[id-1]?.email===`Karta ${id}`)return send(409,{error:'Nejdřív nastav účet na kartě.'});
      if(login?.rpc||login?.bridge||busy)return send(409,{error:'Právě probíhá kontrola nebo přihlášení.'});void beginLogin(id).catch(()=>{login={id,status:'error',message:'Přihlášení nelze spustit.'};});return send(202,{ok:true});
    }
    if((req.url==='/api/switch'||req.url==='/api/resume')&&req.method==='POST'){
      let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)return send(413,{error:'Příliš dlouhý požadavek.'});}
      const {id,accountOnly,expectedThread,expectedPlan}=JSON.parse(body);let threadId;
      if(!Number.isInteger(id)||id<1||id>4||threadId&& !/^[a-f0-9-]{36}$/i.test(threadId))return send(400,{error:'Neplatný účet nebo úloha.'});
      if(disabled(id))return send(409,{error:'Účet je vypnutý.'});
      const rejectSwitch=async error=>{
        state.switchHistory=[...(state.switchHistory??[]),{id,threadId,requestedAt:Date.now(),status:'error',phase:'Rejected',accountApplied:false,error}].slice(-20);
        await save();return send(409,{error});
      };
      const target=state.slots.find(s=>s.id===id);
      const blocked=()=>{
        if(busy||switching||login?.bridge||login?.rpc)return 'Probíhá jiná operace. Vyčkej na její dokončení.';
        if(!switcherView?.ready||!switcherView?.desktop||!target?.connected)return 'Nejdřív připoj účet a vyčkej na ověření spojení s Codexem.';
        if(req.url==='/api/switch'&&switcherView.pending)return 'Předchozí přechod čeká na vyřešení. Použij jeho obnovení nebo zrušení v horní části přehledu.';
        if(req.url==='/api/switch'&&(sameEmail(target.email,state.activeEmail)||target.error))return 'Vyber jiný účet s ověřeným přihlášením.';
        if(req.url==='/api/switch'&&availability(target).status!=='available')return 'Cílový účet nemá ověřený volný limit.';
        if(req.url==='/api/resume'&&(!expectedPlan||expectedPlan!==switcherView.pending?.id||newerWork(state,switcherView)))return 'Přechod se změnil nebo už v chatu pokračuje nová práce. Obnov přehled.';
        if(req.url==='/api/resume'&&(!switcherView.pending?.chats||switcherView.pending.chats.length>1||!sameEmail(target.email,switcherView.pending.targetEmail)))return 'Připravený přechod nemá ověřený cílový účet a jediný chat.';
        return '';
      };
      let reason=blocked();if(reason)return rejectSwitch(reason);
      const fresh=await switcher.request('status',{},10000);
      // A second request or periodic refresh can win while status is pending.
      // Do not overwrite an in-flight operation with this older snapshot.
      if(busy||switching||login?.bridge||login?.rpc)return rejectSwitch('Probíhá jiná operace. Vyčkej na její dokončení.');
      switcherView=fresh;applySwitcherView();
      reason=blocked();if(reason)return rejectSwitch(reason);
      if(req.url==='/api/switch'){
        const selected=currentChat(switcherView?.threads,state.automation?.observedTurns);
        if(!selected.thread&&!accountOnlyAllowed(switcherView?.threads))return rejectSwitch(selected.reason);
        if(typeof accountOnly==='boolean'&&accountOnly!==!selected.thread)return rejectSwitch('Stav chatu se změnil. Zkontroluj aktuální způsob přepnutí.');
        if(expectedThread&&selected.thread?.id!==expectedThread)return rejectSwitch('Rozpracovaný chat se změnil. Zkontroluj přehled.');
        threadId=selected.thread?.id;
      }
      void switchAccount(id,threadId,req.url==='/api/resume').catch(()=>{});return send(202,{requested:true,requestedAt:state.lastSwitch?.requestedAt});
    }
    if(req.url==='/api/cancel'&&req.method==='POST'){await cancelLogin();return send(200,{ok:true});}
    if(req.url==='/api/cancel-switch'&&req.method==='POST'){if(switcher&&switching)await switcher.request('cancel',{},10000);return send(200,{cancelRequested:true});}
    return send(404,{error:'Neznámý požadavek.'});
  }catch{return send(500,{error:'Požadavek se nepodařilo dokončit.'});}
});
const port=Number(process.env.ACCOUNT_MONITOR_PORT||55163);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Neplatný místní port přehledu.');
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});origin=`http://127.0.0.1:${server.address().port}`;
const runtimeTemp=join(DATA,'runtime-'+process.pid+'.tmp');
await writeFile(runtimeTemp,JSON.stringify({pid:process.pid,url:origin,key}),{mode:0o600,flag:'wx'});
await rename(runtimeTemp,join(DATA,'runtime.json'));
await save();console.log(origin);
void refresh().catch(()=>{});
const timer=setInterval(()=>{if(!login?.rpc&&!login?.bridge&&!switching)void refresh().catch(()=>{});else if(login&&Date.now()-login.startedAt>15*60*1000)void cancelLogin();},5*60*1000);
let autoBusy=false;
const automaticTimer=setInterval(async()=>{
  if(autoBusy)return;
  if(!state.automation?.enabled||busy||switching||login?.bridge||login?.rpc){
    const reason=!state.automation?.enabled?'Automatika vypnutá.':switching?'Probíhá přepnutí.':login?.bridge||login?.rpc?'Probíhá přihlášení.':'Probíhá kontrola nebo jiná operace.';
    if(recordAutomationDecision(state,{...switcherView,switching},reason))await save().catch(()=>{});
    return;
  }
  autoBusy=true;
  try{
    const hadPlan=!!switcherView?.pending||!!state.lastSwitch?.settlingApply;
    await refresh(false);
    if(switcherError||hadPlan&&!switcherView?.pending)return;
    await automaticSwitch({state,switcher:{...switcherView,switching},save,switchAccount,allowedIds:automaticAccountIds});
  }catch(error){
    const auto=state.automation;
    const site=String(error?.stack??'').split('\n').slice(1).map(line=>line.match(/([a-zA-Z0-9_-]+\.mjs:\d+:\d+)/)?.[1]).find(Boolean);
    const kind=['TypeError','RangeError','SyntaxError','ReferenceError'].includes(error?.name)?error.name:'Error';
    auto.lastCheckFailure={at:Date.now(),kind,site:site??'monitor',code:/^(EACCES|EPERM|EBUSY|ENOENT|ENOSPC|ETIMEDOUT|ECONNRESET)$/.test(error?.code)?error.code:null};
    auto.status=auto.enabled?'waiting':'off';
    auto.message='Kontrola neprošla ('+kind+', '+(site??'monitor')+'). '+(auto.enabled?'Zkusím ji znovu při další kontrole.':'Automatika je vypnutá.');
    try{recordAutomationDecision(state,switcherView,auto.message);}catch{}
    await save().catch(()=>{});
  }
  finally{autoBusy=false;}
},30000);
let checking=false,misses=0;
const statusTimer=setInterval(async()=>{
  if(checking||busy||switching||stopping||autoBusy||login?.bridge||login?.rpc)return;
  if((!switcher||switcher.failed)&&Date.now()>=retryAt&&bridgeInstalled()){
    if(switcher?.child?.exitCode===null&&!switcher.child.signalCode)return;
    startHelper();if(switcher)await refresh(false).catch(()=>{});return;
  }
  if(switcher&&!busy&&!switching){try{
    checking=true;
    const snapshot=await switcher.request('status',{},5000);
    if(busy||switching)return;
    misses=0;
    switcherView=snapshot;if(snapshot.ready)restarts=0;
    if(snapshot.ready&&switcherError==='Spojení s pomocníkem není ověřené.')switcherError=null;
    if(snapshot.desktopConflict)switcherError='Zkontroluj souběžné verze Codexu.';
    if(!login?.bridge&&!login?.rpc&&(['Launching','Closing','Applying'].includes(snapshot.pending?.phase)||state.lastSwitch?.settlingApply||state.lastSwitch?.confirmingLaunch||state.lastSwitch?.retiringLaunch)){
      const late=delayedLaunch(state,snapshot);
      if(late&&!stopping&&!autoBusy&&!disabled(late.id)&&
          (!late.automatic||automaticAccountIds.includes(late.id)&&automaticAccountIds.includes(state.lastSwitch.sourceId))){
        // No await between the fresh snapshot and switchAccount acquiring the operation lock.
        // runSwitch persists resumedAt before dispatch, including for a batch.
        await switchAccount(late.id,late.threadId,true,undefined,undefined,late.batch,late);
      }else{
        busy=true;
        try{await reconcileLaunch();}finally{busy=false;}
      }
    }else if(recoverConfirmation(state,snapshot))await save();
  }catch{
    if(busy||switching||login?.bridge||login?.rpc||autoBusy||stopping)return;
    switcherError='Spojení s pomocníkem není ověřené.';
    const uncertain=switcherView?.pending||state.lastSwitch?.status==='requested'||state.lastSwitch?.settlingApply;
    if(switcherView)switcherView={...switcherView,ready:false};
    // Close only our idle worker's input. Never terminate Codex or replay a transition.
    if(++misses>=3&&!uncertain&&!switcher.pending?.size&&!switcher.failed){
      switcher.child?.stdin?.end();retryAt=Date.now()+15000;misses=0;
    }
  }finally{checking=false;}}},5000);
async function stop(exitCode=0){if(stopping)return;stopping=true;clearInterval(timer);clearInterval(statusTimer);clearInterval(automaticTimer);switcher?.close();for(const rpc of live)rpc.close();server.close();await saveTail.catch(()=>{});await unlink(lockPath).catch(()=>{});await unlink(join(DATA,'runtime.json')).catch(()=>{});process.exit(exitCode);}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
