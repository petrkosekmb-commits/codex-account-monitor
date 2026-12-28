using CodexAccountDesk;
using System.Diagnostics;
using System.Runtime.InteropServices;

// Close only the verified desktop window. Restart Manager can include other
// applications in a shutdown; the monitor must stay outside that operation.
internal static class DesktopClose
{
    internal static async Task<string> StableSourceAsync(string source,Func<Task<string?>> read,Func<bool> running,Func<CancellationToken,Task> wait,CancellationToken ct)
    {
        int matches=0;
        for(int i=0;i<40;i++){
            ct.ThrowIfCancellationRequested();
            if(running())throw new DesktopCloseException("Codex se znovu spustil. Účet nebyl přepsán.");
            string? current;
            try {current=await read();}
            catch(IOException){current=null;}
            catch(System.Text.Json.JsonException){current=null;}
            if(current!=null&&current!=source)throw new DesktopCloseException("Po zavření se změnil účet. Přepnutí zastaveno.");
            matches=current==null?0:matches+1;
            if(matches>=2&&!running())return source;
            await wait(ct);
        }
        throw new DesktopCloseException("Po zavření nelze potvrdit původní účet. Přihlášení nebylo přepsáno.");
    }
    private static IntPtr LiveWindow(Process p){
        try{return p.HasExited?IntPtr.Zero:p.MainWindowHandle;}
        catch(InvalidOperationException) when(p.HasExited){return IntPtr.Zero;}
    }
    private const uint QueryEndSession=0x0011,EndSession=0x0016;
    private const uint AbortIfHung=0x0002,Block=0x0001;
    [DllImport("user32.dll",SetLastError=true)]
    private static extern IntPtr SendMessageTimeoutW(IntPtr window,uint message,UIntPtr wParam,IntPtr lParam,uint flags,uint timeout,out UIntPtr result);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window,out uint processId);
    internal static async Task CloseAsync(string executable,Func<bool> anyDesktopRunning,CancellationToken cancellation)
    {
        var matching=new List<Process>();
        try
        {
            foreach(var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(executable)))
            {
                try { if(string.Equals(WindowsProcessImage.Read(process),executable,StringComparison.OrdinalIgnoreCase))matching.Add(process);else process.Dispose(); }
                catch(InvalidOperationException){process.Dispose();}
            }
            if(matching.Count==0)throw new DesktopCloseException("Původní okno Codexu už neběží. Přepnutí bylo zastaveno.");
            var targets=matching.Select(p=>(Process:p,Window:LiveWindow(p))).Where(t=>t.Window!=IntPtr.Zero).ToArray();
            if(targets.Length==0)throw new DesktopCloseException("Codex nemá ověřené hlavní okno. Ukonči jej z nabídky aplikace.");
            await CloseTargetsAsync(targets,cancellation);
            await WaitForQuietAsync(anyDesktopRunning,ct=>Task.Delay(200,ct),cancellation);
        }
        finally {foreach(var process in matching)process.Dispose();}
    }
    // Take fresh process snapshots, including children created after WM_ENDSESSION.
    // Four consecutive quiet samples span 600 ms. Never kill a new process.
    internal static async Task WaitForQuietAsync(Func<bool> running,Func<CancellationToken,Task> wait,CancellationToken ct)
    {
        int quiet=0;
        for(int i=0;i<150;i++)
        {
            ct.ThrowIfCancellationRequested();
            quiet=running()?0:quiet+1;
            if(quiet==4)return;
            await wait(ct);
        }
        throw new DesktopCloseException("Codex po zavření okna stále běží. Přihlášení zůstalo beze změny.");
    }

    internal static async Task CloseTargetsAsync((Process Process,IntPtr Window)[] targets,CancellationToken cancellation)
    {
        foreach(var target in targets)
        {
            cancellation.ThrowIfCancellationRequested();
            GetWindowThreadProcessId(target.Window,out var pid);
            if(pid!=(uint)target.Process.Id||target.Process.HasExited)throw new DesktopCloseException("Okno Codexu změnilo vlastníka; přepnutí bylo zastaveno.");
            var ok=SendMessageTimeoutW(target.Window,QueryEndSession,UIntPtr.Zero,new IntPtr(1),AbortIfHung|Block,5000,out var accepted);
            if(ok==IntPtr.Zero||accepted==UIntPtr.Zero)throw new DesktopCloseException("Codex odmítl ukončení nebo čeká na odpověď. Vyřeš požadavek v jeho okně; účet zůstal zachovaný.");
        }
        foreach(var target in targets)
        {
            cancellation.ThrowIfCancellationRequested();
            GetWindowThreadProcessId(target.Window,out var pid);
            if(target.Process.HasExited)continue;
            if(pid!=(uint)target.Process.Id)throw new DesktopCloseException("Vlastník okna se změnil.");
            if(SendMessageTimeoutW(target.Window,EndSession,new UIntPtr(1),new IntPtr(1),AbortIfHung|Block,5000,out _)==IntPtr.Zero&&!target.Process.HasExited)
                throw new DesktopCloseException("Codex nepotvrdil ukončení. Přihlášení nebylo změněno.");
        }
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        deadline.CancelAfter(TimeSpan.FromSeconds(30));
        try{
            // A window can disappear during WM_ENDSESSION. Do not register
            // an asynchronous exit handler on an already terminated process.
            while(targets.Any(t=>!t.Process.HasExited))await Task.Delay(100,deadline.Token);
        }
        catch(OperationCanceledException) when(!cancellation.IsCancellationRequested){throw new TimeoutException("Codex se včas neukončil. Přihlášení nebylo změněno.");}
    }
}
internal sealed class DesktopCloseException(string message):IOException(message);
