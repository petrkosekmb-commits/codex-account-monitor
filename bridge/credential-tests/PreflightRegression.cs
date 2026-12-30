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
        var waiter=new DesktopThreadState("other","owner","active",true,null,null,"resumed","old","inProgress",null);
        if(SwitchPreflight.Conflicts(waiter,"task",true)||!SwitchPreflight.Conflicts(waiter,"other",true)||
           !SwitchPreflight.Conflicts(waiter,"task",false)||!SwitchPreflight.Conflicts(waiter with{Waiting=false},"task",true))
            throw new Exception("waiting sibling isolation");
        Console.WriteLine("PASS only an automatic switch may isolate a waiting sibling");
        var later=new DesktopThreadState("task","owner","active",false,null,null,"resumed","new","inProgress","manual",now.ToUnixTimeMilliseconds()+1000);
        foreach(var status in new[]{"idle","systemError","notLoaded"}){
            var stopped=later with{Status=status,LastTurnStatus="failed",LastTurnErrorCode="usageLimitExceeded"};
            if(!SwitchPreflight.ExactQuotaFailure(stopped,"new")||
                SwitchPreflight.ExactQuotaFailure(stopped,"old")||
                SwitchPreflight.ExactQuotaFailure(stopped with{Waiting=true},"new")||
                SwitchPreflight.ExactQuotaFailure(stopped with{Status="active"},"new")||
                SwitchPreflight.ExactQuotaFailure(stopped with{LastTurnErrorCode="other"},"new")||
                SwitchPreflight.ExactQuotaFailure(stopped with{LastTurnStatus="completed"},"new"))
                throw new Exception("quota group capture");
        }
        Console.WriteLine("PASS quota group capture for three terminal statuses");
        var owner=later with{Status="idle",LastTurnStatus="failed"};
        if(!SwitchPreflight.ReadyForBatch(owner,"new")||SwitchPreflight.ReadyForBatch(null,"new")||
           SwitchPreflight.ReadyForBatch(owner with{Status="notLoaded"},"new")||
           SwitchPreflight.ReadyForBatch(owner with{Status="systemError"},"new"))
            throw new Exception("batch owner readiness");
        foreach(var changed in new[]{later,owner with{Waiting=true},owner with{LastTurnId="another"},owner with{LastTurnStatus="completed"}})
            Reject(()=>SwitchPreflight.ReadyForBatch(changed,"new"),"změnila");
        Console.WriteLine("PASS all original owners must be idle before batch delivery");
        bool Retire(DesktopThreadState t,bool skip=false,string account="target",bool connected=true,string? planId=null)
            => SwitchRecovery.CanRetireLaunch(stalled,planId??stalled.Id,account,true,connected,"task","old","unsent",new[]{t},skip);
        if(!Retire(later)||Retire(later with{Waiting=true})||Retire(later with{Id="other"})||
            Retire(later with{LastMessageId="unsent"})||Retire(later with{LastTurnId="old"})||
            Retire(later with{LastTurnStartedAtMs=now.ToUnixTimeMilliseconds()})||
            Retire(later with{LastTurnStartedAtMs=null})||Retire(later with{ResumeState=null})||
            Retire(later,account:"wrong")||Retire(later,connected:false)||Retire(later,planId:Guid.NewGuid().ToString())||
            !Retire(later with{LastTurnId="old"},true))throw new Exception("stalled launch evidence");
        stalled.SourceAccountKey="source";
        bool ResetLaunch(string account="source",string? key=null,string message="unsent")
            => SwitchRecovery.CanResetLaunch(stalled,key??stalled.Id,account,"task","old",message);
        if(!ResetLaunch()||!ResetLaunch("target")||ResetLaunch("other")||ResetLaunch("")||
           ResetLaunch(key:Guid.NewGuid().ToString())||ResetLaunch(message:"other")||Retire(later,true,"source"))
            throw new Exception("reset requires same unsent plan and current source or target");
        stalled.AccountApplied=false;
        if(ResetLaunch())throw new Exception("unapplied plan");
        stalled.AccountApplied=true;
        Console.WriteLine("PASS explicit reset on source or target only");
        foreach(var uncertain in new[]{ChatResumeState.Sending,ChatResumeState.Unconfirmed,ChatResumeState.Failed}){
            stalled.Chats[0].ResumeState=uncertain;
            if(ResetLaunch()||Retire(later)||Retire(later,true))throw new Exception("uncertain delivery cannot be retired");
        }
        stalled.Chats[0].ResumeState=ChatResumeState.Pending;
        stalled.Phase=SwitchPhase.Resuming;
        if(!SwitchRecovery.CanResetLaunch(stalled,stalled.Id,"target","task","old","unsent",true)
            || SwitchRecovery.CanResetLaunch(stalled,stalled.Id,"wrong","task","old","unsent",true)
            || SwitchRecovery.CanResetLaunch(stalled,"wrong","target","task","old","unsent",true))
            throw new Exception("explicit abandonment guard");
        if(ResetLaunch()||Retire(later)||Retire(later,true))throw new Exception("resuming cannot be discarded");
        Console.WriteLine("PASS retire only exact unsent launch after later work or explicit skip");
        var applying=new AccountSwitchPlan{SourceAccountKey="a",TargetAccountKey="b",Phase=SwitchPhase.Applying};
        string? Outcome(string? current,string? expected=null,bool connected=true,bool running=true)
            => SwitchRecovery.IdleOutcome(applying,expected??applying.Id,current,"a","b",running,connected);
        if(Outcome("a")!="unchanged"||Outcome("b")!="target"||Outcome(null)!=null||Outcome("third")!=null||
           Outcome("a",Guid.NewGuid().ToString())!=null||Outcome("a",connected:false)!=null||Outcome("b",running:false)!=null||
           SwitchRecovery.IdleOutcome(applying,applying.Id,"a","other","b",true,true)!=null)
            throw new Exception("idle apply identity mismatch");
        applying.Phase=SwitchPhase.Closing;
        if(Outcome("b")!=null||Outcome("a")!="unchanged")throw new Exception("closing cannot prove target");
        applying.Phase=SwitchPhase.Applying;
        applying.Chats.Add(new SwitchChat{ResumeState=ChatResumeState.Pending});
        if(Outcome("a")!=null||Outcome("b")!=null)throw new Exception("queued chat must be preserved");
        applying.Chats[0].ResumeState=ChatResumeState.Unconfirmed;
        if(Outcome("a")!=null)throw new Exception("uncertain chat must be preserved");
        applying.Chats.Clear();applying.AccountApplied=true;
        if(Outcome("b")!=null)throw new Exception("applied launch handled separately");
        Console.WriteLine("PASS idle recovery binds source, target, phase, desktop and exact plan");
        if(OperatingSystem.IsWindows()){
            var oldPath=@"C:\Program Files\WindowsApps\OpenAI.Codex_1.0.0.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe";
            var updated=oldPath.Replace("1.0.0.0","2.0.0.0");
            var cli=updated.Replace("ChatGPT.exe",@"resources\codex.exe");
            if(RuntimeLocator.SelectDesktop(new[]{cli,updated,updated},null)!=updated||
               RuntimeLocator.SelectDesktop(new[]{cli,@"C:\OpenAI\Codex\bin\codex.exe"},null)!=null)
                throw new Exception("a CLI is not a desktop");
            try{RuntimeLocator.SelectDesktop(new[]{oldPath,updated},null);throw new Exception("ambiguous versions accepted");}
            catch(IOException){}
            try{RuntimeLocator.SelectDesktop(new[]{updated},oldPath);throw new Exception("stale pin accepted");}
            catch(IOException){}
            Console.WriteLine("PASS Windows Store update, duplicate renderer, CLI exclusion, stale override");
        }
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
