using CodexAccountDesk;
using System.Net;
using System.Text;
using System.Text.Json;
if(args.FirstOrDefault()=="--check-desktop"){
    var found=await RuntimeLocator.FindAsync(CancellationToken.None);
    if(!OperatingSystem.IsWindows()||!File.Exists(found.CliPath)||!File.Exists(found.DesktopPath)||
       RuntimeLocator.RunningDesktop(found.DesktopPath)!=found.DesktopPath||!RuntimeLocator.AnyDesktopRunning(found.DesktopPath))
        throw new Exception("Cannot verify desktop");
    Console.WriteLine("PASS verified live desktop "+Path.GetFileName(found.DesktopPath)+" "+Path.GetFileName(Path.GetDirectoryName(Path.GetDirectoryName(found.DesktopPath))));
    return;
}
await PreparationRegression.RunAsync();
foreach(var valid in new[]{true,false})
{
    var step=0;
    try{
        var proof=await InactiveUsageReader.RenewAsync((method,parameters)=>{
            step++;
            if(step==1)return Task.FromResult(JsonSerializer.SerializeToElement(new{account=(object?)null}));
            if(step==2)return Task.FromResult(JsonSerializer.SerializeToElement(new{rateLimits=new{}}));
            Check(step==3&&method=="account/read"&&!JsonSerializer.SerializeToElement(parameters).GetProperty("refreshToken").GetBoolean(),"recheck does not renew twice");
            return Task.FromResult(JsonSerializer.SerializeToElement(new{account=new{type="chatgpt",email=valid?"fixture":"other"}}));
        },()=>true,"fixture");
        Check(valid&&proof.TryGetProperty("rateLimits",out _),"late verified identity recovers successful probe");
    }catch(SessionCredentialException ex){Check(!valid&&ex.Code=="usage_identity_mismatch","late identity mismatch rejected");}
}
{
    foreach (var evidence in new[]{"","timeout","refresh_token_expired"})
    {
        var timeoutError = new TimeoutException();
        timeoutError.Data["operation"]="account/read";
        try
        {
            await InactiveUsageReader.RenewAsync((method,args)=>throw timeoutError,()=>true,"fixture",()=>evidence);
            throw new Exception("missing refresh error");
        }
        catch(TimeoutException ex) when(evidence!="refresh_token_expired")
        { Check(SessionCredentialPolicy.Diagnostic(ex)=="TimeoutException/account/read","refresh timeout without a rejection stays retryable"); }
        catch(SessionCredentialException ex) when(evidence=="refresh_token_expired")
        { Check(ex.Code==SessionCredentialPolicy.Reauthenticate && ex.FailureCode==evidence,"explicit rejection from this refresh is retained"); }
    }
    var unexpected=new TimeoutException();
    unexpected.Data["operation"]="untrusted";
    Check(!SessionCredentialPolicy.Diagnostic(unexpected).Contains("untrusted"),"timeout details are allowlisted");
}
PreflightRegression.Run();
static void Check(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("PASS "+name);}
static string Auth(string account="account-one"){
 var payload=Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new{sub="subject",email="example-account-one"}))).TrimEnd('=').Replace('+','-').Replace('/','_');
 return JsonSerializer.Serialize(new{auth_mode="chatgpt",tokens=new{account_id=account,id_token="head."+payload+".sig",access_token="synthetic-access",refresh_token="synthetic-refresh"}});
}
var auth=Auth();var key=AuthDocument.Parse(auth).Key;
Check(SessionCredentialPolicy.IsDesktopOwned(key,false,auth),"active registration is owned by the desktop");
Check(!SessionCredentialPolicy.IsDesktopOwned(AuthDocument.Parse(Auth("other")).Key,false,auth),"inactive registration can refresh under monitor ownership");
Check(!SessionCredentialPolicy.IsDesktopOwned(key,true,auth),"new independent sign-in is not overwritten by the old desktop registration");
foreach(var message in new[]{"401 Unauthorized","auth gateway unavailable","refresh request timed out","refresh returned 503","authentication endpoint not reachable"})
 Check(SessionCredentialPolicy.ClassifyFailure(message)==SessionCredentialPolicy.Retry,"transient failure does not request login: "+message);
