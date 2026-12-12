using CodexAccountDesk;
internal static class SwitchRecovery
{
    internal static bool CanFinishLaunch(AccountSwitchPlan? plan,string? expectedId,string? current,bool running,bool connected)
        => plan!=null && plan.AccountApplied && plan.Phase==SwitchPhase.Launching &&
           Guid.TryParse(expectedId,out _) && plan.Id==expectedId && plan.Chats.Count==0 &&
           !string.IsNullOrEmpty(current) && current==plan.TargetAccountKey && running && connected;

    internal static bool CanDismiss(AccountSwitchPlan plan,string? current)
        => !plan.AccountApplied && current==plan.SourceAccountKey && current!=plan.TargetAccountKey
           && plan.Phase is not (SwitchPhase.Resuming or SwitchPhase.Finished)
           && plan.Chats.All(c=>c.ResumeState is ChatResumeState.Pending or ChatResumeState.Failed);
}
