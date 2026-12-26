using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace CodexAccountDesk;

internal sealed record CodexInstallation(string CliPath, string DesktopPath);

internal static class RuntimeLocator
{
    public static async Task<CodexInstallation> FindAsync(CancellationToken cancellation)
    {
        if (OperatingSystem.IsMacOS()) return await MacDesktop.FindAsync(cancellation);
        if (OperatingSystem.IsLinux())
        {
            using var installation = LinuxClientDiscovery.Open(null, cancellation);
            return new(installation.Cli.Path, installation.Desktop!.Path);
        }
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("Codex discovery requires a supported platform provider.");
        var desktop = await FindDesktopAsync(cancellation);
        var candidates = new List<string>();
        var overrideCli = Environment.GetEnvironmentVariable("CODEX_ACCOUNT_DESK_CLI");
        if (!string.IsNullOrWhiteSpace(overrideCli)) candidates.Add(overrideCli);
        // Use the matching desktop CLI before PATH aliases or installations left by an update.
        if (desktop.Length > 0) candidates.Add(Path.Combine(Path.GetDirectoryName(desktop)!, "resources", "codex.exe"));
        foreach (var entry in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
            if (entry.Trim(' ', '"').Length > 0) candidates.Add(Path.Combine(entry.Trim(' ', '"'), "codex.exe"));
        var installedBin = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenAI", "Codex", "bin");
        if (Directory.Exists(installedBin)) candidates.AddRange(Directory.GetDirectories(installedBin).OrderByDescending(Directory.GetLastWriteTimeUtc).Select(d => Path.Combine(d, "codex.exe")));
        var cli = candidates.FirstOrDefault(File.Exists) ?? throw new FileNotFoundException("Codex가 설치되지 않았습니다. Codex 데스크톱 앱 또는 CLI를 먼저 설치해 주세요.");
        return new CodexInstallation(Path.GetFullPath(cli), desktop);
    }
    // Only the desktop image owns the UI. The bundled resources\codex.exe is a CLI.
    internal static bool IsDesktopImage(string path)
    {
        if (!Path.IsPathFullyQualified(path)) return false;
        var file = Path.GetFileName(path);
        if (!file.Equals("ChatGPT.exe", StringComparison.OrdinalIgnoreCase) &&
            !file.Equals("Codex.exe", StringComparison.OrdinalIgnoreCase)) return false;
        var dir = Path.GetDirectoryName(path);
        if (dir == null) return false;
        if (dir.EndsWith(@"\OpenAI\Codex", StringComparison.OrdinalIgnoreCase) ||
            dir.EndsWith(@"\OpenAI\Codex\app", StringComparison.OrdinalIgnoreCase)) return true;
        if (!Path.GetFileName(dir).Equals("app", StringComparison.OrdinalIgnoreCase)) return false;
        var package = Path.GetDirectoryName(dir);
        return package != null && Path.GetFileName(package).StartsWith("OpenAI.Codex_", StringComparison.OrdinalIgnoreCase) &&
            Path.GetFileName(package).EndsWith("__2p2nqsd0c76g0", StringComparison.OrdinalIgnoreCase) &&
            string.Equals(Path.GetFileName(Path.GetDirectoryName(package)), "WindowsApps", StringComparison.OrdinalIgnoreCase);
    }
    internal static string? SelectDesktop(IEnumerable<string> paths, string? configured)
    {
        var images = paths.Where(path => IsDesktopImage(path) ||
                string.Equals(path, configured, StringComparison.OrdinalIgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        if (images.Length > 1 || images.Length == 1 && configured != null &&
            !string.Equals(images[0], configured, StringComparison.OrdinalIgnoreCase))
            throw new IOException("Nelze jednoznačně ověřit běžící instalaci Codexu.");
        return images.SingleOrDefault();
    }
    internal static string? RunningDesktop(string? configured = null)
    {
        var paths = new List<string>();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "ChatGPT", "Codex" };
        if (!string.IsNullOrEmpty(configured)) names.Add(Path.GetFileNameWithoutExtension(configured));
        foreach (var name in names)
        {
            var processes = Process.GetProcessesByName(name);
            try
            {
                foreach (var process in processes)
                {
                    try { if (WindowsProcessImage.Read(process) is string path) paths.Add(path); }
                    catch (InvalidOperationException) when (process.HasExited) { }
                }
            }
            finally { foreach (var process in processes) process.Dispose(); }
        }
        return SelectDesktop(paths, configured);
    }
    internal static bool AnyDesktopRunning(string pinned)
        => RunningDesktopForGuard(pinned) != null;

    // An updated package starting during shutdown must also block the write.
    private static string? RunningDesktopForGuard(string pinned)
        => RunningDesktop(IsDesktopImage(pinned) ? null : pinned);

    private static async Task<string> FindDesktopAsync(CancellationToken cancellation)
    {
        var overrideDesktop = Environment.GetEnvironmentVariable("CODEX_ACCOUNT_DESK_DESKTOP");
        if (!string.IsNullOrWhiteSpace(overrideDesktop))
        {
            if (!File.Exists(overrideDesktop)) throw new FileNotFoundException("지정한 Codex 앱 경로가 없습니다.");
            return Path.GetFullPath(overrideDesktop);
        }
        var running = RunningDesktop();
        if (running != null) return running;
        var powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe");
        var start = new ProcessStartInfo(powershell) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var argument in new[] { "-NoProfile", "-NonInteractive", "-Command", "Get-AppxPackage OpenAI.Codex | Select-Object -ExpandProperty InstallLocation" }) start.ArgumentList.Add(argument);
        using var lookup = Process.Start(start) ?? throw new IOException("Codex 설치 경로를 조회할 수 없습니다.");
        var output = lookup.StandardOutput.ReadToEndAsync(cancellation);
        var errors = lookup.StandardError.ReadToEndAsync(cancellation);
        await lookup.WaitForExitAsync(cancellation);
        await errors;
        var packagePath = (await output).Trim();
        if (lookup.ExitCode != 0) throw new IOException("Windows에서 Codex 설치 정보를 읽을 수 없습니다.");
        foreach (var name in new[] { "ChatGPT.exe", "Codex.exe" })
        {
            var candidate = Path.Combine(packagePath, "app", name);
            if (packagePath.Length > 0 && File.Exists(candidate)) return candidate;
        }
        return "";
    }
    public static bool IsDesktopRunning(string executable)
    {
        if (OperatingSystem.IsLinux()) return executable.Length != 0 && LinuxDesktopRuntime.Running().Length != 0;
        RequirePlatform();
        if (OperatingSystem.IsMacOS()) return MacDesktop.IsRunning(executable);
        if (executable.Length == 0) return false;
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(executable)))
        {
            using (process)
            {
                try { if (string.Equals(WindowsProcessImage.Read(process), executable, StringComparison.OrdinalIgnoreCase)) return true; }
                catch (InvalidOperationException) { }

            }
        }
        return false;
    }
    public static void LaunchDesktop(string executable)
    {
        RequirePlatform();
        if (OperatingSystem.IsMacOS()) { MacDesktop.Launch(executable); return; }
        if (executable.Length == 0 || !File.Exists(executable)) throw new FileNotFoundException("Codex 데스크톱 앱을 찾을 수 없습니다. 계정은 적용됐으므로 Codex를 직접 실행해 주세요.");
        var start = new ProcessStartInfo(executable) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(executable)! };
        Process.Start(start)?.Dispose();
    }
    public static void OpenDesktopThread(string executable, string id)
    {
        if (!Guid.TryParse(id, out _)) throw new InvalidDataException("채팅 ID가 올바르지 않습니다.");
        RequirePlatform();
        if (OperatingSystem.IsMacOS()) { MacDesktop.Launch(executable, "codex://threads/" + id); return; }
        if (!File.Exists(executable)) throw new FileNotFoundException("Codex 데스크톱 앱을 찾을 수 없습니다.");
        var start = new ProcessStartInfo(executable) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(executable)! };
        start.ArgumentList.Add("codex://threads/" + id);
        Process.Start(start)?.Dispose();
    }
    private static void RequirePlatform()
    {
        if (!OperatingSystem.IsWindows() && !OperatingSystem.IsMacOS())
            throw new PlatformNotSupportedException("Codex client lifecycle requires a supported platform provider.");
    }
}
