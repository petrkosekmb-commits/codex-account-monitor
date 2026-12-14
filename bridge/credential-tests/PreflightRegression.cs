using CodexAccountDesk;

internal static class PreflightRegression
{
    internal static void Run()
    {
        void Reject(Action action, string expected)
        {
            try { action(); throw new Exception("Unsafe preflight accepted"); }
            catch (SwitchPreconditionException e) { if (!e.Message.Contains(expected)) throw new Exception("Unexpected preflight diagnostic"); }
        }
        SwitchPreflight.Validate("source", "target", false, null);
        var now=DateTimeOffset.UtcNow;
        var usage=new UsageSnapshot {CheckedAt=now};
        void Blocked() => Reject(()=>SwitchPreflight.RequireCapacity(usage,now),"volný limit");
        Blocked();
        var bucket=new UsageBucket {Id="codex",Primary=new UsageWindow {UsedPercent=15}};
        usage.Buckets.Add(bucket);
        SwitchPreflight.RequireCapacity(usage,now);
        bucket.Secondary=new UsageWindow {UsedPercent=100}; Blocked();
        bucket.Secondary=null; usage.OrdinaryUsageAllowed=false; Blocked();
        usage.OrdinaryUsageAllowed=true; usage.CheckedAt=now.AddMinutes(-3); Blocked();
        usage.CheckedAt=now; bucket.Primary.ResetsAt=now.ToUnixTimeSeconds()-1; Blocked();
        var launchOnly=new AccountSwitchPlan{TargetAccountKey="target",AccountApplied=true,Phase=SwitchPhase.Launching};
        if(!SwitchRecovery.CanFinishLaunch(launchOnly,launchOnly.Id,"target",true,true)||
            SwitchRecovery.CanFinishLaunch(launchOnly,launchOnly.Id,"other",true,true)||
            SwitchRecovery.CanFinishLaunch(launchOnly,Guid.NewGuid().ToString(),"target",true,true)||
            SwitchRecovery.CanFinishLaunch(launchOnly,launchOnly.Id,"target",false,true)||
            SwitchRecovery.CanFinishLaunch(launchOnly,launchOnly.Id,"target",true,false))throw new Exception("launch evidence");
        launchOnly.AccountApplied=false;
        if(SwitchRecovery.CanFinishLaunch(launchOnly,launchOnly.Id,"target",true,true))throw new Exception("not applied");
        launchOnly.AccountApplied=true;
        launchOnly.Chats.Add(new SwitchChat());
        if(SwitchRecovery.CanFinishLaunch(launchOnly,launchOnly.Id,"target",true,true))throw new Exception("chat cannot be acknowledged");
        Console.WriteLine("PASS launch confirmation requires exact applied account-only plan and live desktop");
        var stalled=new AccountSwitchPlan{TargetAccountKey="target",AccountApplied=true,Phase=SwitchPhase.Launching,
            RequestedAt=now,Chats={new SwitchChat{Id="task",OriginalTurnId="old",ContinueMessageId="unsent",ResumeState=ChatResumeState.Pending}}};
        var later=new DesktopThreadState("task","owner","active",false,null,null,"resumed","new","inProgress","manual",now.ToUnixTimeMilliseconds()+1000);
        bool Retire(DesktopThreadState t,bool skip=false,string account="target",bool connected=true,string? planId=null)
            => SwitchRecovery.CanRetireLaunch(stalled,planId??stalled.Id,account,true,connected,"task","old","unsent",new[]{t},skip);
        if(!Retire(later)||Retire(later with{Waiting=true})||Retire(later with{Id="other"})||
            Retire(later with{LastMessageId="unsent"})||Retire(later with{LastTurnId="old"})||
            Retire(later with{LastTurnStartedAtMs=now.ToUnixTimeMilliseconds()})||
            Retire(later with{LastTurnStartedAtMs=null})||Retire(later with{ResumeState=null})||
            Retire(later,account:"wrong")||Retire(later,connected:false)||Retire(later,planId:Guid.NewGuid().ToString())||
            !Retire(later with{LastTurnId="old"},true))throw new Exception("stalled launch evidence");
        foreach(var uncertain in new[]{ChatResumeState.Sending,ChatResumeState.Unconfirmed,ChatResumeState.Failed}){
            stalled.Chats[0].ResumeState=uncertain;
            if(Retire(later)||Retire(later,true))throw new Exception("uncertain delivery cannot be retired");
        }
        stalled.Chats[0].ResumeState=ChatResumeState.Pending;
        stalled.Phase=SwitchPhase.Resuming;
        if(Retire(later)||Retire(later,true))throw new Exception("resuming cannot be discarded");
        Console.WriteLine("PASS retire only exact unsent launch after later work or explicit skip");
        var idle=new SessionActivity(true,0,0,0,Queued:0,Goals:0);
        SwitchPreflight.ValidateIdle(idle,Array.Empty<DesktopThreadState>());
        foreach(var activity in new[]{idle with {Available=false},idle with {Queued=1},idle with {Queued=null},idle with {Goals=1},idle with {PausedQueued=1},idle with {PausedGoals=1}})
            Reject(()=>SwitchPreflight.ValidateIdle(activity,Array.Empty<DesktopThreadState>()),"Samostatné přepnutí čeká");
        var done=new DesktopThreadState("chat","owner","idle",false,null,null,"resumed","turn","completed",null);
        SwitchPreflight.ValidateIdle(idle,new[]{done});
        foreach(var thread in new[]{done with {Status="active"},done with {Waiting=true},done with {LastTurnStatus="failed"},done with {LastTurnStatus="interrupted"},done with {Goal="usageLimited"}})
            Reject(()=>SwitchPreflight.ValidateIdle(idle,new[]{thread}),"Samostatné přepnutí čeká");
        SwitchPreflight.ValidateSource("source", "source");
        Reject(() => SwitchPreflight.ValidateSource("source", "other"), "během přípravy změnil");
        Reject(() => SwitchPreflight.ValidateSource("source", null), "není ověřené");
        Reject(() => SwitchPreflight.ValidateSource(null, "source"), "není ověřené");
        Reject(() => SwitchPreflight.Validate(null, "target", false, null), "není ověřené");
        Reject(() => SwitchPreflight.Validate("target", "target", false, null), "už je aktivní");
        Reject(() => SwitchPreflight.Validate("source", "target", true, null), "Uložený přechod");
        var plan = new AccountSwitchPlan { SourceAccountKey = "source", TargetAccountKey = "target", AccountApplied = true,
            Phase = SwitchPhase.Resuming, Chats = new() { new SwitchChat { Id = Guid.NewGuid().ToString() } } };
        SwitchPreflight.Validate("target", "target", true, plan);
        Reject(() => SwitchPreflight.Validate("other", "target", true, plan), "Aktivní účet se");
        Reject(() => SwitchPreflight.Validate("source", "target", false, plan), "předchozí nedokončený");
        SwitchPreflight.ValidateTarget(null);
        Reject(() => SwitchPreflight.ValidateTarget("session_reauthentication_required"), "vyžaduje nové přihlášení");
        Reject(() => SwitchPreflight.ValidateTarget("usage_check_retry"), "kontrola se zopakuje");
        Reject(() => SwitchPreflight.ValidateTarget("secret-server-response"), "Účet se nepodařilo ověřit");
        Console.WriteLine("PASS preflight rejects missing/changed/current identities and reports safe target errors before any account write");
    }
}
