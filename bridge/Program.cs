using CodexAccountDesk;
using System.Text;
using System.Text.Json;
using System.Diagnostics;

// Small local host for the upstream account/session libraries. No hardware/UI assemblies.
internal static class Program
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private static readonly object OutputLock = new();
    private static AccountService Service = null!;
    private static AccountVault Vault = null!;
    private static DesktopSessionMonitor Sessions = null!;
    private static CancellationTokenSource? Operation;
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static bool Ready;
    private static bool DesktopConflict()
    {
        if(!OperatingSystem.IsWindows())return false;
        try { RuntimeLocator.RunningDesktop();return false; }
        catch(IOException){return true;}
        catch(Exception){return true;}
    }
    private static readonly CancellationTokenSource MonitorStop = new();
    private static async Task RecheckWaitingAsync()
    {
        try
        {
            while(!MonitorStop.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(15),MonitorStop.Token);
                if(!Ready||!Sessions.Threads.Any(t=>t.Waiting)||!await Gate.WaitAsync(0))continue;
                try
                {
                    using var deadline=CancellationTokenSource.CreateLinkedTokenSource(MonitorStop.Token);
                    deadline.CancelAfter(TimeSpan.FromSeconds(25));
                    Sessions.RestartDiscovery();await Sessions.WaitForDiscoveryAsync(deadline.Token);
                }
                catch { /* Keep discovery unavailable when the fresh state cannot be verified. */ }
                finally { Gate.Release(); }
            }
        }
        catch(OperationCanceledException) when(MonitorStop.IsCancellationRequested) { }
    }
    private static string[] Allowed = Array.Empty<string>();
    private static void Send(object message) { lock (OutputLock) Console.WriteLine(JsonSerializer.Serialize(message, Json)); }
    private static bool AllowedEmail(string email) => Allowed.Contains(email, StringComparer.OrdinalIgnoreCase);
    private static object? Window(UsageWindow? w) => w == null ? null : new { usedPercent=w.UsedPercent, windowDurationMins=w.Minutes, resetsAt=w.ResetsAt };
    private static object Status(object? receipt=null)
    {
        var accounts=Service.Accounts.Where(a=>AllowedEmail(a.Email)).Select(a=>new {
            email=a.Email, plan=a.Plan, current=a.IsCurrent, error=AccountErrors.Describe(a.Error),
            requiresReauthentication=a.Error==SessionCredentialPolicy.Reauthenticate,
            refreshHealth=Service.RefreshHealth.Status(a.Key),
            diagnostic=a.Error!=null&&SessionCredentialPolicy.Diagnostics.TryGetValue(a.Key,out var diagnostic)?diagnostic:null,
            subscription=new { activeUntil=a.SubscriptionActiveUntil?.ToUnixTimeMilliseconds(), checkedAt=a.SubscriptionLastChecked?.ToUnixTimeMilliseconds() },
            checkedAt=a.Usage?.CheckedAt.ToUnixTimeMilliseconds(),
            raw=a.Usage==null?null:new {
                ordinaryUsageAllowed=a.Usage.OrdinaryUsageAllowed,
                rateLimitResetCredits=new { availableCount=a.Usage.AvailableResets, expiresAt=ResetCreditMetadata.Expirations(a.Usage), lastRedeemedAt=ResetCreditMetadata.LastRedeemedAt(a.Usage), lastAutomaticUse=Service.LastAutomaticReset(a.Key), lastConfirmedUse=Service.LastConfirmedReset(a.Key) },
                rateLimitsByLimitId=a.Usage.Buckets.ToDictionary(b=>b.Id,b=>(object)new {
                    limitId=b.Id, primary=Window(b.Primary), secondary=Window(b.Secondary), rateLimitReachedType=b.LimitState,
                    spendControlReached=b.SpendControlReached, credits=new { balance=b.CreditBalance, unlimited=b.UnlimitedCredits,
                        hasCredits=decimal.TryParse(b.CreditBalance,System.Globalization.NumberStyles.Any,System.Globalization.CultureInfo.InvariantCulture,out var n)&&n>0 }
                })
            }
        }).ToArray();
        var pending=Vault.Data.PendingSwitch;
        var desktopConflict=DesktopConflict();
        return new { receipt, desktopConflict, ready=Ready&&!desktopConflict, accounts, desktop=Sessions.Current.Available&&!desktopConflict,
            threads=Sessions.Threads.Select(t=>new {t.Id,t.Title,t.Status,t.Waiting,t.Goal,t.ResumeState,t.LastTurnId,t.LastMessageId,t.LastTurnStatus,t.LastTurnStartedAtMs,t.LastTurnErrorCode,t.LastTurnCompletedAtMs}),
            pending=pending==null?null:new { pending.Id, targetEmail=Service.Accounts.SingleOrDefault(a=>a.Key==pending.TargetAccountKey)?.Email,phase=pending.Phase.ToString(), pending.AccountApplied,
                error=pending.Error==null?null:"Přechod není dokončený. Ověř stav jednotlivých chatů.",
                chats=pending.Chats.Select(c=>new {c.Id,c.OriginalTurnId,c.ContinueMessageId,state=c.ResumeState.ToString(),error=c.Error}) }
        };
    }
    public static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding=new UTF8Encoding(false); Console.InputEncoding=new UTF8Encoding(false); Loc.SetLanguage("en");
        if(args.Length!=3) {Send(new {fatal="Chybí místní konfigurace pomocníka."});return 1;}
        try
        {
            Allowed=JsonSerializer.Deserialize<string[]>(args[2])??Array.Empty<string>();
            if(Allowed.Length!=4||Allowed.Distinct(StringComparer.OrdinalIgnoreCase).Count()!=4)throw new InvalidDataException();
            // The public installer starts with unassigned slots. Never authenticate a slot label.
            Allowed=Allowed.Where((e,i)=>e!=$"Karta {i+1}").ToArray();
            if(Allowed.Any(e=>!System.Net.Mail.MailAddress.TryCreate(e,out var address)||address.Address!=e))throw new InvalidDataException();
        }
        catch {Send(new {fatal="Neplatný seznam čtyř účtů. / Invalid account configuration."});return 1;}
        // Ownership follows the canonical Codex home, not a per-installation data directory.
        // An OS file handle survives async thread changes and is released on process death.
        using var ownership=MonitorOwnership.Acquire(Path.GetFullPath(args[1]));
        Vault=new AccountVault(Path.GetFullPath(args[0]));Service=new AccountService(Vault,Path.GetFullPath(args[1]));
        Sessions=new DesktopSessionMonitor(Path.GetFullPath(args[1]));Sessions.Start();
        var recheck=RecheckWaitingAsync();
        string? line;
        while((line=await Console.In.ReadLineAsync())!=null)
        {
            try {var msg=JsonDocument.Parse(line).RootElement.Clone();_ = Handle(msg);}
            catch {Send(new {error="Neplatný požadavek."});}
        }
        MonitorStop.Cancel();Operation?.Cancel();await recheck;await Service.StopAsync();await Sessions.DisposeAsync();Service.ReleaseDesktop();return 0;
    }
    private static void ClearPending(AccountSwitchPlan expected)
    {
        lock(Vault.SyncRoot)
        {
            if(!ReferenceEquals(Vault.Data.PendingSwitch,expected))throw new SwitchPreconditionException("Uložený přechod se změnil.");
            Vault.Data.PendingSwitch=null;
            try { Vault.Save(); }
            catch { Vault.Data.PendingSwitch=expected; throw; }
        }
    }
    private static async Task Handle(JsonElement msg)
    {
        var id=msg.GetProperty("id").GetInt32();var method=msg.GetProperty("method").GetString();
        object? receipt=null;
        bool dispatched=false;
        if(method=="status"){Send(new {id,result=Status()});return;}
        if(method=="cancel"){Operation?.Cancel();Send(new{id,result=new{cancelRequested=true}});return;}
        if(!await Gate.WaitAsync(0)){Send(new{id,code="not_dispatched",error="Probíhá jiné přihlášení, kontrola nebo přepnutí."});return;}
        try
        {
            Operation=new CancellationTokenSource(TimeSpan.FromMinutes(method=="login"?15:10));var ct=Operation.Token;
            if(!Ready){await Service.InitializeAsync(ct);Ready=true;}
            if(OperatingSystem.IsWindows() && method is "switch" or "resume" or "settle-apply" or "confirm-launch" or "retire-launch" or "skip-launch")
            {
                try { await Service.BindLiveDesktopAsync(ct); }
                catch(IOException){throw new SwitchPreconditionException("Nelze ověřit právě spuštěnou verzi Codexu. Zkontroluj jeho okno a obnov přehled.");}
            }
            if(method=="initialize"||method=="refresh"){
                const bool allowResets=false; // Passive refresh never spends saved resets.
                await Service.SynchronizeCurrentAsync(ct);
                // Only explicitly monitored slots are queried. An empty selection contacts no accounts.
                var priority=method=="refresh"&&msg.TryGetProperty("priority",out var urgent)&&urgent.ValueKind==JsonValueKind.True;
                var enabled=msg.TryGetProperty("monitored",out var list)
                    ? list.Deserialize<string[]>()??Array.Empty<string>() : Array.Empty<string>();
                await Task.WhenAll(Service.Accounts.Where(a=>AllowedEmail(a.Email)&&enabled.Contains(a.Email,StringComparer.OrdinalIgnoreCase)).Select(a=>Service.RefreshAccountAsync(a.Key,ct,allowResetCredits:allowResets,priority:priority&&!a.IsCurrent)));
            }
            else if(method=="settle-apply")
            {
                // Read-only with respect to the desktop, login and messages.
                var expected=msg.GetProperty("expectedPlan").GetString();
                var sourceEmail=msg.GetProperty("sourceEmail").GetString();
                var targetEmail=msg.GetProperty("targetEmail").GetString();
                await Service.SynchronizeCurrentAsync(ct);
                var accounts=Service.Accounts.Where(a=>AllowedEmail(a.Email)).ToArray();
                var source=accounts.SingleOrDefault(a=>string.Equals(a.Email,sourceEmail,StringComparison.OrdinalIgnoreCase));
                var target=accounts.SingleOrDefault(a=>string.Equals(a.Email,targetEmail,StringComparison.OrdinalIgnoreCase));
                var current=await Service.CurrentAccountKeyAsync(ct);
                var running=RuntimeLocator.IsDesktopRunning(Service.Installation.DesktopPath);
                lock(Vault.SyncRoot)
                {
                    var plan=Vault.Data.PendingSwitch;
                    var outcome=SwitchRecovery.IdleOutcome(plan,expected,current,source?.Key,target?.Key,running,Sessions.Current.Available);
                    if(outcome==null||current!=Service.CurrentKey||outcome!=msg.GetProperty("expectedOutcome").GetString())
                        throw new SwitchPreconditionException("Stav účtu nebo přechodu se změnil. Nic se neopakuje.");
                    ClearPending(plan!);
                    receipt=new {planId=expected,action=method,outcome};
                }
            }
            else if(method=="reset-launch")
            {
                var expected=msg.GetProperty("expectedPlan").GetString();
                await Service.SynchronizeCurrentAsync(ct);
                var current=await Service.CurrentAccountKeyAsync(ct);
                lock(Vault.SyncRoot)
                {
                    var plan=Vault.Data.PendingSwitch;
                    if(current!=Service.CurrentKey||!SwitchRecovery.CanResetLaunch(plan,expected,current,
                        msg.GetProperty("threadId").GetString(),msg.GetProperty("original").GetString(),
                        msg.GetProperty("message").GetString(),msg.TryGetProperty("abandon",out var abandon)&&abandon.ValueKind==JsonValueKind.True))
                        throw new SwitchPreconditionException("Účet nebo přechod se změnil. Reset nebyl proveden.");
                    ClearPending(plan!);
                    receipt=new {planId=expected,action=method,target=current==plan!.TargetAccountKey};
                }
            }
            else if(method=="confirm-launch"||method=="retire-launch"||method=="skip-launch")
            {
                // Acknowledgement only. Never close, launch, write an account or start a turn here.
                var expected=msg.GetProperty("expectedPlan").GetString();
                await Service.SynchronizeCurrentAsync(ct);
                var current=await Service.CurrentAccountKeyAsync(ct);
                var running=RuntimeLocator.IsDesktopRunning(Service.Installation.DesktopPath);
                var connected=Sessions.Current.Available;
                lock(Vault.SyncRoot)
                {
                    var plan=Vault.Data.PendingSwitch;
                    var accountOnly=method=="confirm-launch";
                    var valid=accountOnly
                        ? SwitchRecovery.CanFinishLaunch(plan,expected,current,running,connected)
                        : SwitchRecovery.CanRetireLaunch(plan,expected,current,running,connected,
                            msg.GetProperty("threadId").GetString(),msg.GetProperty("original").GetString(),
                            msg.GetProperty("message").GetString(),Sessions.Threads,method=="skip-launch");
                    if(!valid||current!=Service.CurrentKey)throw new SwitchPreconditionException("Spuštění nebo stav přechodu zatím nelze potvrdit.");
                    ClearPending(plan!);
                    receipt=new {planId=expected,accountOnly,action=method};
                }
            }
            else if(method=="manual-reset")
            {
                if(!msg.TryGetProperty("confirmed",out var confirmed)||confirmed.ValueKind!=JsonValueKind.True)throw new InvalidOperationException();
                var email=msg.GetProperty("email").GetString()!;if(!AllowedEmail(email))throw new InvalidOperationException();
                if(Vault.Data.PendingSwitch!=null)throw new SwitchPreconditionException("Nejdřív dokonči připravený přechod.");
                await Service.SynchronizeCurrentAsync(ct);
                var target=Service.Accounts.Single(a=>string.Equals(a.Email,email,StringComparison.OrdinalIgnoreCase));
                if(target.IsCurrent)throw new SwitchPreconditionException("Reset aktivního účtu potvrď v nastavení využití Codexu.");
                await Service.RefreshAccountAsync(target.Key,ct,allowResetCredits:true);
                if(target.Error!=null)throw new InvalidOperationException();
            }
            else if(method=="dismiss")
            {
                var pending=Vault.Data.PendingSwitch;
                var expected=msg.GetProperty("expectedPlan").GetString();
                await Service.SynchronizeCurrentAsync(ct);
                var current=await Service.CurrentAccountKeyAsync(ct);
                if(pending==null||pending.Id!=expected||current!=Service.CurrentKey||!SwitchRecovery.CanDismiss(pending,current))
                    throw new SwitchPreconditionException("Přechod se změnil nebo už mohl změnit účet. Ověř jeho stav.");
                ClearPending(pending);
                receipt=new {planId=expected,action=method};
            }
            else if(method=="login")
            {
                var email=msg.GetProperty("email").GetString()!;if(!AllowedEmail(email))throw new InvalidOperationException();
                var before=Service.Accounts.Select(a=>a.Key).ToHashSet();
                var registration=await Service.AddAccountAsync(uri=>Send(new {notification="loginUrl",id,url=uri.AbsoluteUri}),ct);
                if(!string.Equals(registration.Profile.Email,email,StringComparison.OrdinalIgnoreCase))
                {var actual=registration.Profile.Email;if(!before.Contains(registration.Profile.Key))await Service.RemoveAsync(registration.Profile.Key);throw new WrongAccountException(actual,email);}
                await registration.ImmediateRefresh;
            }
            else if(method=="switch"||method=="resume")
            {
                var email=msg.GetProperty("email").GetString()!;
                if(!AllowedEmail(email))throw new SwitchPreconditionException("Vybraný účet není mezi povolenými účty přehledu.");
                await Service.SynchronizeCurrentAsync(ct);
                var target=Service.Accounts.SingleOrDefault(a=>string.Equals(a.Email,email,StringComparison.OrdinalIgnoreCase))
                    ?? throw new SwitchPreconditionException("Vybraný účet nemá uložené přihlášení. Nejdřív jej přihlas v přehledu.");
                var source=await Service.CurrentAccountKeyAsync(ct);
                // Automatic selection may predate an external account change.
                if(method=="switch" && msg.TryGetProperty("expectedSourceEmail",out var expectedSource))
                {
                    var expectedEmail=expectedSource.ValueKind==JsonValueKind.String?expectedSource.GetString():null;
                    var expectedKey=Service.Accounts.SingleOrDefault(a=>AllowedEmail(a.Email)&&
                        string.Equals(a.Email,expectedEmail,StringComparison.OrdinalIgnoreCase))?.Key;
                    SwitchPreflight.ValidateSource(expectedKey,source);
                }
                // Late recovery is bound to the exact, still unsent durable plan.
                bool late=method=="resume" && msg.TryGetProperty("late",out var delayed) && delayed.ValueKind==JsonValueKind.True;
                Dictionary<string,string>? lateBatch=null;
                if(late && msg.TryGetProperty("batch",out var savedBatch))
                    lateBatch=savedBatch.Deserialize<Dictionary<string,string>>();
                if(late && (!OperatingSystem.IsWindows() ||
                   !SwitchPreflight.Unsent(Vault.Data.PendingSwitch,msg.GetProperty("expectedPlan").GetString(),
                       msg.GetProperty("threadId").GetString(),msg.GetProperty("beforeTurnId").GetString(),lateBatch)))
                    throw new SwitchPreconditionException("Uložené pokračování už nelze bezpečně obnovit.");
                SwitchPreflight.Validate(source,target.Key,method=="resume",Vault.Data.PendingSwitch,lateBatch!=null);
                var threadId=msg.TryGetProperty("threadId",out var tid)&&tid.ValueKind==JsonValueKind.String?tid.GetString():null;
                if(method=="resume"){
                    if(!msg.TryGetProperty("expectedPlan",out var ep)||ep.GetString()!=Vault.Data.PendingSwitch?.Id)
                        throw new SwitchPreconditionException("Připravený přechod se změnil.");
                    if(!late)threadId=Vault.Data.PendingSwitch?.Chats.SingleOrDefault()?.Id;
                }
                var accountOnly=method=="resume"?Vault.Data.PendingSwitch?.Chats.Count==0:msg.TryGetProperty("accountOnly",out var only)&&only.ValueKind==JsonValueKind.True;
                if(accountOnly&&threadId!=null)throw new SwitchPreconditionException("Samostatné přepnutí nesmí obsahovat pokračování.");
                await Service.CheckCredentialBackendAsync(target,ct);
                Sessions.RestartDiscovery();await Sessions.WaitForDiscoveryAsync(ct);
                var automatic=(late && msg.TryGetProperty("originalAuto",out var originalAuto) && originalAuto.ValueKind==JsonValueKind.True) || method=="switch"&&!accountOnly&&!string.IsNullOrEmpty(threadId)&&
                    msg.TryGetProperty("expectedSourceEmail",out var boundSource)&&boundSource.ValueKind==JsonValueKind.String;
                if(Sessions.Threads.Any(t=>t.Waiting&&SwitchPreflight.Conflicts(t,threadId,automatic)))throw new PendingApprovalException();
                await Service.RefreshAccountAsync(target.Key,ct);
                var checkedTarget=Service.Accounts.Single(a=>a.Key==target.Key);
                var verifyOnly=method=="resume" && Vault.Data.PendingSwitch?.AccountApplied==true &&
                    Vault.Data.PendingSwitch.Chats.All(c=>c.ResumeState is ChatResumeState.Sending or ChatResumeState.Unconfirmed or ChatResumeState.Completed or ChatResumeState.Resumed);
                if(!verifyOnly){
                    SwitchPreflight.ValidateTarget(checkedTarget.Error);
                    SwitchPreflight.RequireCapacity(checkedTarget.Usage,DateTimeOffset.UtcNow);
                }
                if(method=="switch" && !accountOnly && (!msg.TryGetProperty("beforeTurnId",out var before) ||
                    string.IsNullOrEmpty(before.GetString()) || !Sessions.Threads.Any(t=>t.Id==threadId&&t.LastTurnId==before.GetString())))
                    throw new SwitchPreconditionException("Rozpracovaná úloha se změnila. Přepnutí bylo zastaveno.");
                var current=await Service.CurrentAccountKeyAsync(ct);
                SwitchPreflight.ValidateSource(source,current);
                SwitchPreflight.Validate(current,target.Key,method=="resume",Vault.Data.PendingSwitch,lateBatch!=null);
                if(late && !SwitchPreflight.Unsent(Vault.Data.PendingSwitch,msg.GetProperty("expectedPlan").GetString(),
                    threadId,msg.GetProperty("beforeTurnId").GetString(),lateBatch))
                    throw new SwitchPreconditionException("Čekající přechod se změnil.");
                Dictionary<string,string>? batch=null;
                if(msg.TryGetProperty("batch",out var group)){
                    batch=group.Deserialize<Dictionary<string,string>>();
                    if(!automatic||batch==null||batch.Count<2||threadId==null||!batch.TryGetValue(threadId,out var first)||
                       first!=msg.GetProperty("beforeTurnId").GetString()||!OperatingSystem.IsWindows())
                        throw new SwitchPreconditionException("Neplatný výběr úloh.");
                }
                await using var backend=new PreservingBackend(Service,Sessions,target.Key,threadId,accountOnly,
                    msg.TryGetProperty("beforeTurnId",out var expectedTurn)?expectedTurn.GetString():null,automatic,batch);
                var coordinator=new AccountSwitchCoordinator(backend,
                    plan=>{lock(Vault.SyncRoot){Vault.Data.PendingSwitch=plan;Vault.Save();}},
                    plan=>Send(new{notification="switchProgress",phase=plan.Phase.ToString(),accountApplied=plan.AccountApplied,planId=plan.Id,original=plan.Chats.FirstOrDefault()?.OriginalTurnId,message=plan.Chats.FirstOrDefault()?.ContinueMessageId,turn=batch==null?backend.ReceiptTurn:null,
                        items=batch==null?null:plan.Chats.Where(x=>backend.Turns.ContainsKey(x.Id)&&x.ResumeState is (ChatResumeState.Resumed or ChatResumeState.Completed))
                          .Select(x=>new {threadId=x.Id,original=x.OriginalTurnId,message=x.ContinueMessageId,turn=backend.Turns[x.Id],state=x.ResumeState.ToString()}).ToArray()}),
                    e=>e is DesktopCloseException?e.Message:e is TimeoutException?"Codex včas nepotvrdil zavření nebo otevření chatu. Zkontroluj jeho stav.":"Operace přepnutí selhala; případný neověřený požadavek na pokračování neopakuj naslepo.");
                // Up to the first checkpoint only read-only preflight has happened.
                dispatched=method=="resume";
                var plan=method=="resume"?Vault.Data.PendingSwitch:await SwitchPreparation.PrepareAsync(backend,target.Key,DateTimeOffset.UtcNow,p=>{dispatched=true;lock(Vault.SyncRoot){Vault.Data.PendingSwitch=p;Vault.Save();}Send(new{notification="switchProgress",phase=p.Phase.ToString(),accountApplied=p.AccountApplied,planId=p.Id});},ct,source,accountOnly,batch?.Count??1);
                if(plan==null||plan.TargetAccountKey!=target.Key)throw new SwitchPreconditionException("Uložený přechod neodpovídá vybranému účtu. Pokračování nebylo odesláno.");
                try
                {
                    if(!await coordinator.RunAsync(plan,ct))throw new IncompleteSwitchException();
                    if(batch!=null)
                        receipt=new {planId=plan.Id,items=plan.Chats.Select(x=>new {threadId=x.Id,original=x.OriginalTurnId,message=x.ContinueMessageId,turn=backend.Turns.GetValueOrDefault(x.Id),state=x.ResumeState.ToString()}).ToArray()};
                    else if(plan.Chats.SingleOrDefault() is SwitchChat chat)
                        receipt=new {planId=plan.Id,original=chat.OriginalTurnId,message=chat.ContinueMessageId,turn=backend.ReceiptTurn};
                }
                catch
                {
                    // Reopen after a failed transition; never resend continuation here.
                    if(OperatingSystem.IsWindows() && plan.Phase!=SwitchPhase.Launching)
                    {
                        try
                        {
                            if(!RuntimeLocator.AnyDesktopRunning(Service.Installation.DesktopPath) && File.Exists(Service.Installation.DesktopPath))
                                Process.Start(plan.Chats.Count==0 ? DesktopLaunch.AccountOnly(Service.Installation.DesktopPath)
                                    : DesktopLaunch.Create(Service.Installation.DesktopPath,plan.Chats.First().Id))?.Dispose();
                        }
                        catch { /* Retain the original diagnostic and saved checkpoint. */ }
                    }
                    throw;
                }
                await Service.SynchronizeCurrentAsync(ct);
            }
            else throw new InvalidOperationException();
            Send(new{id,result=Status(receipt)});
        }
        catch(Exception e)
        {
            var message=e switch {
                SwitchPreconditionException condition=>condition.Message,
                SwitchApplyException apply=>apply.Message+" Změnu přihlášení jsem zastavil. Ověřuji aktivní účet.",
                DesktopCloseException close=>close.Message,
                WrongAccountException wrong=>$"Přihlášení vrátilo účet {wrong.ActualEmail}; tato karta očekává {wrong.ExpectedEmail}. Zkontroluj přesnou adresu účtu.",
                PendingApprovalException=>"Codex hlásí čekání na schválení nebo odpověď uživatele. Nejdřív dokonči čekající požadavek v Codexu.",
                IncompleteSwitchException=>"Účet nebo pokračování nejsou plně ověřené. Zkontroluj stav a případně obnov připravený přechod.",
                OperationCanceledException=>"Operace byla zrušena nebo vypršel její čas. Zkontroluj aktuální účet.",
                TimeoutException when Vault.Data.PendingSwitch?.Phase==SwitchPhase.Launching=>"Codex včas nepotvrdil spojení. Monitor dál ověřuje spuštění bez opakování zprávy.",
                _ when Vault.Data.PendingSwitch?.Phase==SwitchPhase.Applying=>"Přepnutí se zastavilo při změně účtu. Ověřuji aktivní přihlášení.",
                _=>"Operaci se nepodařilo ověřit. Zkontroluj stav účtu a Codexu."
            };
            Send(new{id,error=message,code=e is SwitchApplyException cause?cause.Code:method=="switch"&&!dispatched&&e is SwitchPreconditionException?"not_dispatched":e.GetType().Name});
        }
        finally{Operation?.Dispose();Operation=null;Gate.Release();}
    }
    private sealed class WrongAccountException(string? actualEmail,string expectedEmail):Exception
    {
        public string ActualEmail {get;}=string.IsNullOrWhiteSpace(actualEmail)?"bez e-mailové adresy":actualEmail;
        public string ExpectedEmail {get;}=expectedEmail;
    }
    private sealed class PendingApprovalException:Exception{}
    private sealed class IncompleteSwitchException:Exception{}
}

