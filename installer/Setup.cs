// AtetStudio-Setup.exe - installs Atet Studio for the current Windows user (no admin rights).
// The whole app (payload.zip: engine, UI, connector, SketchUp plugin, Python and Node runtimes) is embedded.
//   AtetStudio-Setup.exe               window
//   AtetStudio-Setup.exe /silent       no window (log in %TEMP%\AtetStudio-setup.log)
//   AtetStudio-Setup.exe /uninstall    remove (add /silent for no window). Projects and settings are kept.
//   AtetStudio-Setup.exe /update       started by the app after it downloaded this installer: waits for Atet Studio
//                                      to close, installs over it without a window, then reopens it.
// The version comes from the VERSION file, through the BuildInfo.cs that build.ps1 generates.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Atet Studio - Installation")]
[assembly: AssemblyProduct("Atet Studio")]
[assembly: AssemblyCompany("Rayan AI Solutions")]

namespace AtetStudioSetup
{
    static class Core
    {
        public const string Version = AtetBuild.BuildInfo.Version;
        public const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AtetStudio";
        static readonly string[] AppParts = { "engine", "ui", "connector", "runtime", "sketchup-plugin" };

        public static string AppDir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\AtetStudio"); } }
        static string Roaming { get { return Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData); } }
        static string StartMenuLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Atet Studio.lnk"); } }
        static string DesktopLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Atet Studio.lnk"); } }
        public static string Exe { get { return Path.Combine(AppDir, "AtetStudio.exe"); } }

        public const string UpdatingMutex = @"Local\AtetStudio.Updating";

        public static bool AppRunning()
        {
            bool created;
            using (Mutex m = new Mutex(false, @"Local\AtetStudio.SingleInstance"))
            {
                try { created = m.WaitOne(0); } catch (AbandonedMutexException) { created = true; }
                if (created) m.ReleaseMutex();
            }
            return !created;
        }

