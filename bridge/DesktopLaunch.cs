using System.Diagnostics;

internal static class DesktopLaunch
{
    internal static ProcessStartInfo AccountOnly(string executable) => Build(executable,null);

    internal static ProcessStartInfo Create(string executable,string? threadId)
    {
        if(!Guid.TryParseExact(threadId,"D",out var id) || id==Guid.Empty)
            throw new InvalidDataException("Chybí ověřený chat pro otevření Codexu.");
        return Build(executable,id.ToString("D"));
    }

    // A shell activation must never accept a caller-supplied path, URI or argument.
    internal static ProcessStartInfo? WindowsFallback(string path)
    {
        const string family = "OpenAI.Codex_";
        const string publisher = "__2p2nqsd0c76g0";
        if (!OperatingSystem.IsWindows() || !Path.IsPathFullyQualified(path)) return null;
        var app = Directory.GetParent(path);
        var package = app?.Parent;
        var store = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps");
        if (app?.Name != "app" || package == null ||
            !string.Equals(package.Parent?.FullName,store,StringComparison.OrdinalIgnoreCase) ||
            !package.Name.StartsWith(family,StringComparison.OrdinalIgnoreCase) ||
            !package.Name.EndsWith(publisher,StringComparison.OrdinalIgnoreCase) ||
            !(Path.GetFileName(path).Equals("ChatGPT.exe",StringComparison.OrdinalIgnoreCase) ||
              Path.GetFileName(path).Equals("Codex.exe",StringComparison.OrdinalIgnoreCase))) return null;
        var explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe");
        var launch = new ProcessStartInfo(explorer){UseShellExecute=false,CreateNoWindow=true};
        launch.ArgumentList.Add(@"shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App");
        return launch;
    }

    // Retry only startup. An already running application may just be slow to connect.
    internal static async Task EnsureStartedAsync(Func<bool> running, Action start,
        Func<CancellationToken,Task> waitReady, Func<CancellationToken,Task> delay, CancellationToken ct, Action? fallback=null)
    {
        for(int attempt=0;attempt<2;attempt++)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                if(!running()) (attempt==1 && fallback!=null ? fallback : start)();
                try { await waitReady(ct); }
                catch(TimeoutException) when(attempt==1 && running())
                {
                    // One final discovery window for slow desktops. No relaunch or IPC reset.
                    ct.ThrowIfCancellationRequested();
                    await waitReady(ct);
                }
                if(!running())throw new TimeoutException("Codex byl během spuštění ukončen.");
                return;
            }
            catch(Exception e) when(attempt==0 && (e is TimeoutException or System.ComponentModel.Win32Exception or IOException))
            {
                await delay(ct);
            }
        }
    }

    private static ProcessStartInfo Build(string executable,string? threadId)
    {
        if(!File.Exists(executable))throw new FileNotFoundException("Chybí aplikace Codex.");
        var start=new ProcessStartInfo(executable){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(executable)!};
        var relay=Path.Combine(AppContext.BaseDirectory,"CodexMonitorRelay.exe");
        if(File.Exists(relay)&&File.Exists(Path.Combine(AppContext.BaseDirectory,"CodexMonitorRelay.bootstrap.json")))
            start.Environment["CODEX_CLI_PATH"]=relay;
        if(threadId==null)return start;
        start.ArgumentList.Add("--single-argument");
        start.ArgumentList.Add("codex://threads/"+threadId);
        return start;
    }
}
