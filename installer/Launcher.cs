// AtetStudio.exe - starts the local engine and opens the app in its own Microsoft Edge app window.
// Replaces the Tauri shell of CreativeStudio. Built by build.ps1 with the C# compiler included in Windows.
//
//   <install dir>\AtetStudio.exe
//   <install dir>\engine\run.py              the engine (Python)
//   <install dir>\runtime\python\python.exe  Python 3.12, with the engine's packages in its Lib\site-packages
//                                            (fastapi, uvicorn, claude-agent-sdk)
//   <install dir>\runtime\node\node.exe      Node.js for the Atet connector
//   <install dir>\ui, connector, sketchup-plugin
//
// The engine prints "ATET_READY {json}" on its first line (port + one-time token); the window opens on
// http://127.0.0.1:<port>/boot/<token>. Closing the window stops the engine (it also watches this process).
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Atet Studio")]
[assembly: AssemblyProduct("Atet Studio")]
[assembly: AssemblyCompany("Rayan AI Solutions")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace AtetStudio
{
    static class Launcher
    {
        static string Dir { get { return Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location); } }
        static string DataDir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Atet Studio"); } }
        static readonly StringBuilder EngineLog = new StringBuilder();

        static void Fail(string msg)
        {
            try
            {
                Directory.CreateDirectory(DataDir);
                File.WriteAllText(Path.Combine(DataDir, "launcher.log"), DateTime.Now + "\r\n" + msg + "\r\n\r\n" + EngineLog, Encoding.UTF8);
            }
            catch { }
            MessageBox.Show(msg + "\n\nDétails : " + Path.Combine(DataDir, "launcher.log"), "Atet Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        static string FindEdge()
        {
            foreach (RegistryKey hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
            {
                using (RegistryKey k = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe"))
                {
                    string p = k == null ? null : k.GetValue("") as string;
                    if (!string.IsNullOrEmpty(p) && File.Exists(p)) return p;
                }
            }
            foreach (Environment.SpecialFolder f in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles })
            {
                string p = Path.Combine(Environment.GetFolderPath(f), @"Microsoft\Edge\Application\msedge.exe");
                if (File.Exists(p)) return p;
            }
            return null;
        }

        [STAThread]
        static int Main(string[] args)
        {
            bool created;
            using (Mutex one = new Mutex(true, @"Local\AtetStudio.SingleInstance", out created))
            {
                if (!created)
                {
                    MessageBox.Show("Atet Studio est déjà ouvert.", "Atet Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                return Run();
            }
        }

        static int Run()
        {
            string python = Path.Combine(Dir, @"runtime\python\python.exe");
            string runPy = Path.Combine(Dir, @"engine\run.py");
            if (!File.Exists(python) || !File.Exists(runPy))
            {
                Fail("Des fichiers d'Atet Studio sont manquants. Réinstallez l'application.");
                return 1;
            }

            ProcessStartInfo psi = new ProcessStartInfo(python, "-X utf8 \"" + runPy + "\" --resources \"" + Dir + "\" --port 0");
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.WorkingDirectory = Dir;
            psi.EnvironmentVariables.Remove("PYTHONPATH");                   // only the bundled runtime's packages
            psi.EnvironmentVariables.Remove("PYTHONHOME");
            psi.EnvironmentVariables["PYTHONNOUSERSITE"] = "1";
            psi.EnvironmentVariables["PYTHONUTF8"] = "1";
            psi.EnvironmentVariables["ATET_PARENT_PID"] = Process.GetCurrentProcess().Id.ToString();

            Process engine;
            try { engine = Process.Start(psi); }
            catch (Exception e) { Fail("Le moteur n'a pas pu démarrer : " + e.Message); return 1; }

            string ready = null;
            ManualResetEvent got = new ManualResetEvent(false);
            engine.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (e.Data == null) { got.Set(); return; }
                lock (EngineLog) EngineLog.AppendLine(e.Data);
                if (ready == null && e.Data.StartsWith("ATET_READY ")) { ready = e.Data.Substring(11); got.Set(); }
            };
            engine.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (e.Data != null) lock (EngineLog) EngineLog.AppendLine(e.Data);
            };
            engine.BeginOutputReadLine();
            engine.BeginErrorReadLine();

            if (!got.WaitOne(90000) || ready == null)
            {
                try { if (!engine.HasExited) engine.Kill(); } catch { }
                Fail("Le moteur d'Atet Studio ne démarre pas.");
                return 1;
            }
            Match port = Regex.Match(ready, "\"port\":\\s*(\\d+)");
            Match token = Regex.Match(ready, "\"token\":\\s*\"([^\"]+)\"");
            if (!port.Success || !token.Success) { Fail("Réponse du moteur illisible : " + ready); return 1; }
            string url = "http://127.0.0.1:" + port.Groups[1].Value + "/boot/" + token.Groups[1].Value;

            string edge = FindEdge();
            if (edge != null)
            {
                string profile = Path.Combine(DataDir, "window");
                ProcessStartInfo w = new ProcessStartInfo(edge,
                    "--app=" + url + " --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check " +
                    "--disable-features=Translate --window-size=1440,920");
                w.UseShellExecute = false;
                Process win = Process.Start(w);
                win.WaitForExit();
                // Edge may hand the window to a child of the same profile: wait for every process using it
                WaitForProfile(profile);
            }
            else
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                MessageBox.Show("Atet Studio est ouvert dans votre navigateur.\nCliquez OK pour fermer l'application.", "Atet Studio");
            }

            try { if (!engine.HasExited) engine.Kill(); } catch { }
            return 0;
        }

        static void WaitForProfile(string profile)
        {
            // The browser keeps "lockfile" open in its profile while any of its windows is open.
            string lockFile = Path.Combine(profile, "lockfile");
            for (int i = 0; i < 60 * 60 * 24; i++)
            {
                if (!File.Exists(lockFile)) return;
                try
                {
                    using (File.Open(lockFile, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
                    return;                                       // not held: the window is closed
                }
                catch (IOException) { Thread.Sleep(1000); }
                catch (UnauthorizedAccessException) { Thread.Sleep(1000); }
            }
        }
    }
}
