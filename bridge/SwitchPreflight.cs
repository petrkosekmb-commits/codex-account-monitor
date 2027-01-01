using CodexAccountDesk;

internal sealed class SwitchPreconditionException(string message):Exception(message) { }

// These checks run before any checkpoint, desktop close or account write.
internal static class SwitchPreflight
{
    // A waiting sibling is never selected or sent a response. Re-evaluate the
    // live snapshot at capture, immediately before closing and before sending.
    // Capture only. Starting a new turn still requires a fresh idle owner.
    internal static bool ExactQuotaFailure(DesktopThreadState? t,string original)
        => t!=null && !t.Waiting && t.Status is ("idle" or "systemError" or "notLoaded") &&
           !string.IsNullOrEmpty(original) && t.LastTurnId==original &&
           t.LastTurnStatus=="failed" && t.LastTurnErrorCode=="usageLimitExceeded";
    // True means a fresh owner has loaded the original idle turn. A changed
    // identity, a pending question or a newly running turn must stop delivery.
    internal static bool ReadyForBatch(DesktopThreadState? t,string original)
    {
        if(t==null)return false;
        if(t.Waiting||t.Status=="active"||t.LastTurnStatus is "inProgress" or "completed"||
           (!string.IsNullOrEmpty(t.LastTurnId)&&t.LastTurnId!=original))
            throw new SwitchPreconditionException("Původní úloha se změnila. Pokračování se neodešle.");
        return t.Status=="idle"&&!string.IsNullOrEmpty(original)&&t.LastTurnId==original;
    }
    internal static bool Conflicts(DesktopThreadState t,string? selected,bool automatic)
    {
        if(t.Waiting)return !automatic||string.IsNullOrEmpty(selected)||string.IsNullOrEmpty(t.Id)||t.Id==selected;
        return t.Id!=selected&&(t.Status=="active"||t.LastTurnStatus=="inProgress");
    }

    internal static void ValidateIdle(SessionActivity activity, DesktopThreadState[] threads)
    {
        if(!activity.Available||activity.Queued!=0||activity.PausedQueued!=0||activity.Goals!=0||activity.PausedGoals!=0||activity.QueueProblem!=null||threads.Any(t=>t.Status!="idle"||t.Waiting||t.Goal!=null||t.LastTurnStatus is not (null or "completed")))
            throw new SwitchPreconditionException("Samostatné přepnutí čeká na dokončení úloh, front a schválení.");
    }
    internal static bool Unsent(AccountSwitchPlan? plan,string? id,string? thread,string? original,Dictionary<string,string>? group)
    {
        if(plan==null||plan.Phase!=SwitchPhase.Launching||!plan.AccountApplied||string.IsNullOrEmpty(id)||plan.Id!=id||
           string.IsNullOrEmpty(thread)||string.IsNullOrEmpty(original)||plan.Chats.Count!=(group?.Count??1)||
           !plan.Chats.Any(c=>c.Id==thread&&c.OriginalTurnId==original)||
           plan.Chats.Select(c=>c.Id).Distinct().Count()!=plan.Chats.Count||
           plan.Chats.Select(c=>c.ContinueMessageId).Distinct().Count()!=plan.Chats.Count)return false;
        return plan.Chats.All(c=>c.ResumeState==ChatResumeState.Pending&&!string.IsNullOrEmpty(c.ContinueMessageId)&&
            !string.IsNullOrEmpty(c.OriginalTurnId)&&(group==null||group.TryGetValue(c.Id,out var prior)&&prior==c.OriginalTurnId));
    }
    internal static void Validate(string? source, string target, bool resume, AccountSwitchPlan? plan, bool verifiedBatch=false)
    {
        if (string.IsNullOrWhiteSpace(source))
            throw new SwitchPreconditionException("Aktivní přihlášení Codexu není ověřené. Přepnutí nebylo zahájeno.");
        if (resume)
        {
            if (plan == null || plan.TargetAccountKey != target || (plan.Chats.Count > 1 && !verifiedBatch))
                throw new SwitchPreconditionException("Uložený přechod neodpovídá vybranému účtu a jednomu chatu. Pokračování nebylo odesláno.");
            if (plan.AccountApplied ? source != target : source != plan.SourceAccountKey && !(source == target && plan.Phase == SwitchPhase.Applying))
                throw new SwitchPreconditionException("Aktivní účet se od uloženého přechodu změnil. Tento přechod nelze bezpečně obnovit.");
        }
        else
        {
            if (plan != null) throw new SwitchPreconditionException("Nejdřív vyřeš předchozí nedokončený přechod.");
            if (source == target) throw new SwitchPreconditionException("Vybraný účet už je aktivní. Další přepnutí není potřeba.");
        }
    }

    internal static void RequireCapacity(UsageSnapshot? usage, DateTimeOffset now)
    {
        var bucket = usage?.Buckets.FirstOrDefault(b => b.Id == "codex");
        var windows = new[] { bucket?.Primary, bucket?.Secondary }.OfType<UsageWindow>().ToArray();
        if (usage == null || usage.CheckedAt < now.AddMinutes(-2) || usage.CheckedAt > now.AddSeconds(5) ||
            usage.OrdinaryUsageAllowed == false || bucket == null || bucket.SpendControlReached == true ||
            !string.IsNullOrEmpty(bucket.LimitState) || windows.Length == 0 ||
            windows.Any(w => !double.IsFinite(w.UsedPercent) || w.UsedPercent is < 0 or >= 100 ||
                w.ResetsAt <= now.ToUnixTimeSeconds()))
            throw new SwitchPreconditionException("Cílový účet nemá čerstvě ověřený volný limit. Přepnutí se zastavilo.");
    }

    internal static void ValidateTarget(string? error)
    {
        if (error != null)
            throw new SwitchPreconditionException("Kontrola cílového účtu selhala. " + AccountErrors.Describe(error));
    }

    internal static void ValidateSource(string? expected, string? actual)
    {
        if (string.IsNullOrWhiteSpace(expected) || string.IsNullOrWhiteSpace(actual))
            throw new SwitchPreconditionException("Aktivní přihlášení Codexu není ověřené. Přepnutí bylo zastaveno.");
        if (expected != actual)
            throw new SwitchPreconditionException("Aktivní účet se během přípravy změnil. Přepnutí bylo zastaveno.");
    }
}