foreach(var message in new[]{"invalid_grant","refresh_token_reused","refresh_token_expired","refresh_token_invalidated","Your refresh token has already been used","Your refresh token has expired"})
 Check(SessionCredentialPolicy.ClassifyFailure(message)==SessionCredentialPolicy.Reauthenticate,"confirmed invalid grant is terminal: "+message);
var payloadJson=JsonSerializer.Serialize(new{account_id="account-one",plan_type="plus",rate_limit=new{allowed=true,limit_reached=false,primary_window=new{used_percent=35,limit_window_seconds=18000,reset_at=2000000000},secondary_window=new{used_percent=50,limit_window_seconds=604800,reset_at=2000500000}},credits=new{balance="0",unlimited=false},rate_limit_reset_credits=new{available_count=2}});
var handler=new FixtureHandler(HttpStatusCode.OK,payloadJson);using var client=new HttpClient(handler);
var usage=await ActiveUsageClient.ReadAsync(auth,"account-one",CancellationToken.None,client);
Check(handler.Requests==2&&handler.Methods.All(m=>m==HttpMethod.Get),"usage and reset metadata only send GET requests, never refresh POST");
Check(handler.Urls.SequenceEqual(new[]{"https://chatgpt.com/backend-api/wham/usage","https://chatgpt.com/backend-api/wham/rate-limit-reset-credits"}),"access token goes only to the fixed official usage endpoint");
Check(handler.Access=="Bearer synthetic-access"&&handler.Account=="account-one","usage request uses access token and exact account scope");
Check(!handler.SeenRefresh,"request never contains the refresh token");
Check(usage.Buckets.Single().Primary!.UsedPercent==35&&usage.Buckets.Single().Primary!.Minutes==300,"five-hour limit keeps percentage and duration");
Check(usage.Buckets.Single().Secondary!.Minutes==10080&&usage.AvailableResets==2,"weekly window and manual reset count are preserved");
using var unauthorized=new HttpClient(new FixtureHandler(HttpStatusCode.Unauthorized,"{}"));
try{await ActiveUsageClient.ReadAsync(auth,"account-one",CancellationToken.None,unauthorized);throw new Exception("401 accepted");}catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.RefreshPending,"active 401 waits for desktop renewal instead of rotating the token");}
using var unavailable=new HttpClient(new FixtureHandler(HttpStatusCode.ServiceUnavailable,"{}"));
try{await ActiveUsageClient.ReadAsync(auth,"account-one",CancellationToken.None,unavailable);throw new Exception("503 accepted");}catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Retry,"503 preserves credentials and requests another check");}
using var parsed=JsonDocument.Parse(payloadJson);
try{ActiveUsageClient.Parse(parsed.RootElement,"different-account");throw new Exception("identity accepted");}catch(SessionCredentialException e){Check(e.Code=="usage_identity_mismatch","mismatched identity cannot update another account's usage");}
Check(!AccountErrors.Describe(SessionCredentialPolicy.Retry)!.Contains("znovu přihl"),"transient UI message does not ask to log in");
Check(AccountErrors.Describe(SessionCredentialPolicy.Reauthenticate)!.Contains("Služba potvrdila"),"terminal UI message states confirmed invalid credentials");
Check(!AccountErrors.Describe("token=synthetic-secret")!.Contains("synthetic-secret"),"unknown errors cannot leak secrets");
var calls=new List<string>();
var queryCount=0;
var accountReply=JsonSerializer.SerializeToElement(new{account=new{type="chatgpt",email="example-account-one"}});
async Task<JsonElement> RecoverRequest(string method,object parameters){await Task.Yield();calls.Add(method);if(method=="account/read"){Check(JsonSerializer.Serialize(parameters).Contains("true"),"inactive 401 explicitly requests official token renewal");return accountReply;}if(queryCount++==0)throw new CodexRequestException("401 Unauthorized","account/rateLimits/read");return parsed.RootElement.Clone();}
await InactiveUsageReader.ReadAsync(RecoverRequest,()=>true,"example-account-one");
Check(calls.SequenceEqual(new[]{"account/rateLimits/read","account/read","account/rateLimits/read"}),"inactive usage renews once after 401 then retries exactly once");
calls.Clear();queryCount=0;
try{await InactiveUsageReader.ReadAsync(RecoverRequest,()=>false,"example-account-one");throw new Exception("active refresh allowed");}catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.RefreshPending&&calls.Count==1,"ownership change to active prevents refresh of a copied registration");}
var repeated=0;
try{await InactiveUsageReader.ReadAsync((method,p)=>{if(method=="account/read")return Task.FromResult(accountReply);repeated++;throw new CodexRequestException("401 Unauthorized","account/rateLimits/read");},()=>true,"example-account-one");throw new Exception("loop not bounded");}catch(CodexRequestException){Check(repeated==2,"failed inactive refresh cannot produce an unbounded retry loop");}
var missingCalls=0;
try { await InactiveUsageReader.RenewAsync((m,p)=>{missingCalls++;return Task.FromResult(JsonSerializer.SerializeToElement(new {account=(object?)null}));},()=>true,"example-account-one"); throw new Exception("Null account accepted"); }
catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Retry && missingCalls==2,"null account alone is transient; one bounded usage probe follows renewal");}
try { await InactiveUsageReader.RenewAsync((m,p)=>throw new CodexRequestException("refresh_token_reused",m),()=>true,"example-account-one"); throw new Exception("Revoked grant accepted"); }
catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Reauthenticate&&e.FailureCode=="refresh_token_reused","renewal preserves confirmed terminal errors for the persistent guard");}
var revokedCalls=new List<string>();
try { await InactiveUsageReader.RenewAsync((m,p)=>{revokedCalls.Add(m);if(m=="account/read")return Task.FromResult(JsonSerializer.SerializeToElement(new{account=(object?)null}));throw new CodexRequestException("401 token_revoked",m);},()=>true,"example-account-one");throw new Exception("Revoked session accepted"); }
catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Retry && revokedCalls.Count==2,"revoked access token does not prove a revoked refresh grant");}
foreach(var text in new[]{"401 token_revoked","403 forbidden","prefix_refresh_token_reused_suffix","network timeout"})
 Check(RefreshFailureEvidence.Code(text)==null,"ambiguous stderr never establishes terminal refresh failure");
