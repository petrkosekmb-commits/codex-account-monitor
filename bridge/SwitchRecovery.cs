using CodexAccountDesk;
internal static class SwitchRecovery
{
    // Manual abandonment only. No desktop receipt or delivery is inferred.
    internal static bool CanResetLaunch(AccountSwitchPlan? plan,string? expectedId,string? current,
        string? threadId,string? original,string? message,bool abandon=false)
    {
        if(plan==null||!plan.AccountApplied||(plan.Phase!=SwitchPhase.Launching&&!(abandon&&plan.Phase==SwitchPhase.Resuming))||
           !Guid.TryParse(expectedId,out var key)||key==Guid.Empty||expectedId!=plan.Id||
           string.IsNullOrEmpty(current)||string.IsNullOrEmpty(plan.SourceAccountKey)||
           string.IsNullOrEmpty(plan.TargetAccountKey)||plan.SourceAccountKey==plan.TargetAccountKey||
           (current!=plan.SourceAccountKey&&current!=plan.TargetAccountKey))return false;
        if(plan.Chats.Count==0)return threadId==null&&original==null&&message==null;
        if(abandon && (plan.Phase==SwitchPhase.Resuming||plan.Chats.Count>1))
            return plan.Chats[0].Id==threadId && !string.IsNullOrEmpty(threadId)
                && plan.Chats[0].OriginalTurnId==original && !string.IsNullOrEmpty(original)
                && plan.Chats[0].ContinueMessageId==message && !string.IsNullOrEmpty(message);
        if(plan.Chats.Count!=1)return false;
        var chat=plan.Chats[0];
        return chat.ResumeState==ChatResumeState.Pending &&
               !string.IsNullOrEmpty(threadId)&&chat.Id==threadId&&
               !string.IsNullOrEmpty(original)&&chat.OriginalTurnId==original&&
               !string.IsNullOrEmpty(message)&&chat.ContinueMessageId==message;
    }

    internal static bool CanFinishLaunch(AccountSwitchPlan? plan,string? expectedId,string? current,bool running,bool connected)
        => plan!=null && plan.AccountApplied && plan.Phase==SwitchPhase.Launching &&
           Guid.TryParse(expectedId,out _) && plan.Id==expectedId && plan.Chats.Count==0 &&
           !string.IsNullOrEmpty(current) && current==plan.TargetAccountKey && running && connected;

    // Launching + Pending precedes the durable Sending checkpoint. A newer turn
    // supersedes this unsent request, but is never evidence of our own delivery.
    internal static bool CanRetireLaunch(AccountSwitchPlan? plan,string? expectedId,string? current,
        bool running,bool connected,string? threadId,string? original,string? message,
        DesktopThreadState[] threads,bool skipRequested)
    {
        if(plan==null||!plan.AccountApplied||plan.Phase!=SwitchPhase.Launching||plan.Chats.Count!=1||
           !Guid.TryParse(expectedId,out _)||plan.Id!=expectedId||string.IsNullOrEmpty(current)||
           current!=plan.TargetAccountKey||!running||!connected)return false;
        var chat=plan.Chats[0];
        if(chat.ResumeState!=ChatResumeState.Pending||string.IsNullOrEmpty(threadId)||chat.Id!=threadId||
           string.IsNullOrEmpty(original)||chat.OriginalTurnId!=original||
           string.IsNullOrEmpty(message)||chat.ContinueMessageId!=message)return false;
        if(skipRequested)return true;
        var matches=threads.Where(t=>t.Id==threadId).ToArray();
        if(matches.Length!=1)return false;
        var t=matches[0];
        return !t.Waiting && t.ResumeState=="resumed" && !string.IsNullOrEmpty(t.LastTurnId) &&
            t.LastTurnId!=original && !string.IsNullOrEmpty(t.LastMessageId) && t.LastMessageId!=message &&
            plan.RequestedAt!=default && t.LastTurnStartedAtMs>plan.RequestedAt.ToUnixTimeMilliseconds();
    }

    // A missing checkpoint is not evidence that the account write failed.
    // Settle only a chat-free operation after reading the canonical identity.
    internal static string? IdleOutcome(AccountSwitchPlan? plan,string? expected,string? current,
        string? source,string? target,bool running,bool connected)
    {
        if(plan==null||plan.AccountApplied||plan.Chats.Count!=0||!running||!connected||
           !Guid.TryParse(expected,out var key)||key==Guid.Empty||expected!=plan.Id||
           string.IsNullOrEmpty(source)||string.IsNullOrEmpty(target)||source==target||
           source!=plan.SourceAccountKey||target!=plan.TargetAccountKey)return null;
        if(plan.Phase is not (SwitchPhase.Applying or SwitchPhase.Closing))return null;
        if(current==source)return "unchanged";
        if(current==target&&plan.Phase==SwitchPhase.Applying)return "target";
        return null;
    }

    internal static bool CanDismiss(AccountSwitchPlan plan,string? current)
        => !plan.AccountApplied && current==plan.SourceAccountKey && current!=plan.TargetAccountKey
           && plan.Phase is not (SwitchPhase.Resuming or SwitchPhase.Finished)
           && plan.Chats.All(c=>c.ResumeState is ChatResumeState.Pending or ChatResumeState.Failed);
}
