using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

internal static class Launcher
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string root = Environment.GetEnvironmentVariable("GROK_SUITE_INSTALL_ROOT");
            if (String.IsNullOrEmpty(root))
                root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GrokDesktopSuite", "App");
            Directory.CreateDirectory(root);
            string stable = Path.Combine(root, "Grok Desktop Suite.exe");
            using (var gate = new Mutex(false, @"Local\GrokDesktopSuiteInstall"))
            {
                try { gate.WaitOne(); }
                catch (AbandonedMutexException) {}
                try
                {
                    var assembly = Assembly.GetExecutingAssembly();
                    string id;
                    using (var payload = assembly.GetManifestResourceStream("Payload.zip"))
                    using (var hash = SHA256.Create())
                        id = BitConverter.ToString(hash.ComputeHash(payload)).Replace("-", "").Substring(0, 20);
                    string app = Path.Combine(root, id);
                    string electron = Path.Combine(app, "runtime", "electron.exe");
                    if (!File.Exists(Path.Combine(app, ".ready")))
                    {
                        string staging = app + "." + Guid.NewGuid().ToString("N") + ".staging";
                        Directory.CreateDirectory(staging);
                        using (var payload = assembly.GetManifestResourceStream("Payload.zip"))
                        using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                            archive.ExtractToDirectory(staging);
                        if (!File.Exists(Path.Combine(staging, "runtime", "electron.exe")))
                            throw new InvalidDataException("Embedded Electron is missing.");
                        File.WriteAllText(Path.Combine(staging, ".ready"), id);
                        Directory.Move(staging, app);
                    }
                    if (Array.IndexOf(args, "--verify-extract") >= 0)
                        return File.Exists(electron) ? 0 : 2;
                    if (!String.Equals(assembly.Location, stable, StringComparison.OrdinalIgnoreCase))
                    {
                        string temp = stable + ".new";
                        File.Copy(assembly.Location, temp, true);
                        if (File.Exists(stable)) File.Replace(temp, stable, null);
                        else File.Move(temp, stable);
                    }
                    var launch = new ProcessStartInfo(electron, "\"" + app + "\" --suite");
                    launch.WorkingDirectory = app;
                    launch.UseShellExecute = false;
                    launch.EnvironmentVariables["GROK_SUITE_LAUNCHER"] = stable;
                    Process.Start(launch);
                    // Retain the current payload and one rollback. Never touch a running payload.
                    try {
                        var old = new DirectoryInfo(root).GetDirectories();
                        Array.Sort(old, (a,b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
                        int retained = 0;
                        foreach (var dir in old) {
                            if (dir.FullName.Equals(app, StringComparison.OrdinalIgnoreCase) ||
                                dir.Name.Length != 20 || !System.Text.RegularExpressions.Regex.IsMatch(dir.Name, "^[A-F0-9]{20}$") ||
                                !File.Exists(Path.Combine(dir.FullName, ".ready"))) continue;
                            if (retained++ == 0) continue;
                            bool busy = false;
                            foreach (var proc in Process.GetProcessesByName("electron")) {
                                try { if (proc.MainModule.FileName.StartsWith(dir.FullName + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) busy = true; }
                                catch { busy = true; }
                                finally { proc.Dispose(); }
                            }
                            if (!busy) Directory.Delete(dir.FullName, true);
                        }
                    } catch { /* Cleanup cannot prevent launch. */ }
                }
                finally { gate.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (Array.IndexOf(args, "--verify-extract") < 0)
                MessageBox.Show(error.Message, "Grok Desktop Suite", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