Check(RefreshFailureEvidence.Code("refresh failed: refresh_token_reused secret=synthetic-secret example-account-one")=="refresh_token_reused","stderr extracts only a fixed terminal code");
try { await InactiveUsageReader.RenewAsync((m,p)=>Task.FromResult(JsonSerializer.SerializeToElement(new{account=(object?)null})),()=>true,"example-account-one",()=>"refresh_token_expired");throw new Exception("Explicit stderr failure ignored"); }
catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Reauthenticate&&SessionCredentialPolicy.Diagnostic(e)=="session_reauthentication_required/refresh_token_expired","hidden refresh failure retains precise safe evidence");}
try { await InactiveUsageReader.RenewAsync((m,p)=>{if(m=="account/read")return Task.FromResult(JsonSerializer.SerializeToElement(new{account=(object?)null}));throw new CodexRequestException("invalid_grant synthetic-secret example-account-one",m);},()=>true,"example-account-one");throw new Exception("Explicit probe failure ignored"); }
catch(SessionCredentialException e){Check(SessionCredentialPolicy.Diagnostic(e)=="session_reauthentication_required/invalid_grant","probe terminal evidence is retained without raw error or identity");}
var rotated=auth.Replace("synthetic-refresh","rotated-refresh");
Check(RuntimeHome.CanRecover(RuntimeHome.Hash(auth),auth,rotated),"orphaned rotation can recover only from the exact previous credential");
Check(!RuntimeHome.CanRecover(RuntimeHome.Hash(auth),rotated,auth),"old orphan cannot roll back a newer credential");
Check(!RuntimeHome.CanRecover(RuntimeHome.Hash(auth),auth,Auth("other")),"orphan cannot change account identity");
Check(!AccountErrors.Describe("session_account_unavailable")!.Contains("jednorázově"),"empty account no longer claims a proven logout");
var pending=new AccountSwitchPlan{SourceAccountKey="source",TargetAccountKey="target",Phase=SwitchPhase.Applying,Chats=new(){new SwitchChat{ResumeState=ChatResumeState.Pending}}};
Check(SwitchRecovery.CanDismiss(pending,"source"),"unapplied failed switch can be dismissed when source identity still matches");
Check(!SwitchRecovery.CanDismiss(pending,"target"),"crash after applying cannot be dismissed using an outdated accountApplied flag");
Check(!SwitchRecovery.CanDismiss(pending,"third"),"external account change prevents dismissal");
pending.Chats[0].ResumeState=ChatResumeState.Unconfirmed;
Check(!SwitchRecovery.CanDismiss(pending,"source"),"uncertain sent continuation is retained");
if(OperatingSystem.IsWindows()) {
 using var self=System.Diagnostics.Process.GetCurrentProcess();
 Check(string.Equals(WindowsProcessImage.Read(self),Environment.ProcessPath,StringComparison.OrdinalIgnoreCase),"limited-rights process path matches live executable");
 if(args.Length==1)Check(RuntimeLocator.IsDesktopRunning(args[0]),"runtime locator inspects actual running desktop without module enumeration");
 Check(RuntimeLocator.IsDesktopRunning(Environment.ProcessPath!),"process detection finds exact executable");
 Check(!RuntimeLocator.IsDesktopRunning(System.IO.Path.Combine(System.IO.Path.GetTempPath(),System.IO.Path.GetFileName(Environment.ProcessPath!))),"same process name at another path is not the target");
}
var recoveryDir=Path.Combine(Path.GetTempPath(),"account-monitor-recovery-"+Guid.NewGuid().ToString("N"));
try {
 var vault=new AccountVault(recoveryDir);vault.Upsert(auth);vault.Save();
 var abandoned=new RuntimeHome(recoveryDir,auth);
 await File.WriteAllTextAsync(Path.Combine(abandoned.Path,"auth.json"),rotated);
 await File.WriteAllTextAsync(Path.Combine(abandoned.Path,"owner.json"),JsonSerializer.Serialize(new{pid=int.MaxValue,startedAt=1L,sourceAuthHash=RuntimeHome.Hash(auth)}));
 await abandoned.DisposeAsync();
 Check(Directory.Exists(abandoned.Path),"uncommitted credential survives runtime disposal");
 RuntimeHome.RecoverStale(vault,auth);
 Check(vault.Data.Accounts.Single().AuthJson==auth,"orphan never overwrites the desktop-owned active session");
 RuntimeHome.CleanupStale(recoveryDir);
 Check(Directory.Exists(abandoned.Path),"cleanup preserves an uncommitted rotation skipped for the active account");
 RuntimeHome.RecoverStale(vault,null);
 Check(new AccountVault(recoveryDir).Data.Accounts.Single().AuthJson==rotated,"rotated orphan is durably recovered into the encrypted vault");
 RuntimeHome.CleanupStale(recoveryDir);
 Check(!Directory.Exists(abandoned.Path),"recovered orphan is cleaned only after persistence");
} finally { if(Directory.Exists(recoveryDir))Directory.Delete(recoveryDir,true); }
var guardDir=Path.Combine(Path.GetTempPath(),"refresh-guard-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(guardDir);
try {
 var legacy=new RefreshGuard(guardDir);legacy.Failed("legacy",auth,true,1,new SessionCredentialException(SessionCredentialPolicy.Reauthenticate));
 var migrated=new RefreshGuard(guardDir);migrated.Begin("legacy",auth,2);
 try{new RefreshGuard(guardDir).Begin("legacy",auth,3);throw new Exception("Legacy retry was repeated");}catch(SessionCredentialException e){Check(e.Code=="session_refresh_backoff","legacy ambiguous rejection gets one persisted recheck across restarts");}
 migrated.Failed("legacy",auth,true,4,new SessionCredentialException(SessionCredentialPolicy.Reauthenticate,"refresh_token_reused"));
 try{new RefreshGuard(guardDir).Begin("legacy",auth,9000000);throw new Exception("Specific terminal evidence bypassed");}catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Reauthenticate,"specific terminal evidence never reopens on migration or restart");}
 Check(JsonSerializer.Serialize(new RefreshGuard(guardDir).Status("legacy")).Contains("refresh_token_reused"),"terminal cause remains available after restart");
 var guard=new RefreshGuard(guardDir);guard.Begin("private-account",auth,1000);
 try{new RefreshGuard(guardDir).Begin("private-account",auth,1001);throw new Exception("restart bypassed guard");}catch(SessionCredentialException e){Check(e.Code=="session_refresh_backoff","pending refresh is throttled across process restarts");}
 guard.Failed("private-account",auth,true,2000);
 try{new RefreshGuard(guardDir).Begin("private-account",auth.Replace("synthetic-access","another-access"),9000000);throw new Exception("access change bypassed terminal guard");}catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Reauthenticate,"same rejected refresh token stays blocked when access metadata changes");}
 try{new RefreshGuard(guardDir).Begin("private-account",auth,9000000);throw new Exception("terminal grant reused");}catch(SessionCredentialException e){Check(e.Code==SessionCredentialPolicy.Reauthenticate,"confirmed rejected credential is not repeatedly refreshed");}
 guard.Begin("private-account",rotated,3000);guard.Failed("private-account",rotated,false,4000,new IOException("network timeout synthetic-secret example-account-one"));
 try{new RefreshGuard(guardDir).Begin("private-account",rotated,4001);throw new Exception("transient retry storm");}catch(SessionCredentialException e){Check(e.Code=="session_refresh_backoff","transient failure uses persisted retry delay");}
 var quick=new RefreshGuard(guardDir);
 for(int n=0;n<3;n++){
    var at=1000000+n*30000;
    quick.Begin("standby",rotated,at,true);
    quick.Failed("standby",rotated,false,at);
    quick=new RefreshGuard(guardDir);
    try{quick.Begin("standby",rotated,at+29999,true);throw new Exception("too early");}catch(SessionCredentialException ex){Check(ex.Code=="session_refresh_backoff","bounded retry persisted");}
 }
 try{quick.Begin("standby",rotated,1090000,true);throw new Exception("retry burst");}catch(SessionCredentialException ex){Check(ex.Code=="session_refresh_backoff","two priority retries only");}
 quick.Begin("standby",rotated,1360000,true);
 var recoveredGuard=new RefreshGuard(guardDir);var diag=JsonSerializer.Serialize(recoveredGuard.Status("private-account"));
 Check(diag.Contains("IOException:network,timeout")&&!diag.Contains("synthetic-secret")&&!diag.Contains("example.com"),"original sanitized failure survives backoff and restart");
 recoveredGuard.Begin("private-account",rotated,200000);
 Check(JsonSerializer.Serialize(recoveredGuard.Status("private-account")).Contains("IOException:network,timeout"),"starting retry retains previous failure");
 guard.Succeeded("private-account",200001);new RefreshGuard(guardDir).Begin("private-account",rotated,200002);
 var raw=File.ReadAllText(Path.Combine(guardDir,"refresh-health.json"));Check(!raw.Contains("synthetic-")&&!raw.Contains("private-account")&&!raw.Contains("example.com"),"refresh ledger stores no credentials or personal identities");
 Check(!AccountErrors.Describe("session_refresh_backoff")!.Contains("znovu přihl"),"backoff does not ask for new login");
} finally {Directory.Delete(guardDir,true);}
var failureDir=Path.Combine(Path.GetTempPath(),"refresh-persistence-"+Guid.NewGuid().ToString("N"));
try {
 var vault=new AccountVault(failureDir);vault.Upsert(auth);vault.Save();
 var abandoned=new RuntimeHome(failureDir,auth);
 await File.WriteAllTextAsync(Path.Combine(abandoned.Path,"auth.json"),rotated);
 await File.WriteAllTextAsync(Path.Combine(abandoned.Path,"owner.json"),JsonSerializer.Serialize(new{pid=int.MaxValue,startedAt=1L,sourceAuthHash=RuntimeHome.Hash(auth)}));
 File.Move(vault.FilePath,vault.FilePath+".original");Directory.CreateDirectory(vault.FilePath);
 try{RuntimeHome.RecoverStale(vault,null);throw new Exception("save failure was hidden");}catch(Exception e) when(e is IOException or UnauthorizedAccessException){Check(!File.Exists(Path.Combine(abandoned.Path,"credentials.saved")),"failed vault write never marks a credential committed");}
 RuntimeHome.CleanupStale(failureDir);Check(File.Exists(Path.Combine(abandoned.Path,"auth.json")),"failed vault write retains recoverable rotation during cleanup");
 Directory.Delete(vault.FilePath);File.Move(vault.FilePath+".original",vault.FilePath);
 RuntimeHome.RecoverStale(new AccountVault(failureDir),null);Check(new AccountVault(failureDir).Data.Accounts.Single().AuthJson==rotated,"restart recovers rotation after storage failure is resolved");
 var loginHome=new RuntimeHome(failureDir,null);await File.WriteAllTextAsync(Path.Combine(loginHome.Path,"auth.json"),auth);await loginHome.DisposeAsync();
 Check(File.Exists(Path.Combine(loginHome.Path,"auth.json")),"new login survives disposal until vault persistence is acknowledged");
 loginHome.CredentialsSaved();await loginHome.DisposeAsync();Check(!Directory.Exists(loginHome.Path),"committed new login cleans up normally");
} finally {if(Directory.Exists(failureDir))Directory.Delete(failureDir,true);}
var receiptChat=new SwitchChat{Id="chat",OriginalTurnId="old",ContinueMessageId="message",ResumeState=ChatResumeState.Sending};
var receiptThread=new DesktopThreadState("chat","owner","active",false,null,null,"resumed","new","inProgress","message");
Check(ContinuationReceipt.Evidence(receiptChat,receiptThread)==ChatResumeState.Resumed,"exact continuation message and new running turn confirm receipt");
Check(ContinuationReceipt.Evidence(receiptChat,receiptThread with {LastMessageId="manual"})==null,"unrelated manual turn is not proof of automatic continuation");
Check(ContinuationReceipt.Evidence(receiptChat,receiptThread with {LastTurnId="old"})==null,"old turn never confirms continuation");
Check(ContinuationReceipt.Evidence(receiptChat,receiptThread with {Status="systemError",LastTurnStatus="failed"})==null,"failed new turn never confirms continuation");
Check(ContinuationReceipt.Evidence(receiptChat,receiptThread with {Waiting=true})==null,"waiting approval never confirms running continuation");
int sends=0,reads=0,diagnoses=0;
var recovered=await ContinuationReceipt.SendOnceAsync(receiptChat,
 ()=>{sends++;throw new IOException("synthetic transport loss");},
 ()=>++reads<3?null:receiptThread,()=>Task.FromResult(true),()=>Task.CompletedTask,_=>diagnoses++);