internal sealed class PreservingBackend:IAccountSwitchBackend
{
    private readonly AccountService Service;private readonly DesktopSessionMonitor Sessions;private readonly DesktopSwitchBackend Backend;
    private readonly bool AccountOnly,Automatic;
    private readonly Dictionary<string,string>? Batch;
    internal readonly Dictionary<string,string> Turns=new();
    private void ValidateGroup(DesktopThreadState[] threads){
        if(Batch==null)return;
        foreach(var pair in Batch){
            var t=threads.SingleOrDefault(x=>x.Id==pair.Key);
            if(!SwitchPreflight.ExactQuotaFailure(t,pair.Value))
                throw new SwitchPreconditionException("Skupina úloh přerušených limitem se změnila.");
        }
    }
    public string? ReceiptTurn {get;private set;}
    private readonly string? ExpectedTurn;
    private readonly string? Selected;private readonly string Target;private CodexRpc? Metadata;
    public PreservingBackend(AccountService service,DesktopSessionMonitor sessions,string target,string? selected,bool accountOnly=false,string? expectedTurn=null,bool automatic=false,Dictionary<string,string>? batch=null)
    {Batch=batch;Automatic=automatic;ExpectedTurn=expectedTurn;AccountOnly=accountOnly;Service=service;Sessions=sessions;Selected=selected;Target=target;Backend=new(service,sessions,target);}
    private string? closedSource;
    public async Task<string?> CurrentAccountAsync(CancellationToken c){
        if(closedSource is not string source)return await Backend.CurrentAccountAsync(c);
        closedSource=null;
        return await DesktopClose.StableSourceAsync(source,()=>Backend.CurrentAccountAsync(c),
            ()=>RuntimeLocator.AnyDesktopRunning(Service.Installation.DesktopPath),ct=>Task.Delay(250,ct),c);
    }
    public async Task<SwitchChat[]> CaptureAsync(CancellationToken c)
    {
        await Sessions.WaitForDiscoveryAsync(c);
        // Recheck the resolved task before closing the desktop. Missing discovery
        // is never permission to resume a different chat or all known chats.
        var discovered=Sessions.Threads;
        if(AccountOnly){ValidateAccountOnly();return Array.Empty<SwitchChat>();}
        if(Selected==null)throw new InvalidOperationException("Rozpracovaný chat není ověřený.");
        if(discovered.Any(t=>SwitchPreflight.Conflicts(t,Selected,Automatic)))throw new SwitchPreconditionException("Vybraný chat čeká na odpověď nebo běží další úloha.");
        ValidateGroup(discovered);
        var candidates=discovered.Where(t=>Batch?.ContainsKey(t.Id)??(t.Id==Selected)).ToArray();
        if(candidates.Any(t=>t.Status!="active"&&t.LastTurnStatus=="completed"&&t.Goal is not ("active" or "usageLimited")))throw new InvalidOperationException("Chat už byl dokončen; automatické pokračování není potřeba.");
        if(Batch==null&&(candidates.Length!=1 || string.IsNullOrEmpty(candidates[0].LastTurnId) || candidates[0].LastTurnId!=ExpectedTurn))
            throw new SwitchPreconditionException("Původní úloha nebyla potvrzena.");
        var chats=candidates.Select(t=>new SwitchChat{Id=t.Id,OriginalTitle=t.Title??"",OriginalTurnId=t.LastTurnId,OriginalGoal=t.Goal}).ToList();
        if(chats.Count==0)throw new InvalidOperationException("Nebyla nalezena rozpracovaná úloha.");
        return chats.OrderBy(t=>t.Id==Selected?0:1).ToArray();
    }
    private void ValidateAccountOnly()
    {
        SwitchPreflight.ValidateIdle(Sessions.Current,Sessions.Threads);
    }
    public async Task BackupNameAsync(SwitchChat chat,DateTimeOffset at,CancellationToken c)
    {
        // The desktop snapshot already owns this title. Do not start a second
        // app-server against the live canonical authentication store for metadata.
        await Task.CompletedTask;
        c.ThrowIfCancellationRequested();
        chat.BackupTitle=chat.OriginalTitle; // Preserve even an unnamed chat; no rename RPC.
    }
    public async Task CloseDesktopAsync(CancellationToken c){
        if(!AccountOnly){
            var latest=Sessions.Threads;
            ValidateGroup(latest);
            if(string.IsNullOrEmpty(ExpectedTurn)||!latest.Any(t=>t.Id==Selected&&t.LastTurnId==ExpectedTurn&&t.LastTurnStatus!="completed")||
                latest.Any(t=>SwitchPreflight.Conflicts(t,Selected,Automatic)))
                throw new SwitchPreconditionException("Před zavřením se úloha změnila. Ověř její stav.");
        }
        SwitchPreflight.RequireCapacity(Service.Accounts.Single(a=>a.Key==Target).Usage,DateTimeOffset.UtcNow);
        if(AccountOnly){Sessions.RestartDiscovery();await Sessions.WaitForDiscoveryAsync(c);ValidateAccountOnly();}if(Metadata!=null){await Metadata.DisposeAsync();Metadata=null;}if(OperatingSystem.IsWindows()){
            var source=Service.Vault.Data.PendingSwitch?.SourceAccountKey;
            if(string.IsNullOrEmpty(source)||await Backend.CurrentAccountAsync(c)!=source)
                throw new DesktopCloseException("Původní účet nebyl před zavřením ověřen.");
            await DesktopClose.CloseAsync(Service.Installation.DesktopPath,()=>RuntimeLocator.AnyDesktopRunning(Service.Installation.DesktopPath),c);
            closedSource=source;
            Sessions.RestartDiscovery();
        }else await Backend.CloseDesktopAsync(c);}
    public Task ApplyAccountAsync(string key,string? source,CancellationToken c)=>Backend.ApplyAccountAsync(key,source,c);
    public async Task LaunchDesktopAsync(CancellationToken c)
    {
        if(OperatingSystem.IsWindows())
        {
            var path=Service.Installation.DesktopPath;
            ProcessStartInfo ResolveLaunch()
            {
                lock(Service.Vault.SyncRoot)
                {
                    var plan=Service.Vault.Data.PendingSwitch;
                    if(plan==null||!plan.AccountApplied||plan.TargetAccountKey!=Target||
                        plan.Phase!=SwitchPhase.Launching||plan.Chats.Count!=(AccountOnly?0:(Batch?.Count??1)))
                        throw new InvalidDataException("Stav spuštění se změnil.");
                    return AccountOnly ? DesktopLaunch.AccountOnly(path) : DesktopLaunch.Create(path,plan.Chats.First().Id);
                }
            }
            await DesktopLaunch.EnsureStartedAsync(
                ()=>RuntimeLocator.IsDesktopRunning(path),
                ()=>{using var process=Process.Start(ResolveLaunch())??throw new IOException("Codex se nespustil.");},
                token=>Sessions.WaitForDiscoveryAsync(token),
                async token=>{await Task.Delay(2500,token);if(!Sessions.Current.Available)Sessions.RestartDiscovery();},c,
                ()=>{
                    var direct=ResolveLaunch(); // validate the original plan again
                    if(RuntimeLocator.AnyDesktopRunning(path))return;
                    using var process=Process.Start(DesktopLaunch.WindowsFallback(path)??direct)
                        ??throw new IOException("Systém nepotvrdil náhradní spuštění Codexu.");
                });
            return;
        }
        await Backend.LaunchDesktopAsync(c);
    }
    private async Task PrepareBatchAsync(CancellationToken c)
    {
        if(Batch==null)return;
        var opened=new HashSet<string>();
        var deadline=DateTimeOffset.UtcNow.AddMinutes(2);
        var rediscover=DateTimeOffset.UtcNow.AddSeconds(15);
        while(DateTimeOffset.UtcNow<deadline)
        {
            c.ThrowIfCancellationRequested();
            var view=Sessions.Threads;
            var missing=Batch.Where(pair=>!SwitchPreflight.ReadyForBatch(
                view.SingleOrDefault(x=>x.Id==pair.Key),pair.Value)).ToArray();
            if(missing.Length==0)return;
            var next=missing.FirstOrDefault(pair=>!opened.Contains(pair.Key));
            if(next.Key!=null){
                opened.Add(next.Key);
                Process.Start(DesktopLaunch.Create(Service.Installation.DesktopPath,next.Key))?.Dispose();
            }
            await Task.Delay(350,c);
            if(DateTimeOffset.UtcNow>=rediscover){
                Sessions.RestartDiscovery();
                await Sessions.WaitForDiscoveryAsync(c);
                rediscover=DateTimeOffset.UtcNow.AddSeconds(15);
            }
        }
        throw new TimeoutException("Codex nepotvrdil připravenost všech chatů.");
    }
    public async Task<ChatResumeState> ResumeAsync(SwitchChat chat,Action sending,CancellationToken c)
    {
        if(!OperatingSystem.IsWindows())return await Backend.ResumeAsync(chat,sending,c);
        if(await CurrentAccountAsync(c)!=Target)throw new InvalidOperationException("Aktivní účet se změnil.");
        if(Batch!=null&&Turns.Count==0&&chat.ResumeState==ChatResumeState.Pending)
            await PrepareBatchAsync(c);
        var thread=Sessions.Threads.FirstOrDefault(t=>t.Id==chat.Id);
        bool AwaitOwner(DesktopThreadState? t) => t==null ||
            (chat.ResumeState==ChatResumeState.Pending && !t.Waiting &&
             (string.IsNullOrEmpty(t.LastTurnId)||t.LastTurnId==chat.OriginalTurnId) &&
             (t.Status is ("notLoaded" or "systemError")||string.IsNullOrEmpty(t.LastTurnId)));
        if(AwaitOwner(thread))Process.Start(DesktopLaunch.Create(Service.Installation.DesktopPath,chat.Id))?.Dispose();
        var deadline=DateTimeOffset.UtcNow.AddMinutes(2);
        var rediscoverAt=DateTimeOffset.UtcNow.AddSeconds(15);
        while(AwaitOwner(thread)&&DateTimeOffset.UtcNow<deadline)
        {
            await Task.Delay(200,c);
            thread=Sessions.Threads.FirstOrDefault(t=>t.Id==chat.Id);
            if(AwaitOwner(thread)&&DateTimeOffset.UtcNow>=rediscoverAt)
            {
                // Navigation may finish after the first discovery snapshot.
                // Re-read ownership before sending anything to a newly opened chat.
                Sessions.RestartDiscovery();
                await Sessions.WaitForDiscoveryAsync(c);
                rediscoverAt=DateTimeOffset.UtcNow.AddSeconds(15);
            }
        }
        if(thread==null||AwaitOwner(thread))throw new TimeoutException("Codex nepotvrdil otevření chatu.");
        if(thread.Waiting)throw new InvalidOperationException("Chat čeká na schválení nebo odpověď.");
        if(chat.ResumeState is ChatResumeState.Sending or ChatResumeState.Unconfirmed)
            return await ContinuationReceipt.ConfirmAsync(chat,
                ()=>Sessions.Threads.FirstOrDefault(t=>t.Id==chat.Id),
                async()=>await CurrentAccountAsync(c)==Target,()=>Task.Delay(1000,c));
        // A different turn can be new user work. Never claim or repeat it.
        if(thread.LastTurnId!=chat.OriginalTurnId || thread.Status=="active")
            return ContinuationReceipt.Evidence(chat,thread) ?? ChatResumeState.Unconfirmed;
        if(SwitchContinuation.Decide(chat,thread) is ChatResumeState settled)return settled;
        if(await CurrentAccountAsync(c)!=Target)throw new InvalidOperationException("Aktivní účet se změnil.");
          var latest=Sessions.Threads;
          if(latest.Any(t=>SwitchPreflight.Conflicts(t,chat.Id,Automatic)&&!(Batch!=null&&Turns.TryGetValue(t.Id,out var prior)&&prior==t.LastTurnId))||
             !latest.Any(t=>t.Id==chat.Id&&t.LastTurnId==chat.OriginalTurnId&&t.Status=="idle"&&!t.Waiting))
              throw new InvalidOperationException("Pokračování čeká, protože je rozpracovaný další chat.");
          sending();
        var outcome=await ContinuationReceipt.SendOnceAsync(chat,
            ()=>Sessions.SendToOwnerAsync(thread,"thread-follower-start-turn",SwitchContinuation.StartParameters(chat),2,c,Automatic,Batch==null?null:Turns),
            ()=>Sessions.Threads.FirstOrDefault(t=>t.Id==chat.Id),
            async()=>await CurrentAccountAsync(c)==Target,()=>Task.Delay(1000,c),error=>{
                // Keep the first transport failure across later manual retries.
                // No server text, credentials, account identity or chat text.
                try{
                    var dir=Path.Combine(Service.Vault.DirectoryPath,"continuation-diagnostics");
                    Directory.CreateDirectory(dir);
                    var path=Path.Combine(dir,Guid.Parse(chat.ContinueMessageId).ToString("N")+".json");
                    using var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.Read);
                    JsonSerializer.Serialize(file,new{at=DateTimeOffset.UtcNow,phase="receipt",errorType=error.GetType().Name});
                }catch(Exception){ /* Diagnostics must not replace the send outcome. */ }
            },c,id=>{ReceiptTurn=id;Turns[chat.Id]=id;});
        if(Batch!=null&&!Turns.ContainsKey(chat.Id)){
            var fresh=Sessions.Threads.FirstOrDefault(t=>t.Id==chat.Id);
            if(ContinuationReceipt.Evidence(chat,fresh)!=null)Turns[chat.Id]=fresh!.LastTurnId!;
        }
        return outcome;
    }
    public async ValueTask DisposeAsync(){if(Metadata!=null)await Metadata.DisposeAsync();await Backend.DisposeAsync();}
}
