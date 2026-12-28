using CodexAccountDesk;

// This backend never renames chats. A missing display title is not a missing
// identity: CaptureAsync verifies the exact discovered thread before this point.
internal static class SwitchPreparation
{
    public static async Task<AccountSwitchPlan> PrepareAsync(IAccountSwitchBackend backend,
        string target, DateTimeOffset at, Action<AccountSwitchPlan> checkpoint, CancellationToken ct,
        string? expectedSource = null, bool accountOnly = false, int expectedCount = 1)
    {
        ct.ThrowIfCancellationRequested();
        var source=await backend.CurrentAccountAsync(ct);
        SwitchPreflight.ValidateSource(expectedSource ?? source, source);
        var chats=await backend.CaptureAsync(ct);
        if(accountOnly ? chats.Length!=0 : expectedCount<1 || chats.Length!=expectedCount || chats.Any(t=>!Guid.TryParse(t.Id,out var id)||id==Guid.Empty) || chats.Select(t=>Guid.Parse(t.Id)).Distinct().Count()!=expectedCount)
            throw new InvalidDataException("Rozpracovaný chat nemá jednoznačnou ověřenou identitu.");
        foreach(var chat in chats)chat.BackupTitle=chat.OriginalTitle;
        ct.ThrowIfCancellationRequested();
        SwitchPreflight.ValidateSource(source, await backend.CurrentAccountAsync(ct));
        ct.ThrowIfCancellationRequested();
        var plan=new AccountSwitchPlan {SourceAccountKey=source,TargetAccountKey=target,
            RequestedAt=at,Chats=chats.ToList(),Phase=SwitchPhase.BackingUp};
        checkpoint(plan);
        return plan;
    }
}