Check(recovered==ChatResumeState.Resumed&&sends==1&&reads==3&&diagnoses==1,"lost reply recovers from correlated evidence without another send");
sends=0;reads=0;
var uncertain=await ContinuationReceipt.SendOnceAsync(receiptChat,
 ()=>{sends++;throw new IOException("synthetic loss");},()=>{reads++;return receiptThread with {LastMessageId="manual"};},
 ()=>Task.FromResult(true),()=>Task.CompletedTask,_=>{});
Check(uncertain==ChatResumeState.Unconfirmed&&sends==1&&reads==11,"uncertain continuation stops after bounded reads and one send");
Check(await ContinuationReceipt.ConfirmAsync(receiptChat,()=>receiptThread,()=>Task.FromResult(false),()=>Task.CompletedTask)==ChatResumeState.Unconfirmed,"account change blocks receipt recovery");
foreach(var status in new[]{"inProgress","completed"})foreach(var nested in new[]{false,true}){
 var receipt=JsonSerializer.SerializeToElement(new{turn=new{id="new",status}});
 if(nested)receipt=JsonSerializer.SerializeToElement(new{result=receipt});
 var expected=status=="inProgress"?ChatResumeState.Resumed:ChatResumeState.Completed;
 Check(await ContinuationReceipt.SendOnceAsync(receiptChat,()=>Task.FromResult(receipt),()=>null,()=>Task.FromResult(true),()=>Task.CompletedTask,_=>throw new Exception("unexpected diagnostic"))==expected,"supported transport envelope confirms the actual new turn status");
 Check(await ContinuationReceipt.SendOnceAsync(receiptChat,()=>Task.FromResult(receipt),()=>receiptThread,()=>Task.FromResult(false),()=>Task.CompletedTask,_=>throw new Exception("unexpected diagnostic"))==ChatResumeState.Unconfirmed,"direct receipt requires the target account to remain selected");
}
foreach(var status in new string?[]{"failed","interrupted","unknown",null})foreach(var nested in new[]{false,true}){
 var receipt=JsonSerializer.SerializeToElement(new{turn=new{id="new",status}});
 if(nested)receipt=JsonSerializer.SerializeToElement(new{result=receipt});
 sends=0;reads=0;diagnoses=0;
 var result=await ContinuationReceipt.SendOnceAsync(receiptChat,()=>{sends++;return Task.FromResult(receipt);},()=>{reads++;return null;},()=>Task.FromResult(true),()=>Task.CompletedTask,_=>diagnoses++);
 Check(result==ChatResumeState.Unconfirmed&&sends==1&&reads==11&&diagnoses==1,"failed, interrupted, unknown or null receipt status requires bounded evidence and never resends");
}
using(var receipt=JsonDocument.Parse("{\"turn\":{\"id\":\"new\"}}")){
 sends=0;reads=0;
 Check(await ContinuationReceipt.SendOnceAsync(receiptChat,()=>{sends++;return Task.FromResult(receipt.RootElement);},()=>{reads++;return null;},()=>Task.FromResult(true),()=>Task.CompletedTask,_=>{})==ChatResumeState.Unconfirmed&&sends==1&&reads==11,"receipt without status cannot confirm continuation");
}
Check(await ContinuationReceipt.SendOnceAsync(receiptChat,()=>throw new OperationCanceledException(),()=>receiptThread,
 ()=>Task.FromResult(true),()=>Task.CompletedTask,_=>{})==ChatResumeState.Resumed,"transport timeout can reconcile a correlated receipt");
using(var cancelled=new CancellationTokenSource()){
 cancelled.Cancel();var interrupted=false;
 try{await ContinuationReceipt.SendOnceAsync(receiptChat,()=>throw new OperationCanceledException(),()=>receiptThread,
  ()=>Task.FromResult(true),()=>Task.CompletedTask,_=>{},cancelled.Token);}catch(OperationCanceledException){interrupted=true;}
 Check(interrupted,"explicit cancellation is never converted into successful recovery");
}
Console.WriteLine("Credential regression suite completed.");
sealed class FixtureHandler(HttpStatusCode status,string response):HttpMessageHandler{
 public List<HttpMethod> Methods=new();public List<string> Urls=new();public int Requests;public HttpMethod? Method;public string? Url,Access,Account;public bool SeenRefresh;
 protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct){Requests++;Methods.Add(request.Method);Urls.Add(request.RequestUri!.ToString());Method=request.Method;Url=request.RequestUri!.ToString();Access=request.Headers.Authorization?.ToString();Account=request.Headers.GetValues("ChatGPT-Account-Id").Single();SeenRefresh|=request.ToString().Contains("synthetic-refresh");return Task.FromResult(new HttpResponseMessage(status){Content=new StringContent(response)});}
}