        public static bool IsInstalled()
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(UninstallKey)) { return k != null; }
        }

        public static List<string> SketchUpPluginDirs()
        {
            // versions already opened (%APPDATA%\SketchUp\SketchUp 20xx) and versions installed but never opened
            // (Program Files): SketchUp reads %APPDATA%\SketchUp\SketchUp 20xx\SketchUp\Plugins on its first start
            string root = Path.Combine(Roaming, "SketchUp");
            SortedSet<string> names = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string pf in new[] { root,
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "SketchUp"),
                Path.Combine(Environment.GetEnvironmentVariable("ProgramW6432") ?? "", "SketchUp") })
            {
                if (pf.Length == 0 || !Directory.Exists(pf)) continue;
                foreach (string d in Directory.GetDirectories(pf))
                    if (Regex.IsMatch(Path.GetFileName(d), @"^SketchUp 20\d\d$")) names.Add(Path.GetFileName(d));
            }
            List<string> dirs = new List<string>();
            foreach (string n in names) dirs.Add(Path.Combine(root, n, @"SketchUp\Plugins"));
            return dirs;
        }

        public static void Install(bool desktop, Action<string> log)
        {
            if (AppRunning()) throw new Exception("Fermez Atet Studio avant de l'installer ou de le mettre à jour.");
            log("Dossier : " + AppDir);
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            {
                if (s == null) throw new Exception("Installateur incomplet (payload manquant).");
                using (ZipArchive zip = new ZipArchive(s, ZipArchiveMode.Read))
                {
                    // check the payload before touching the installed version: a bad installer must not wipe a good one
                    HashSet<string> names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (ZipArchiveEntry e in zip.Entries) names.Add(e.FullName);
                    foreach (string need in new[] { "AtetStudio.exe", "engine/run.py", "ui/index.html", "sketchup-plugin/atet_connect.rb", "runtime/python/python.exe" })
                        if (!names.Contains(need)) throw new Exception("Installateur endommagé (" + need + " manquant) : rien n'a été modifié.");

                    Directory.CreateDirectory(AppDir);
                    foreach (string p in AppParts)
                    {
                        string d = Path.Combine(AppDir, p);
                        if (Directory.Exists(d)) Directory.Delete(d, true);       // no stale files from an older version
                    }
                    int n = 0, total = zip.Entries.Count;
                    string root = Path.GetFullPath(AppDir) + Path.DirectorySeparatorChar;
                    foreach (ZipArchiveEntry e in zip.Entries)
                    {
                        string target = Path.GetFullPath(Path.Combine(AppDir, e.FullName));
                        if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new Exception("Chemin invalide dans l'installateur : " + e.FullName);
                        if (e.FullName.EndsWith("/")) { Directory.CreateDirectory(target); continue; }
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        e.ExtractToFile(target, true);
                        if (++n % 400 == 0) log("Copie des fichiers… " + (100 * n / total) + " %");
                    }
                }
            }
            log("Fichiers copiés.");

            List<string> dirs = SketchUpPluginDirs();
            if (dirs.Count == 0) log("SketchUp non trouvé : le plugin s'installera depuis Atet Studio (Réglages) une fois SketchUp ouvert une fois.");
            foreach (string plugins in dirs)
            {
                Directory.CreateDirectory(Path.Combine(plugins, "atet_connect"));
                File.Copy(Path.Combine(AppDir, @"sketchup-plugin\atet_connect.rb"), Path.Combine(plugins, "atet_connect.rb"), true);
                File.Copy(Path.Combine(AppDir, @"sketchup-plugin\atet_connect\main.rb"), Path.Combine(plugins, @"atet_connect\main.rb"), true);
                log("Plugin SketchUp installé : " + Path.GetFileName(Path.GetDirectoryName(Path.GetDirectoryName(plugins))));
            }

            string cfg = Path.Combine(Roaming, @"AtetConnect\config.json");
            if (!File.Exists(cfg))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(cfg));
                File.Copy(Path.Combine(AppDir, @"connector\config.default.json"), cfg);
                log("Calques par défaut créés.");
            }

            Shortcut(StartMenuLink);
            if (desktop) Shortcut(DesktopLink);
            log("Raccourcis créés.");

            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(UninstallKey))
            {
                // the uninstaller is this program built without the payload (build.ps1), shipped inside it
                string setupCopy = Path.Combine(AppDir, "AtetStudio-Uninstall.exe");
                k.SetValue("DisplayName", "Atet Studio");
                k.SetValue("DisplayVersion", Version);
                k.SetValue("Publisher", "Rayan AI Solutions");
                k.SetValue("InstallLocation", AppDir);
                k.SetValue("DisplayIcon", Exe);
                k.SetValue("UninstallString", "\"" + setupCopy + "\" /uninstall");
                k.SetValue("QuietUninstallString", "\"" + setupCopy + "\" /uninstall /silent");
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
            log("Ajouté à Paramètres › Applications.");
        }

        /// <summary>/update: wait (up to 12 h) for the user to close Atet Studio, install, reopen it.</summary>
        public static int Update()
        {
            StringBuilder sb = new StringBuilder();
            Action<string> log = delegate (string l) { sb.AppendLine(DateTime.Now.ToString("HH:mm:ss ") + l); };
            string logFile = Path.Combine(Path.GetTempPath(), "AtetStudio-update.log");
            int code = 0;
            // held while installing: the launcher (0.1.4+) sees it and does not start, since the update reopens the app
            Mutex updating = new Mutex(false, UpdatingMutex);
            bool held = false;
            try
            {
                log("Mise à jour vers " + Version + " : attente de la fermeture d'Atet Studio.");
                DateTime limit = DateTime.Now.AddHours(12);
                while (true)
                {
                    while (AppRunning())
                    {
                        if (DateTime.Now > limit) throw new Exception("Atet Studio n'a pas été fermé : la mise à jour " + Version + " n'est pas installée. Elle vous sera reproposée.");
                        Thread.Sleep(1000);
                    }
                    try { held = updating.WaitOne(0); } catch (AbandonedMutexException) { held = true; }
                    Thread.Sleep(1500);                               // let the engine and the window release their files
                    if (!AppRunning()) break;
                    // reopened just as it was closed (an older launcher does not know about the update): wait again
                    if (held) { updating.ReleaseMutex(); held = false; }
                    log("Atet Studio a été rouvert : attente de sa fermeture.");
                }
                Exception last = null;
                for (int attempt = 0; attempt < 5; attempt++)
                {
                    try { Install(File.Exists(DesktopLink), log); last = null; break; }
                    catch (IOException e) { last = e; log("Fichiers encore utilisés, nouvel essai… (" + e.Message + ")"); Thread.Sleep(3000); }
                    catch (UnauthorizedAccessException e) { last = e; log("Accès refusé, nouvel essai… (" + e.Message + ")"); Thread.Sleep(3000); }
                }
                if (last != null) throw last;
                log("OK");
                if (held) { updating.ReleaseMutex(); held = false; }
                Process.Start(new ProcessStartInfo(Exe) { UseShellExecute = true });
            }
            catch (Exception e)
            {
                log("ERREUR : " + e);
                code = 1;
                if (held) { updating.ReleaseMutex(); held = false; }   // let the app start while the message is shown
                MessageBox.Show("La mise à jour d'Atet Studio a échoué :\n" + e.Message + "\n\nDétails : " + logFile, "Atet Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally { if (held) updating.ReleaseMutex(); updating.Dispose(); }
            try { File.WriteAllText(logFile, sb.ToString(), Encoding.UTF8); } catch { }
            return code;
        }

        static void Shortcut(string path)
        {
            Type t = Type.GetTypeFromProgID("WScript.Shell");
            dynamic shell = Activator.CreateInstance(t);
            dynamic lnk = shell.CreateShortcut(path);
            lnk.TargetPath = Exe;
            lnk.WorkingDirectory = AppDir;
            lnk.IconLocation = Exe + ",0";
            lnk.Description = "Atet Studio";
            lnk.Save();
        }

        public static void Uninstall(Action<string> log)
        {
            if (AppRunning()) throw new Exception("Fermez Atet Studio avant de le désinstaller.");
            foreach (string plugins in SketchUpPluginDirs())
            {
                string rb = Path.Combine(plugins, "atet_connect.rb");
                string dir = Path.Combine(plugins, "atet_connect");
                if (File.Exists(rb)) File.Delete(rb);
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
            log("Plugin SketchUp retiré.");
            foreach (string l in new[] { StartMenuLink, DesktopLink }) if (File.Exists(l)) File.Delete(l);
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
            if (Directory.Exists(AppDir))
            {
                string self = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                if (self.StartsWith(Path.GetFullPath(AppDir), StringComparison.OrdinalIgnoreCase))
                {
                    ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 4 >nul & rmdir /s /q \"" + AppDir + "\"");
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                }
                else Directory.Delete(AppDir, true);
            }
            log("Atet Studio désinstallé. Vos projets (Documents\\Atet Studio) et réglages sont conservés.");
        }
    }

    class SetupForm : Form
    {
        readonly bool uninstall;
        readonly CheckBox chkDesktop = new CheckBox();
        readonly CheckBox chkLaunch = new CheckBox();
        readonly TextBox logBox = new TextBox();
        readonly Button btnGo = new Button();
        readonly Button btnClose = new Button();

        public SetupForm(bool uninstall)
        {
            this.uninstall = uninstall;
            Text = uninstall ? "Désinstaller Atet Studio" : "Installation d'Atet Studio " + Core.Version;
            Font = new Font("Segoe UI", 9.5f);
            ClientSize = new Size(560, 420);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

            Label title = new Label();
            title.Text = "Atet Studio";
            title.Font = new Font("Segoe UI Semibold", 16f);
            title.SetBounds(20, 16, 520, 34);
            Label desc = new Label();
            desc.Text = uninstall
                ? "Retire l'application et le plugin SketchUp. Vos projets et réglages sont conservés."
                : "Concevez les meubles avec Claude, dessinez-les dans SketchUp, préparez les DXF pour 2020 et envoyez les programmes vérifiés à la machine.";
            desc.SetBounds(20, 54, 520, 44);

            chkDesktop.Text = "Créer un raccourci sur le Bureau";
            chkDesktop.Checked = true;
            chkDesktop.SetBounds(20, 104, 520, 24);
            chkLaunch.Text = "Lancer Atet Studio à la fin";
            chkLaunch.Checked = true;
            chkLaunch.SetBounds(20, 130, 520, 24);
            chkDesktop.Visible = chkLaunch.Visible = !uninstall;

            logBox.Multiline = true;
            logBox.ReadOnly = true;
            logBox.ScrollBars = ScrollBars.Vertical;
            logBox.BackColor = Color.White;
            logBox.SetBounds(20, uninstall ? 106 : 164, 520, uninstall ? 252 : 194);

            btnGo.Text = uninstall ? "Désinstaller" : (Core.IsInstalled() ? "Mettre à jour" : "Installer");
            btnGo.SetBounds(330, 372, 100, 32);
            btnGo.Click += delegate { Run(); };
            btnClose.Text = "Fermer";
            btnClose.SetBounds(440, 372, 100, 32);
            btnClose.Click += delegate { Close(); };
            AcceptButton = btnGo;
            Controls.AddRange(new Control[] { title, desc, chkDesktop, chkLaunch, logBox, btnGo, btnClose });
        }

        void Log(string line)
        {
            if (InvokeRequired) { BeginInvoke(new Action<string>(Log), line); return; }
            logBox.AppendText(line + Environment.NewLine);
        }

        void Run()
        {
            btnGo.Enabled = btnClose.Enabled = false;
            UseWaitCursor = true;
            bool desktop = chkDesktop.Checked, launch = chkLaunch.Checked;
            Thread t = new Thread(delegate ()
            {
                string err = null;
                try
                {
                    if (uninstall) Core.Uninstall(Log);
                    else Core.Install(desktop, Log);
                }
                catch (Exception e) { err = e.Message; }
                BeginInvoke(new Action(delegate
                {
                    UseWaitCursor = false;
                    btnClose.Enabled = true;
                    if (err != null) { Log("ERREUR : " + err); btnGo.Enabled = true; return; }
                    Log("Terminé.");
                    btnGo.Visible = false;
                    btnClose.Text = "Terminer";
                    if (!uninstall && launch) { Process.Start(new ProcessStartInfo(Core.Exe) { UseShellExecute = true }); Close(); }
                }));
            });
            t.IsBackground = true;
            t.Start();
        }
    }

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            bool silent = false, update = false;
            // AtetStudio-Uninstall.exe (this program built without the payload) always uninstalls
            bool uninstall = Path.GetFileName(Assembly.GetExecutingAssembly().Location).IndexOf("Uninstall", StringComparison.OrdinalIgnoreCase) >= 0;
            foreach (string a in args)
            {
                string x = a.ToLowerInvariant().TrimStart('/', '-');
                if (x == "silent" || x == "s") silent = true;
                else if (x == "uninstall" || x == "u") uninstall = true;
                else if (x == "update") update = true;
            }
            if (update && !uninstall) return Core.Update();
            if (silent)
            {
                StringBuilder sb = new StringBuilder();
                Action<string> log = delegate (string l) { sb.AppendLine(l); };
                int code = 0;
                try
                {
                    if (uninstall) Core.Uninstall(log); else Core.Install(true, log);
                    log("OK");
                }
                catch (Exception e) { log("ERREUR : " + e); code = 1; }
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "AtetStudio-setup.log"), sb.ToString(), Encoding.UTF8);
                return code;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (uninstall && MessageBox.Show("Désinstaller Atet Studio de ce poste ?\n(Vos projets sont conservés.)", "Atet Studio", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
                return 0;
            Application.Run(new SetupForm(uninstall));
            return 0;
        }
    }
}
