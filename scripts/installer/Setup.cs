// Neuron Writer Setup and Uninstaller.
// Built by scripts/package-exe.mjs with the C# compiler that ships with Windows
// (csc.exe, .NET Framework 4.x, C# 5). The same source builds two programs:
//   - unins000.exe, compiled with /define:UNINSTALLER
//   - Neuron-Writer-Setup-<version>-windows-x64.exe, with payload.zip, unins000.exe,
//     LICENSE.txt and logo.png embedded as resources.
// Both run without administrator rights and only touch the install folder, their own
// shortcuts and their own HKCU uninstall entry. Notes folders are never removed. App
// settings (%APPDATA%\Neuron Writer) are kept unless the user ticks the box in the
// uninstaller (or runs it with --remove-data).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace NeuronWriterSetup
{
    static class Product
    {
        public const string Name = "Neuron Writer";
        public const string ExeName = "Neuron Writer.exe";
        public const string ProcessName = "Neuron Writer";
        public const string Publisher = "uynNee";
        public const string AppUserModelId = "NeuronWriter.App";
        public const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NeuronWriter";
        public const string UninstallerName = "unins000.exe";
        public const string ManifestName = "unins000.dat";
        public const string ReleasesUrl = "https://github.com/uynNee/neuron-writer/releases";

        public static string DefaultDir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Programs", Name);
            }
        }

        public static string StartMenuShortcut
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk"); }
        }

        public static string DesktopShortcut
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk"); }
        }
    }

    // ---- Command line ---------------------------------------------------------------------
    // --dir="D:\Apps\Neuron Writer"  install folder (Setup prefills it; the uninstaller uses it)
    // --update                       started by the app's "Update now": skip to installing
    // --wait-pid=1234                wait for that process (the running app) to exit first
    // --silent                       no windows; Setup uses --dir or the previous/default folder
    // --desktop / --no-start-menu    shortcut choices for --silent
    // --launch                       open Neuron Writer after a silent install
    // --app-user-data-dir="..."      reopen the app with this profile folder (set by "Update now")
    // --lang=vi|en                   window language (set by "Update now" to match the app)
    class Options
    {
        public string Dir;
        public bool Update;
        public bool Silent;
        public bool Desktop;
        public bool NoStartMenu;
        public bool Launch;
        public int WaitPid;
        public bool FromTemp;
        public bool RemoveData;
        public string AppUserDataDir;
        public string Lang;

        public static Options Parse(string[] args)
        {
            var o = new Options();
            foreach (var raw in args)
            {
                var arg = raw.Trim();
                var eq = arg.IndexOf('=');
                var name = (eq > 0 ? arg.Substring(0, eq) : arg).ToLowerInvariant();
                var value = eq > 0 ? arg.Substring(eq + 1).Trim().Trim('"') : "";
                switch (name)
                {
                    case "--dir": o.Dir = value; break;
                    case "--update": o.Update = true; break;
                    case "--silent": o.Silent = true; break;
                    case "--desktop": o.Desktop = true; break;
                    case "--no-start-menu": o.NoStartMenu = true; break;
                    case "--launch": o.Launch = true; break;
                    case "--from-temp": o.FromTemp = true; break;
                    case "--remove-data": o.RemoveData = true; break;
                    case "--app-user-data-dir": o.AppUserDataDir = value; break;
                    case "--lang": o.Lang = value.ToLowerInvariant(); break;
                    case "--wait-pid":
                        int pid;
                        if (int.TryParse(value, out pid)) o.WaitPid = pid;
                        break;
                }
            }
            return o;
        }
    }

    // ---- Copy (Vietnamese when Windows is in Vietnamese, English otherwise) ---------------
    static class T
    {
        // Windows display language by default; "Update now" passes the app's own language (--lang).
        public static bool Vi = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "vi";

        static string P(string vi, string en) { return Vi ? vi : en; }

        public static string SetupTitle { get { return P("Cài đặt Neuron Writer", "Neuron Writer Setup"); } }
        public static string Version { get { return P("Phiên bản {0}", "Version {0}"); } }
        public static string LicenseHeading { get { return P("Giấy phép sử dụng", "License agreement"); } }
        public static string LicenseIntro { get { return P("Vui lòng đọc giấy phép trước khi cài đặt.", "Read the license before installing."); } }
        public static string Accept { get { return P("Tôi đồng ý với các điều khoản của giấy phép", "I accept the terms of the license"); } }
        public static string Next { get { return P("Tiếp tục", "Next"); } }
        public static string Back { get { return P("Quay lại", "Back"); } }
        public static string Cancel { get { return P("Hủy", "Cancel"); } }
        public static string Install { get { return P("Cài đặt", "Install"); } }
        public static string UpdateButton { get { return P("Cập nhật", "Update"); } }
        public static string FolderHeading { get { return P("Chọn nơi cài đặt", "Choose where to install"); } }
        public static string FolderLabel { get { return P("Thư mục cài đặt", "Install folder"); } }
        public static string Browse { get { return P("Chọn thư mục…", "Browse…"); } }
        public static string BrowseTitle { get { return P("Chọn thư mục cài đặt Neuron Writer", "Choose a folder for Neuron Writer"); } }
        public static string FolderHelp { get { return P("Gõ hoặc dán bất kỳ đường dẫn nào, hoặc chọn bằng nút bên cạnh. Cần khoảng {0} MB.", "Type or paste any path, or use the button beside it. Needs about {0} MB."); } }
        public static string Existing { get { return P("Thư mục này đã có Neuron Writer {0}. Bộ cài sẽ cập nhật và giữ nguyên ghi chú, cài đặt của bạn.", "Neuron Writer {0} is already in this folder. Setup will update it and keep your notes and settings."); } }
        public static string ShortcutsLabel { get { return P("Lối tắt", "Shortcuts"); } }
        public static string StartMenu { get { return P("Tạo lối tắt trong Start Menu", "Add to the Start menu"); } }
        public static string Desktop { get { return P("Tạo lối tắt trên Desktop", "Add a desktop shortcut"); } }
        public static string ErrEmpty { get { return P("Vui lòng nhập đường dẫn hoặc chọn thư mục cài đặt.", "Enter a path or choose an install folder."); } }
        public static string ErrNotAbsolute { get { return P("Hãy nhập đường dẫn đầy đủ, ví dụ D:\\Apps\\Neuron Writer.", "Enter a full path, such as D:\\Apps\\Neuron Writer."); } }
        public static string ErrInvalid { get { return P("Đường dẫn có ký tự Windows không cho phép. Hãy bỏ các ký tự < > \" | ? *.", "The path has characters Windows doesn't allow. Remove < > \" | ? *."); } }
        public static string ErrRoot { get { return P("Hãy chọn một thư mục, đừng cài thẳng vào gốc ổ đĩa.", "Choose a folder rather than the root of a drive."); } }
        public static string ErrSystem { get { return P("Không thể cài vào thư mục hệ thống của Windows. Hãy chọn thư mục khác.", "Setup can't install into a Windows system folder. Choose another folder."); } }
        public static string ErrNoDrive { get { return P("Không tìm thấy ổ đĩa {0}. Hãy kiểm tra đường dẫn.", "Drive {0} wasn't found. Check the path."); } }
        public static string ErrNoAccess { get { return P("Không ghi được vào thư mục này. Hãy chọn thư mục khác, ví dụ trong ổ D:.", "Setup can't write to this folder. Choose another folder, such as one on drive D:."); } }
        public static string ErrNoSpace { get { return P("Ổ đĩa không đủ chỗ trống. Cần khoảng {0} MB.", "There isn't enough free space. Setup needs about {0} MB."); } }
        public static string ConfirmNonEmpty { get { return P("Thư mục “{0}” đã có tệp khác. Cài vào đây có thể ghi đè các tệp trùng tên.\n\nBạn vẫn muốn cài vào thư mục này?", "“{0}” already has other files. Installing here may replace files with the same names.\n\nInstall into this folder anyway?"); } }
        public static string ConfirmExit { get { return P("Thoát bộ cài? Neuron Writer chưa được cài đặt.", "Exit Setup? Neuron Writer isn't installed yet."); } }
        public static string Installing { get { return P("Đang cài đặt Neuron Writer…", "Installing Neuron Writer…"); } }
        public static string Updating { get { return P("Đang cập nhật Neuron Writer…", "Updating Neuron Writer…"); } }
        public static string WaitingForApp { get { return P("Đang chờ Neuron Writer đóng…", "Waiting for Neuron Writer to close…"); } }
        public static string Copying { get { return P("Đang chép tệp chương trình… {0}%", "Copying program files… {0}%"); } }
        public static string Finishing { get { return P("Đang tạo lối tắt…", "Creating shortcuts…"); } }
        public static string AppRunning { get { return P("Neuron Writer đang mở. Hãy đóng ứng dụng rồi bấm Thử lại.", "Neuron Writer is open. Close it, then select Retry."); } }
        public static string DoneHeading { get { return P("Đã cài đặt Neuron Writer", "Neuron Writer is installed"); } }
        public static string UpdatedHeading { get { return P("Đã cập nhật Neuron Writer lên {0}", "Neuron Writer is updated to {0}"); } }
        public static string DoneBody { get { return P("Bạn có thể gỡ cài đặt bất cứ lúc nào trong Cài đặt Windows → Ứng dụng. Ghi chú của bạn luôn được giữ nguyên.", "You can uninstall it anytime from Windows Settings → Apps. Your notes are always kept."); } }
        public static string Open { get { return P("Mở Neuron Writer", "Open Neuron Writer"); } }
        public static string Close { get { return P("Đóng", "Close"); } }
        public static string FailedHeading { get { return P("Chưa cài đặt xong", "Setup couldn't finish"); } }
        public static string FailedBody { get { return P("Không cài được Neuron Writer: {0}\n\nHãy đóng các chương trình đang dùng thư mục này rồi chạy lại bộ cài. Ghi chú của bạn không bị ảnh hưởng.", "Neuron Writer couldn't be installed: {0}\n\nClose any program using this folder, then run Setup again. Your notes aren't affected."); } }

        public static string UninstallTitle { get { return P("Gỡ cài đặt Neuron Writer", "Uninstall Neuron Writer"); } }
        public static string UninstallHeading { get { return P("Gỡ Neuron Writer khỏi máy?", "Uninstall Neuron Writer?"); } }
        public static string UninstallBody { get { return P("Chương trình và lối tắt sẽ bị xóa. Ghi chú của bạn được giữ nguyên.", "The program and its shortcuts will be removed. Your notes are kept."); } }
        public static string UninstallNotesAt { get { return P("Thư mục ghi chú: {0}", "Notes folder: {0}"); } }
        public static string UninstallData { get { return P("Xóa cả cài đặt của ứng dụng", "Also delete app settings"); } }
        public static string UninstallDataHelp { get { return P("Gồm giao diện, phông chữ, kiểu liên kết và các tab đang mở. Không thể hoàn tác.", "Includes appearance, fonts, link styles and open tabs. This can't be undone."); } }
        public static string UninstallButton { get { return P("Gỡ cài đặt", "Uninstall"); } }
        public static string UninstallDone { get { return P("Đã gỡ Neuron Writer. Ghi chú và cài đặt của bạn vẫn còn nguyên.", "Neuron Writer was uninstalled. Your notes and settings are still there."); } }
        public static string UninstallDoneData { get { return P("Đã gỡ Neuron Writer và xóa cài đặt của ứng dụng. Ghi chú của bạn vẫn còn nguyên.", "Neuron Writer and its settings were removed. Your notes are still there."); } }
        public static string DataHasNotes { get { return P("Chưa xóa cài đặt vì có ghi chú nằm trong “{0}”. Hãy chuyển ghi chú đi trước khi tự xóa thư mục này.", "Settings were kept because there are notes in “{0}”. Move them before deleting this folder yourself."); } }
        public static string DataFailed { get { return P("Chưa xóa được hết cài đặt trong “{0}”. Hãy đóng mọi cửa sổ Neuron Writer rồi tự xóa thư mục này.", "Some settings in “{0}” couldn't be deleted. Close every Neuron Writer window, then delete the folder yourself."); } }
        public static string UninstallPartial { get { return P("Đã gỡ Neuron Writer, nhưng vài tệp đang được dùng nên chưa xóa được trong “{0}”. Bạn có thể xóa chúng sau.", "Neuron Writer was uninstalled, but some files in use couldn't be removed from “{0}”. You can delete them later."); } }
        public static string UninstallMissing { get { return P("Không tìm thấy danh sách tệp đã cài trong “{0}”, nên bộ gỡ chỉ xóa lối tắt và mục trong Ứng dụng. Bạn có thể tự xóa thư mục này nếu không còn cần.", "The list of installed files wasn't found in “{0}”, so only the shortcuts and the Apps entry were removed. You can delete this folder yourself if you no longer need it."); } }
    }

    // ---- Install and uninstall logic (no UI) ------------------------------------------------
    static class Engine
    {
        static readonly StringComparer PathComparer = StringComparer.OrdinalIgnoreCase;

        /// <summary>Full path without a trailing backslash, except for a drive root ("D:\").</summary>
        public static string NormalizeDir(string dir)
        {
            var full = Path.GetFullPath(dir);
            var root = Path.GetPathRoot(full) ?? "";
            return full.Length > root.Length ? full.TrimEnd('\\') : root;
        }

        public static string ExistingInstallDir()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(Product.UninstallKey))
                {
                    var dir = key == null ? null : key.GetValue("InstallLocation") as string;
                    if (!string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, Product.ExeName))) return dir;
                }
            }
            catch { }
            return null;
        }

        /// <summary>Version of Neuron Writer already in this folder, or null.</summary>
        public static string InstalledVersionAt(string dir)
        {
            try
            {
                var exe = Path.Combine(dir, Product.ExeName);
                if (!File.Exists(exe)) return null;
                var v = FileVersionInfo.GetVersionInfo(exe).ProductVersion;
                return string.IsNullOrEmpty(v) ? "" : v;
            }
            catch { return null; }
        }

        public static void WaitForProcess(int pid, int timeoutMs)
        {
            if (pid <= 0) return;
            try
            {
                using (var p = Process.GetProcessById(pid)) p.WaitForExit(timeoutMs);
            }
            catch { }
        }

        /// <summary>True when a Neuron Writer started from this folder is still running.</summary>
        public static bool AppRunningIn(string dir)
        {
            var full = NormalizeDir(dir) + "\\";
            foreach (var p in Process.GetProcessesByName(Product.ProcessName))
            {
                try
                {
                    if (p.MainModule.FileName.StartsWith(full, StringComparison.OrdinalIgnoreCase)) return true;
                }
                catch { return true; }
                finally { p.Dispose(); }
            }
            return false;
        }

        public static bool WaitUntilClosed(string dir, int timeoutMs)
        {
            var until = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (AppRunningIn(dir))
            {
                if (DateTime.UtcNow > until) return false;
                Thread.Sleep(300);
            }
            return true;
        }

        public static Stream Resource(string name)
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        }

        public static long PayloadSize()
        {
            using (var s = Resource("payload.zip"))
            using (var zip = new ZipArchive(s, ZipArchiveMode.Read))
            {
                return zip.Entries.Sum(e => e.Length);
            }
        }

        public static HashSet<string> ReadManifest(string dir)
        {
            var set = new HashSet<string>(PathComparer);
            var file = Path.Combine(dir, Product.ManifestName);
            if (!File.Exists(file)) return set;
            foreach (var line in File.ReadAllLines(file, Encoding.UTF8))
            {
                var rel = line.Trim();
                if (rel.Length > 0 && SafeRelative(rel)) set.Add(rel);
            }
            return set;
        }

        static bool SafeRelative(string rel)
        {
            if (Path.IsPathRooted(rel)) return false;
            foreach (var part in rel.Split('\\', '/'))
            {
                if (part == ".." || part == ".") return false;
            }
            return true;
        }

        static string Inside(string root, string rel)
        {
            var full = Path.GetFullPath(Path.Combine(root, rel));
            if (!full.StartsWith(NormalizeDir(root) + "\\", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("Unsafe path: " + rel);
            }
            return full;
        }

        static void WithRetry(Action action)
        {
            for (int attempt = 0; ; attempt++)
            {
                try { action(); return; }
                catch (IOException) { if (attempt >= 20) throw; }
                catch (UnauthorizedAccessException) { if (attempt >= 20) throw; }
                Thread.Sleep(500);
            }
        }

        /// <summary>Checks the folder can be created and written to. Leaves nothing behind.</summary>
        public static bool CanWrite(string dir)
        {
            var created = new List<string>();
            try
            {
                var walk = dir;
                while (!Directory.Exists(walk))
                {
                    created.Add(walk);
                    walk = Path.GetDirectoryName(walk);
                    if (walk == null) return false;
                }
                Directory.CreateDirectory(dir);
                var probe = Path.Combine(dir, ".nw-write-test-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "");
                File.Delete(probe);
                return true;
            }
            catch { return false; }
            finally
            {
                foreach (var d in created)
                {
                    try { Directory.Delete(d); } catch { }
                }
            }
        }

        /// <summary>
        /// Extracts the app into dir, removes files of the previous version that the new one
        /// no longer has, writes the uninstaller, shortcuts and the uninstall entry.
        /// progress(fraction, phase) is called from this thread.
        /// </summary>
        public static void Install(string dir, bool startMenu, bool desktop, Action<double, string> progress)
        {
            dir = NormalizeDir(dir);
            Directory.CreateDirectory(dir);
            var previous = ReadManifest(dir);
            var installed = new List<string>();

            using (var s = Resource("payload.zip"))
            using (var zip = new ZipArchive(s, ZipArchiveMode.Read))
            {
                var entries = zip.Entries.Where(e => e.Name.Length > 0).ToList();
                long total = Math.Max(1, entries.Sum(e => e.Length));
                long done = 0;
                var buffer = new byte[1 << 16];
                foreach (var entry in entries)
                {
                    // Entries are "Neuron Writer/<path>"; drop the top folder.
                    var name = entry.FullName.Replace('/', '\\');
                    var slash = name.IndexOf('\\');
                    var rel = slash >= 0 ? name.Substring(slash + 1) : name;
                    if (!SafeRelative(rel)) throw new InvalidDataException("Unsafe path: " + rel);
                    var dest = Inside(dir, rel);
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    long before = done;
                    WithRetry(() =>
                    {
                        done = before;
                        using (var input = entry.Open())
                        using (var output = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            int read;
                            while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                            {
                                output.Write(buffer, 0, read);
                                done += read;
                                progress(0.95 * done / total, "copy");
                            }
                        }
                    });
                    File.SetLastWriteTime(dest, entry.LastWriteTime.DateTime);
                    installed.Add(rel);
                }
            }

            progress(0.96, "finish");
            var current = new HashSet<string>(installed, PathComparer);
            foreach (var old in previous)
            {
                if (current.Contains(old)) continue;
                try
                {
                    var path = Inside(dir, old);
                    if (File.Exists(path)) File.Delete(path);
                    PruneEmptyParents(dir, path);
                }
                catch { }
            }

            using (var s = Resource(Product.UninstallerName))
            {
                var dest = Path.Combine(dir, Product.UninstallerName);
                WithRetry(() =>
                {
                    using (var output = File.Create(dest)) { s.Position = 0; s.CopyTo(output); }
                });
            }
            File.WriteAllLines(Path.Combine(dir, Product.ManifestName), installed, new UTF8Encoding(false));

            var exe = Path.Combine(dir, Product.ExeName);
            if (startMenu) Shortcuts.Create(Product.StartMenuShortcut, exe, dir);
            else Shortcuts.DeleteIfOurs(Product.StartMenuShortcut, dir);
            if (desktop) Shortcuts.Create(Product.DesktopShortcut, exe, dir);
            else Shortcuts.DeleteIfOurs(Product.DesktopShortcut, dir);

            long bytes = 0;
            foreach (var rel in installed)
            {
                try { bytes += new FileInfo(Path.Combine(dir, rel)).Length; } catch { }
            }
            WriteUninstallEntry(dir, (int)(bytes / 1024));
            progress(1, "done");
        }

        static void WriteUninstallEntry(string dir, int sizeKb)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(Product.UninstallKey))
            {
                var uninstaller = Path.Combine(dir, Product.UninstallerName);
                key.SetValue("DisplayName", Product.Name);
                key.SetValue("DisplayVersion", BuildInfo.Version);
                key.SetValue("Publisher", Product.Publisher);
                key.SetValue("DisplayIcon", "\"" + Path.Combine(dir, Product.ExeName) + "\",0");
                key.SetValue("InstallLocation", dir);
                key.SetValue("UninstallString", "\"" + uninstaller + "\"");
                key.SetValue("QuietUninstallString", "\"" + uninstaller + "\" --silent");
                key.SetValue("URLInfoAbout", Product.ReleasesUrl);
                key.SetValue("URLUpdateInfo", Product.ReleasesUrl);
                key.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd", CultureInfo.InvariantCulture));
                key.SetValue("EstimatedSize", sizeKb, RegistryValueKind.DWord);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        static void PruneEmptyParents(string root, string path)
        {
            var rootFull = NormalizeDir(root);
            var dir = Path.GetDirectoryName(path);
            while (dir != null && dir.Length > rootFull.Length &&
                   dir.StartsWith(rootFull + "\\", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    if (Directory.EnumerateFileSystemEntries(dir).Any()) return;
                    Directory.Delete(dir);
                }
                catch { return; }
                dir = Path.GetDirectoryName(dir);
            }
        }

        /// <summary>
        /// Removes only the files listed in the manifest, then empty folders they leave,
        /// then the folder itself if it ends up empty. Returns false if something stayed.
        /// </summary>
        public static bool Uninstall(string dir, out bool hadManifest)
        {
            dir = NormalizeDir(dir);
            var files = ReadManifest(dir);
            hadManifest = files.Count > 0;
            bool clean = true;

            Shortcuts.DeleteIfOurs(Product.StartMenuShortcut, dir);
            Shortcuts.DeleteIfOurs(Product.DesktopShortcut, dir);
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(Product.UninstallKey))
                {
                    var location = key == null ? null : key.GetValue("InstallLocation") as string;
                    if (location != null && PathComparer.Equals(NormalizeDir(location), dir))
                    {
                        key.Close();
                        Registry.CurrentUser.DeleteSubKeyTree(Product.UninstallKey, false);
                    }
                }
            }
            catch { }

            if (!hadManifest) return false;
            var extras = new[] { Product.UninstallerName, Product.ManifestName };
            foreach (var rel in files.Concat(extras))
            {
                string path;
                try { path = Inside(dir, rel); } catch { continue; }
                try
                {
                    if (File.Exists(path))
                    {
                        WithRetryShort(() => File.Delete(path));
                    }
                    PruneEmptyParents(dir, path);
                }
                catch
                {
                    // A silent uninstall keeps unins000.exe open until it ends; it is removed afterwards.
                    if (!string.Equals(rel, Product.UninstallerName, StringComparison.OrdinalIgnoreCase)) clean = false;
                }
            }
            try
            {
                if (Directory.Exists(dir) && !Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
            }
            catch { }
            return clean;
        }

        public enum DataResult { Removed, HasNotes, Failed }

        /// <summary>Settings folder of the app (Electron's userData), shared by every copy.</summary>
        public static string DataDir
        {
            get
            {
#if TEST_HOOKS
                // Test builds only: never let a test reach the real settings.
                var test = Environment.GetEnvironmentVariable("NW_TEST_DATA_DIR");
                if (string.IsNullOrEmpty(test)) throw new InvalidOperationException("NW_TEST_DATA_DIR");
                return test;
#else
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Product.Name);
#endif
            }
        }

        /// <summary>The notes folder saved in the app's settings, or null.</summary>
        public static string NotesDir()
        {
            try
            {
                var json = File.ReadAllText(Path.Combine(DataDir, "neuron-writer-config.json"), Encoding.UTF8);
                var m = Regex.Match(json, "\"vaultPath\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
                return m.Success && m.Groups[1].Length > 0 ? Regex.Unescape(m.Groups[1].Value) : null;
            }
            catch { return null; }
        }

        /// <summary>
        /// Deletes the app's settings folder. Leaves everything in place if any notes are in
        /// there, or if another copy of the app is using it.
        /// </summary>
        public static DataResult RemoveData()
        {
            try
            {
                var dir = NormalizeDir(DataDir);
                if (!Directory.Exists(dir)) return DataResult.Removed;
                if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0) return DataResult.Failed;
                var notes = NotesDir();
                if (notes != null && (NormalizeDir(notes) + "\\").StartsWith(dir + "\\", StringComparison.OrdinalIgnoreCase) &&
                    Directory.Exists(notes)) return DataResult.HasNotes;
                if (Directory.EnumerateFiles(dir, "*.md", SearchOption.AllDirectories).Any()) return DataResult.HasNotes;
                var running = Process.GetProcessesByName(Product.ProcessName);
                foreach (var p in running) p.Dispose();
#if TEST_HOOKS
                if (Environment.GetEnvironmentVariable("NW_TEST_IGNORE_RUNNING") == "1") running = new Process[0];
#endif
                if (running.Length > 0) return DataResult.Failed;
                WithRetryShort(() => { if (Directory.Exists(dir)) Directory.Delete(dir, true); });
                return DataResult.Removed;
            }
            catch { return DataResult.Failed; }
        }

        static void WithRetryShort(Action action)
        {
            for (int attempt = 0; ; attempt++)
            {
                try { action(); return; }
                catch (IOException) { if (attempt >= 6) throw; }
                catch (UnauthorizedAccessException) { if (attempt >= 6) throw; }
                Thread.Sleep(400);
            }
        }

        public static void Launch(string dir, string userDataDir)
        {
            try
            {
                Process.Start(new ProcessStartInfo(Path.Combine(dir, Product.ExeName))
                {
                    UseShellExecute = true,
                    WorkingDirectory = dir,
                    Arguments = string.IsNullOrEmpty(userDataDir) ? "" : "--user-data-dir=\"" + userDataDir.TrimEnd('\\') + "\""
                });
            }
            catch { }
        }
    }

    // ---- Shortcuts (.lnk with the app's AppUserModelID, so taskbar pins group correctly) ---
    static class Shortcuts
    {
        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink { }

        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
            void Resolve(IntPtr hwnd, uint fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IPropertyStore
        {
            void GetCount(out uint cProps);
            void GetAt(uint iProp, out PropertyKey pkey);
            void GetValue(ref PropertyKey key, out PropVariant pv);
            void SetValue(ref PropertyKey key, ref PropVariant pv);
            void Commit();
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        struct PropertyKey
        {
            public Guid fmtid;
            public uint pid;
        }

        [StructLayout(LayoutKind.Explicit)]
        struct PropVariant
        {
            [FieldOffset(0)] public ushort vt;
            [FieldOffset(8)] public IntPtr pointer;
            [FieldOffset(16)] public long padding;
        }

        public static void Create(string lnkPath, string target, string workingDir)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(lnkPath));
                var link = (IShellLinkW)new ShellLink();
                link.SetPath(target);
                link.SetWorkingDirectory(workingDir);
                link.SetIconLocation(target, 0);
                link.SetDescription(Product.Name);

                var store = (IPropertyStore)link;
                var key = new PropertyKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
                var value = new PropVariant { vt = 31 /* VT_LPWSTR */, pointer = Marshal.StringToCoTaskMemUni(Product.AppUserModelId) };
                try
                {
                    store.SetValue(ref key, ref value);
                    store.Commit();
                }
                finally
                {
                    Marshal.FreeCoTaskMem(value.pointer);
                }
                ((IPersistFile)link).Save(lnkPath, true);
                Marshal.FinalReleaseComObject(link);
            }
            catch { }
        }

        /// <summary>Deletes a shortcut only when it points into this install folder.</summary>
        public static void DeleteIfOurs(string lnkPath, string dir)
        {
            try
            {
                if (!File.Exists(lnkPath)) return;
                var link = (IShellLinkW)new ShellLink();
                ((IPersistFile)link).Load(lnkPath, 0);
                var sb = new StringBuilder(1024);
                link.GetPath(sb, sb.Capacity, IntPtr.Zero, 0x4 /* SLGP_RAWPATH */);
                Marshal.FinalReleaseComObject(link);
                var target = sb.ToString();
                if (target.Length == 0 ||
                    target.StartsWith(Engine.NormalizeDir(dir) + "\\", StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(lnkPath);
                }
            }
            catch { }
        }
    }

    // ---- Look: Blush Pink, matching the app's light theme ------------------------------------
    static class Theme
    {
        public static readonly Color Canvas = Color.FromArgb(0xFF, 0xFB, 0xFD);
        public static readonly Color Sidebar = Color.FromArgb(0xFA, 0xF0, 0xF5);
        public static readonly Color Pill = Color.FromArgb(0xF6, 0xE4, 0xED);
        public static readonly Color Hairline = Color.FromArgb(0xF1, 0xDD, 0xE7);
        public static readonly Color FocusBorder = Color.FromArgb(0xE6, 0xA8, 0xC2);
        public static readonly Color Accent = Color.FromArgb(0xDE, 0x54, 0x88);
        public static readonly Color AccentHover = Color.FromArgb(0xC9, 0x41, 0x76);
        public static readonly Color Text = Color.FromArgb(0x2B, 0x1D, 0x23);
        public static readonly Color TextSecondary = Color.FromArgb(0x6B, 0x4F, 0x5B);
        public static readonly Color Error = Color.FromArgb(0xC8, 0x32, 0x54);

        public static float Scale = 1f;
        public static int S(int px) { return (int)Math.Round(px * Scale); }

        public static Font Body = new Font("Segoe UI", 9.75f);
        public static Font Small = new Font("Segoe UI", 9f);
        public static Font Heading = new Font("Segoe UI Semibold", 12f);
        public static Font Title = new Font("Segoe UI Semibold", 13.5f);
        public static Font Mono = new Font("Consolas", 9f);

        public static GraphicsPath Rounded(RectangleF r, float radius)
        {
            var path = new GraphicsPath();
            float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    class PillButton : Button
    {
        public bool Primary;
        bool hover;

        public PillButton(string text, bool primary)
        {
            Text = text;
            Primary = primary;
            Font = Theme.Body;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                     ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            var size = TextRenderer.MeasureText(text, Theme.Body);
            Size = new Size(Math.Max(Theme.S(96), size.Width + Theme.S(36)), Theme.S(34));
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Parent != null ? Parent.BackColor : Theme.Canvas);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new RectangleF(1, 1, Width - 2.5f, Height - 2.5f);
            using (var path = Theme.Rounded(rect, rect.Height / 2))
            {
                Color fill, border, text;
                if (Primary)
                {
                    fill = !Enabled ? Color.FromArgb(0xEE, 0xB5, 0xCB) : hover ? Theme.AccentHover : Theme.Accent;
                    border = fill;
                    text = Color.White;
                }
                else
                {
                    fill = hover && Enabled ? Theme.Pill : (Parent != null ? Parent.BackColor : Theme.Canvas);
                    border = Theme.FocusBorder;
                    text = Enabled ? Theme.Text : Color.FromArgb(0xB0, 0x98, 0xA3);
                }
                using (var b = new SolidBrush(fill)) g.FillPath(b, path);
                using (var p = new Pen(border, Theme.Scale)) g.DrawPath(p, path);
                if (Focused && ShowFocusCues)
                {
                    var ring = RectangleF.Inflate(rect, -Theme.S(3), -Theme.S(3));
                    using (var rp = Theme.Rounded(ring, ring.Height / 2))
                    using (var p = new Pen(Primary ? Color.White : Theme.Accent, Theme.Scale) { DashStyle = DashStyle.Dot })
                    {
                        g.DrawPath(p, rp);
                    }
                }
                TextRenderer.DrawText(g, Text, Font, ClientRectangle, text,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine);
            }
        }
    }

    class PinkProgress : Control
    {
        double value;
        public double Value
        {
            get { return value; }
            set { this.value = Math.Max(0, Math.Min(1, value)); Invalidate(); }
        }

        public PinkProgress()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                     ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Height = Theme.S(8);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Parent != null ? Parent.BackColor : Theme.Canvas);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var track = new RectangleF(0, 0, Width - 1, Height - 1);
            using (var path = Theme.Rounded(track, track.Height / 2))
            using (var b = new SolidBrush(Theme.Pill)) g.FillPath(b, path);
            var w = (float)(track.Width * value);
            if (w >= track.Height)
            {
                using (var path = Theme.Rounded(new RectangleF(0, 0, w, track.Height), track.Height / 2))
                using (var b = new SolidBrush(Theme.Accent)) g.FillPath(b, path);
            }
        }
    }

    // ---- Folder picker (modern Explorer dialog, with the classic one as a fallback) --------
    static class FolderPicker
    {
        [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
        class FileOpenDialog { }

        [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr parent);
            void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
            void SetFileTypeIndex(uint iFileType);
            void GetFileTypeIndex(out uint piFileType);
            void Advise(IntPtr pfde, out uint pdwCookie);
            void Unadvise(uint dwCookie);
            void SetOptions(uint fos);
            void GetOptions(out uint pfos);
            void SetDefaultFolder(IShellItem psi);
            void SetFolder(IShellItem psi);
            void GetFolder(out IShellItem ppsi);
            void GetCurrentSelection(out IShellItem ppsi);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
            void GetResult(out IShellItem ppsi);
        }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem
        {
            void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            void GetParent(out IShellItem ppsi);
            void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
            void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            void Compare(IShellItem psi, uint hint, out int piOrder);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [In] ref Guid riid, out IShellItem ppv);

        public static string Pick(IWin32Window owner, string title, string start)
        {
            try
            {
                var dialog = (IFileDialog)new FileOpenDialog();
                dialog.SetOptions(0x20 | 0x40 | 0x800); // PICKFOLDERS | FORCEFILESYSTEM | PATHMUSTEXIST
                dialog.SetTitle(title);
                var existing = start;
                while (!string.IsNullOrEmpty(existing) && !Directory.Exists(existing)) existing = Path.GetDirectoryName(existing);
                if (!string.IsNullOrEmpty(existing))
                {
                    try
                    {
                        var iid = typeof(IShellItem).GUID;
                        IShellItem item;
                        SHCreateItemFromParsingName(existing, IntPtr.Zero, ref iid, out item);
                        dialog.SetFolder(item);
                    }
                    catch { }
                }
                var hr = dialog.Show(owner == null ? IntPtr.Zero : owner.Handle);
                if (hr != 0) return null;
                IShellItem result;
                dialog.GetResult(out result);
                string path;
                result.GetDisplayName(0x80058000 /* SIGDN_FILESYSPATH */, out path);
                return path;
            }
            catch
            {
                using (var fb = new FolderBrowserDialog { Description = title, ShowNewFolderButton = true })
                {
                    return fb.ShowDialog(owner) == DialogResult.OK ? fb.SelectedPath : null;
                }
            }
        }
    }

    // ---- Path checks shared by the window and --silent --------------------------------------
    static class PathCheck
    {
        /// <summary>Returns an error message, or null when the folder can be used.</summary>
        public static string Validate(string raw, long neededBytes, out string dir)
        {
            dir = null;
            var text = (raw ?? "").Trim().Trim('"').Trim();
            if (text.Length == 0) return T.ErrEmpty;
            text = Environment.ExpandEnvironmentVariables(text);
            if (text.IndexOfAny(new[] { '<', '>', '"', '|', '?', '*' }) >= 0 || text.IndexOf(':', 2) >= 0) return T.ErrInvalid;
            bool driveRooted = text.Length >= 3 && char.IsLetter(text[0]) && text[1] == ':' && (text[2] == '\\' || text[2] == '/');
            bool unc = text.StartsWith(@"\\");
            if (!driveRooted && !unc) return T.ErrNotAbsolute;
            try { dir = Engine.NormalizeDir(text); }
            catch { return T.ErrInvalid; }
            var root = Path.GetPathRoot(dir);
            if (string.IsNullOrEmpty(root) || Engine.NormalizeDir(root).Equals(dir, StringComparison.OrdinalIgnoreCase)) return T.ErrRoot;
            var windows = Engine.NormalizeDir(Environment.GetFolderPath(Environment.SpecialFolder.Windows));
            if (dir.Equals(windows, StringComparison.OrdinalIgnoreCase) ||
                dir.StartsWith(windows + "\\", StringComparison.OrdinalIgnoreCase)) return T.ErrSystem;
            if (driveRooted)
            {
                try
                {
                    var drive = new DriveInfo(root);
                    if (!drive.IsReady) return string.Format(T.ErrNoDrive, root.TrimEnd('\\'));
                    if (drive.AvailableFreeSpace < neededBytes + 20L * 1024 * 1024)
                    {
                        return string.Format(T.ErrNoSpace, Mb(neededBytes));
                    }
                }
                catch { return string.Format(T.ErrNoDrive, root.TrimEnd('\\')); }
            }
            return null;
        }

        public static long Mb(long bytes) { return (bytes + 1024 * 1024 - 1) / (1024 * 1024); }

        /// <summary>True when the folder has files and is not a Neuron Writer install.</summary>
        public static bool HasOtherFiles(string dir)
        {
            try
            {
                if (!Directory.Exists(dir)) return false;
                if (File.Exists(Path.Combine(dir, Product.ExeName))) return false;
                return Directory.EnumerateFileSystemEntries(dir).Any();
            }
            catch { return false; }
        }
    }

#if !UNINSTALLER
    // ---- Setup window ------------------------------------------------------------------------
    class SetupForm : Form
    {
        readonly Options options;
        readonly long payloadBytes;
        readonly Panel content = new Panel();
        readonly Panel footer = new Panel();
        Panel licensePage, folderPage, progressPage, donePage;

        CheckBox acceptBox, startMenuBox, desktopBox;
        TextBox pathBox;
        Label folderError, existingNote, progressLabel, doneHeading, doneBody;
        PinkProgress progressBar;
        PillButton backButton, nextButton, cancelButton, openButton, closeButton;
        bool installing, installed;
        string installDir;

        public SetupForm(Options options)
        {
            this.options = options;
            payloadBytes = Engine.PayloadSize();
            using (var g = CreateGraphics()) Theme.Scale = g.DpiX / 96f;

            Text = T.SetupTitle;
            Font = Theme.Body;
            BackColor = Theme.Canvas;
            ForeColor = Theme.Text;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(Theme.S(620), Theme.S(470));
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            BuildHeader();
            BuildFooter();
            content.Dock = DockStyle.Fill;
            content.Padding = new Padding(Theme.S(28), Theme.S(18), Theme.S(28), Theme.S(8));
            content.BackColor = Theme.Canvas;
            Controls.Add(content);
            content.BringToFront();

            licensePage = BuildLicensePage();
            folderPage = BuildFolderPage();
            progressPage = BuildProgressPage();
            donePage = BuildDonePage();

            FormClosing += (s, e) =>
            {
                if (installing) { e.Cancel = true; return; }
                if (!installed && !options.Update && e.CloseReason == CloseReason.UserClosing &&
                    MessageBox.Show(this, T.ConfirmExit, T.SetupTitle, MessageBoxButtons.YesNo,
                        MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                {
                    e.Cancel = true;
                }
            };

            var existing = Engine.ExistingInstallDir();
            pathBox.Text = !string.IsNullOrEmpty(options.Dir) ? options.Dir : existing ?? Product.DefaultDir;
            desktopBox.Checked = existing == null || File.Exists(Product.DesktopShortcut);
            UpdateExistingNote();

            if (options.Update)
            {
                Shown += (s, e) => StartInstall();
            }
            else
            {
                ShowPage(licensePage);
            }
        }

        void BuildHeader()
        {
            var header = new Panel { Dock = DockStyle.Top, Height = Theme.S(78), BackColor = Theme.Sidebar };
            header.Paint += (s, e) =>
            {
                using (var p = new Pen(Theme.Hairline)) e.Graphics.DrawLine(p, 0, header.Height - 1, header.Width, header.Height - 1);
            };
            var logo = new PictureBox
            {
                Size = new Size(Theme.S(44), Theme.S(44)),
                Location = new Point(Theme.S(26), Theme.S(17)),
                SizeMode = PictureBoxSizeMode.Zoom,
                BackColor = Color.Transparent
            };
            try { logo.Image = Image.FromStream(Engine.Resource("logo.png")); } catch { }
            var title = new Label
            {
                Text = Product.Name,
                Font = Theme.Title,
                ForeColor = Theme.Text,
                AutoSize = true,
                BackColor = Color.Transparent,
                Location = new Point(Theme.S(82), Theme.S(16))
            };
            var subtitle = new Label
            {
                Text = string.Format(T.Version, BuildInfo.Version),
                Font = Theme.Small,
                ForeColor = Theme.TextSecondary,
                AutoSize = true,
                BackColor = Color.Transparent,
                Location = new Point(Theme.S(84), Theme.S(44))
            };
            header.Controls.Add(logo);
            header.Controls.Add(title);
            header.Controls.Add(subtitle);
            Controls.Add(header);
        }

        void BuildFooter()
        {
            footer.Dock = DockStyle.Bottom;
            footer.Height = Theme.S(64);
            footer.BackColor = Theme.Canvas;
            footer.Paint += (s, e) =>
            {
                using (var p = new Pen(Theme.Hairline)) e.Graphics.DrawLine(p, 0, 0, footer.Width, 0);
            };
            backButton = new PillButton(T.Back, false);
            nextButton = new PillButton(T.Next, true);
            cancelButton = new PillButton(T.Cancel, false);
            openButton = new PillButton(T.Open, true);
            closeButton = new PillButton(T.Close, false);
            foreach (var b in new[] { cancelButton, backButton, nextButton, openButton, closeButton }) footer.Controls.Add(b);

            cancelButton.Click += (s, e) => Close();
            closeButton.Click += (s, e) => Close();
            backButton.Click += (s, e) => ShowPage(licensePage);
            nextButton.Click += (s, e) =>
            {
                if (licensePage.Visible) ShowPage(folderPage);
                else if (folderPage.Visible) TryInstall();
            };
            openButton.Click += (s, e) => { Engine.Launch(installDir, options.AppUserDataDir); Close(); };
            Controls.Add(footer);
        }

        void LayoutFooter(params PillButton[] visible)
        {
            foreach (Control c in footer.Controls) c.Visible = false;
            int x = footer.Width - Theme.S(28);
            for (int i = visible.Length - 1; i >= 0; i--)
            {
                var b = visible[i];
                var size = TextRenderer.MeasureText(b.Text, Theme.Body);
                b.Width = Math.Max(Theme.S(96), size.Width + Theme.S(36));
                x -= b.Width;
                b.Location = new Point(x, (footer.Height - b.Height) / 2);
                b.Visible = true;
                x -= Theme.S(10);
            }
        }

        Panel NewPage()
        {
            var page = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Canvas, Visible = false };
            content.Controls.Add(page);
            return page;
        }

        Label AddLabel(Panel page, string text, Font font, Color color, int y)
        {
            var label = new Label
            {
                Text = text,
                Font = font,
                ForeColor = color,
                AutoSize = true,
                MaximumSize = new Size(Theme.S(560), 0),
                Location = new Point(0, y)
            };
            page.Controls.Add(label);
            return label;
        }

        Panel BuildLicensePage()
        {
            var page = NewPage();
            AddLabel(page, T.LicenseHeading, Theme.Heading, Theme.Text, 0);
            AddLabel(page, T.LicenseIntro, Theme.Small, Theme.TextSecondary, Theme.S(28));
            string license;
            using (var reader = new StreamReader(Engine.Resource("LICENSE.txt"), Encoding.UTF8)) license = reader.ReadToEnd();
            var box = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                Text = license.Replace("\r\n", "\n").Replace("\n", "\r\n"),
                Font = Theme.Mono,
                BackColor = Color.White,
                ForeColor = Theme.Text,
                BorderStyle = BorderStyle.FixedSingle,
                Location = new Point(0, Theme.S(56)),
                Size = new Size(Theme.S(564), Theme.S(180)),
                TabStop = true,
                AccessibleName = T.LicenseHeading
            };
            box.SelectionStart = 0;
            page.Controls.Add(box);
            acceptBox = new CheckBox
            {
                Text = T.Accept,
                AutoSize = true,
                Location = new Point(0, Theme.S(248)),
                ForeColor = Theme.Text
            };
            acceptBox.CheckedChanged += (s, e) => nextButton.Enabled = acceptBox.Checked;
            page.Controls.Add(acceptBox);
            return page;
        }

        Panel BuildFolderPage()
        {
            var page = NewPage();
            AddLabel(page, T.FolderHeading, Theme.Heading, Theme.Text, 0);
            var label = AddLabel(page, T.FolderLabel, Theme.Body, Theme.Text, Theme.S(40));
            pathBox = new TextBox
            {
                Font = Theme.Body,
                BorderStyle = BorderStyle.FixedSingle,
                Location = new Point(0, Theme.S(64)),
                Width = Theme.S(420)
            };
            var browse = new PillButton(T.Browse, false);
            browse.Location = new Point(Theme.S(564) - browse.Width, Theme.S(64) + (pathBox.Height - browse.Height) / 2);
            pathBox.Width = browse.Left - Theme.S(10);
            browse.Click += (s, e) =>
            {
                var picked = FolderPicker.Pick(this, T.BrowseTitle, pathBox.Text.Trim().Trim('"'));
                if (picked == null) return;
                // Like other installers, a chosen parent folder gets its own "Neuron Writer" folder.
                var name = Path.GetFileName(picked.TrimEnd('\\'));
                pathBox.Text = string.Equals(name, Product.Name, StringComparison.OrdinalIgnoreCase) ||
                               File.Exists(Path.Combine(picked, Product.ExeName))
                    ? picked
                    : Path.Combine(picked, Product.Name);
                pathBox.Focus();
                pathBox.SelectionStart = pathBox.Text.Length;
            };
            label.AccessibleName = T.FolderLabel;
            pathBox.AccessibleName = T.FolderLabel;
            page.Controls.Add(pathBox);
            page.Controls.Add(browse);

            folderError = AddLabel(page, "", Theme.Small, Theme.Error, Theme.S(100));
            folderError.Visible = false;
            var help = AddLabel(page, string.Format(T.FolderHelp, PathCheck.Mb(payloadBytes)), Theme.Small, Theme.TextSecondary, Theme.S(100));
            existingNote = AddLabel(page, "", Theme.Small, Theme.Accent, Theme.S(140));
            existingNote.Visible = false;
            pathBox.TextChanged += (s, e) =>
            {
                folderError.Visible = false;
                help.Top = Theme.S(100);
                existingNote.Top = help.Bottom + Theme.S(8);
                UpdateExistingNote();
            };
            folderError.VisibleChanged += (s, e) =>
            {
                help.Top = folderError.Visible ? folderError.Bottom + Theme.S(6) : Theme.S(100);
                existingNote.Top = help.Bottom + Theme.S(8);
            };

            AddLabel(page, T.ShortcutsLabel, Theme.Body, Theme.Text, Theme.S(198));
            startMenuBox = new CheckBox { Text = T.StartMenu, AutoSize = true, Checked = true, Location = new Point(0, Theme.S(224)) };
            desktopBox = new CheckBox { Text = T.Desktop, AutoSize = true, Location = new Point(0, Theme.S(252)) };
            page.Controls.Add(startMenuBox);
            page.Controls.Add(desktopBox);
            pathBox.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; TryInstall(); }
            };
            return page;
        }

        void UpdateExistingNote()
        {
            string dir;
            string version = null;
            if (PathCheck.Validate(pathBox.Text, 0, out dir) == null || dir != null)
            {
                try { if (dir != null) version = Engine.InstalledVersionAt(dir); } catch { }
            }
            existingNote.Visible = version != null;
            existingNote.Text = version != null ? string.Format(T.Existing, version).Replace("  ", " ") : "";
            if (folderPage != null && folderPage.Visible) nextButton.Text = version != null ? T.UpdateButton : T.Install;
            if (folderPage != null && folderPage.Visible) LayoutFooter(backButton, nextButton);
        }

        Panel BuildProgressPage()
        {
            var page = NewPage();
            AddLabel(page, options.Update ? T.Updating : T.Installing, Theme.Heading, Theme.Text, 0);
            progressBar = new PinkProgress { Location = new Point(0, Theme.S(56)), Width = Theme.S(564) };
            page.Controls.Add(progressBar);
            progressLabel = AddLabel(page, "", Theme.Small, Theme.TextSecondary, Theme.S(76));
            return page;
        }

        Panel BuildDonePage()
        {
            var page = NewPage();
            doneHeading = AddLabel(page, "", Theme.Heading, Theme.Text, 0);
            doneBody = AddLabel(page, "", Theme.Body, Theme.TextSecondary, Theme.S(40));
            return page;
        }

        void ShowPage(Panel page)
        {
            foreach (var p in new[] { licensePage, folderPage, progressPage, donePage }) p.Visible = p == page;
            if (page == licensePage)
            {
                nextButton.Text = T.Next;
                nextButton.Enabled = acceptBox.Checked;
                LayoutFooter(cancelButton, nextButton);
                AcceptButton = null;
                acceptBox.Focus();
            }
            else if (page == folderPage)
            {
                nextButton.Enabled = true;
                LayoutFooter(backButton, nextButton);
                UpdateExistingNote();
                pathBox.Focus();
                pathBox.SelectionStart = pathBox.Text.Length;
            }
            else if (page == progressPage)
            {
                LayoutFooter();
            }
        }

        void ShowFolderError(string message)
        {
            folderError.Text = message;
            folderError.Visible = true;
            pathBox.Focus();
        }

        void TryInstall()
        {
            string dir;
            var error = PathCheck.Validate(pathBox.Text, payloadBytes, out dir);
            if (error != null) { ShowFolderError(error); return; }
            if (PathCheck.HasOtherFiles(dir) &&
                MessageBox.Show(this, string.Format(T.ConfirmNonEmpty, dir), T.SetupTitle, MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            {
                return;
            }
            if (!Engine.CanWrite(dir)) { ShowFolderError(T.ErrNoAccess); return; }
            installDir = dir;
            StartInstall();
        }

        void StartInstall()
        {
            if (installDir == null)
            {
                string dir;
                var error = PathCheck.Validate(pathBox.Text, payloadBytes, out dir);
                if (error != null || !Engine.CanWrite(dir))
                {
                    ShowPage(folderPage);
                    ShowFolderError(error ?? T.ErrNoAccess);
                    return;
                }
                installDir = dir;
            }
            installing = true;
            ShowPage(progressPage);
            progressLabel.Text = T.WaitingForApp;
            bool startMenu = startMenuBox.Checked;
            bool desktop = desktopBox.Checked;
            if (options.Update)
            {
                startMenu = File.Exists(Product.StartMenuShortcut) || Engine.ExistingInstallDir() == null;
                desktop = File.Exists(Product.DesktopShortcut);
            }
            var dirCopy = installDir;
            var worker = new Thread(() =>
            {
                Exception failure = null;
                try
                {
                    Engine.WaitForProcess(options.WaitPid, 20000);
                    while (!Engine.WaitUntilClosed(dirCopy, options.WaitPid > 0 ? 15000 : 0))
                    {
                        var answer = (DialogResult)Invoke(new Func<DialogResult>(() =>
                            MessageBox.Show(this, T.AppRunning, T.SetupTitle, MessageBoxButtons.RetryCancel, MessageBoxIcon.Information)));
                        if (answer != DialogResult.Retry) throw new OperationCanceledException();
                    }
                    int lastPercent = -1;
                    Engine.Install(dirCopy, startMenu, desktop, (fraction, phase) =>
                    {
                        int percent = (int)(fraction * 100);
                        if (percent == lastPercent) return;
                        lastPercent = percent;
                        BeginInvoke(new Action(() =>
                        {
                            progressBar.Value = fraction;
                            progressLabel.Text = phase == "copy" ? string.Format(T.Copying, percent) : T.Finishing;
                        }));
                    });
                }
                catch (Exception ex) { failure = ex; }
                BeginInvoke(new Action(() => Finish(failure)));
            });
            worker.IsBackground = true;
            worker.Start();
        }

        void Finish(Exception failure)
        {
            installing = false;
            if (failure is OperationCanceledException)
            {
                if (options.Update) { Close(); return; }
                ShowPage(folderPage);
                return;
            }
            installed = failure == null;
            foreach (var p in new[] { licensePage, folderPage, progressPage }) p.Visible = false;
            donePage.Visible = true;
            if (installed)
            {
                doneHeading.Text = options.Update ? string.Format(T.UpdatedHeading, BuildInfo.Version) : T.DoneHeading;
                doneBody.Text = T.DoneBody;
                doneHeading.ForeColor = Theme.Text;
                if (options.Update)
                {
                    // The user already chose to update from inside the app: reopen it.
                    Engine.Launch(installDir, options.AppUserDataDir);
                    var timer = new System.Windows.Forms.Timer { Interval = 1200 };
                    timer.Tick += (s, e) => { timer.Stop(); Close(); };
                    timer.Start();
                    LayoutFooter(closeButton);
                }
                else
                {
                    LayoutFooter(closeButton, openButton);
                    AcceptButton = openButton;
                    openButton.Focus();
                }
            }
            else
            {
                doneHeading.Text = T.FailedHeading;
                doneHeading.ForeColor = Theme.Error;
                doneBody.Text = string.Format(T.FailedBody, failure.Message);
                LayoutFooter(closeButton);
                closeButton.Focus();
            }
        }
    }
#endif

#if UNINSTALLER
    /// <summary>Asks before uninstalling, with the choice to delete the app's settings too.</summary>
    class UninstallForm : Form
    {
        readonly CheckBox dataBox;
        public bool RemoveData { get { return dataBox.Checked; } }

        public UninstallForm()
        {
            using (var g = CreateGraphics()) Theme.Scale = g.DpiX / 96f;
            Text = T.UninstallTitle;
            Font = Theme.Body;
            BackColor = Theme.Canvas;
            ForeColor = Theme.Text;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.None;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            int left = Theme.S(28), width = Theme.S(444), y = Theme.S(24);
            y = AddText(T.UninstallHeading, Theme.Heading, Theme.Text, left, y, width) + Theme.S(8);
            y = AddText(T.UninstallBody, Theme.Body, Theme.Text, left, y, width) + Theme.S(4);
            var notes = Engine.NotesDir();
            if (notes != null) y = AddText(string.Format(T.UninstallNotesAt, FitPath(notes, T.UninstallNotesAt, width)), Theme.Small, Theme.TextSecondary, left, y, width) + Theme.S(4);
            y += Theme.S(14);
            dataBox = new CheckBox { Text = T.UninstallData, AutoSize = true, Location = new Point(left, y) };
            Controls.Add(dataBox);
            y += dataBox.PreferredSize.Height + Theme.S(2);
            y = AddText(T.UninstallDataHelp, Theme.Small, Theme.TextSecondary, left + Theme.S(18), y, width - Theme.S(18)) + Theme.S(24);

            var ok = new PillButton(T.UninstallButton, true) { DialogResult = DialogResult.OK };
            var cancel = new PillButton(T.Cancel, false) { DialogResult = DialogResult.Cancel };
            ok.Location = new Point(left + width - ok.Width, y);
            cancel.Location = new Point(ok.Left - Theme.S(10) - cancel.Width, y);
            Controls.Add(cancel);
            Controls.Add(ok);
            CancelButton = cancel;
            ClientSize = new Size(left + width + Theme.S(28), y + ok.Height + Theme.S(20));
            // Enter and Space act on Cancel until the user moves to another control.
            Shown += (s, e) => cancel.Focus();
        }

        /// <summary>Drops leading folders ("…\Truyện\Ghi chú") until the line fits; the end tells folders apart.</summary>
        static string FitPath(string path, string format, int width)
        {
            var text = path;
            while (TextRenderer.MeasureText(string.Format(format, text), Theme.Small).Width > width)
            {
                var cut = text.IndexOf('\\', text.StartsWith("…") ? 2 : 0);
                if (cut < 0 || cut == text.Length - 1) break;
                text = "…" + text.Substring(cut);
            }
            return text;
        }

        int AddText(string text, Font font, Color color, int x, int y, int width)
        {
            var label = new Label { Text = text, Font = font, ForeColor = color, UseMnemonic = false, Location = new Point(x, y) };
            label.Size = new Size(width, TextRenderer.MeasureText(text, font, new Size(width, 0),
                TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix).Height + Theme.S(2));
            Controls.Add(label);
            return label.Bottom;
        }
    }
#endif

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            var options = Options.Parse(args);
            if (options.Lang == "vi" || options.Lang == "en") T.Vi = options.Lang == "vi";
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
#if UNINSTALLER
            return RunUninstaller(options);
#else
            if (options.Silent) return RunSilent(options);
            Application.Run(new SetupForm(options));
            return 0;
#endif
        }

#if !UNINSTALLER
        static int RunSilent(Options options)
        {
            try
            {
                string dir;
                var raw = !string.IsNullOrEmpty(options.Dir) ? options.Dir : Engine.ExistingInstallDir() ?? Product.DefaultDir;
                if (PathCheck.Validate(raw, Engine.PayloadSize(), out dir) != null || !Engine.CanWrite(dir)) return 2;
                Engine.WaitForProcess(options.WaitPid, 20000);
                if (!Engine.WaitUntilClosed(dir, 15000)) return 3;
                Engine.Install(dir, !options.NoStartMenu, options.Desktop, (f, p) => { });
                if (options.Launch) Engine.Launch(dir, options.AppUserDataDir);
                return 0;
            }
            catch { return 1; }
        }
#endif

#if UNINSTALLER
        static int RunUninstaller(Options options)
        {
            var self = Application.ExecutablePath;
            var dir = !string.IsNullOrEmpty(options.Dir) ? options.Dir : Path.GetDirectoryName(self);
            try { dir = Engine.NormalizeDir(dir); } catch { return 1; }

            if (!options.FromTemp)
            {
                if (!options.Silent)
                {
                    using (var form = new UninstallForm())
                    {
                        if (form.ShowDialog() != DialogResult.OK) return 1;
                        options.RemoveData = form.RemoveData;
                    }
                }
                // Run from a temporary copy so this file can be removed too.
                var temp = Path.Combine(Path.GetTempPath(), "nw-uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
                File.Copy(self, temp);
                // A silent run waits for the copy instead, so the copy must not wait for it.
                var args = "--from-temp --lang=" + (T.Vi ? "vi" : "en") + " --dir=\"" + dir + "\"" +
                           (options.RemoveData ? " --remove-data" : "") +
                           (options.Silent ? " --silent" : " --wait-pid=" + Process.GetCurrentProcess().Id);
                var child = Process.Start(new ProcessStartInfo(temp, args) { UseShellExecute = false });
                if (options.Silent) { child.WaitForExit(); return child.ExitCode; }
                return 0;
            }

            Engine.WaitForProcess(options.WaitPid, 10000);
            while (!Engine.WaitUntilClosed(dir, 0))
            {
                if (options.Silent) { Engine.WaitUntilClosed(dir, 15000); if (Engine.AppRunningIn(dir)) return 3; break; }
                if (MessageBox.Show(T.AppRunning, T.UninstallTitle, MessageBoxButtons.RetryCancel,
                        MessageBoxIcon.Information) != DialogResult.Retry)
                {
                    ScheduleSelfDelete(null);
                    return 1;
                }
            }
            bool hadManifest;
            var clean = Engine.Uninstall(dir, out hadManifest);
            var data = options.RemoveData ? Engine.RemoveData() : Engine.DataResult.Removed;
            if (!options.Silent)
            {
                var message = !hadManifest ? string.Format(T.UninstallMissing, dir)
                    : clean ? (options.RemoveData && data == Engine.DataResult.Removed ? T.UninstallDoneData : T.UninstallDone)
                    : string.Format(T.UninstallPartial, dir);
                if (data == Engine.DataResult.HasNotes) message += "\n\n" + string.Format(T.DataHasNotes, Engine.DataDir);
                if (data == Engine.DataResult.Failed) message += "\n\n" + string.Format(T.DataFailed, Engine.DataDir);
                MessageBox.Show(message, T.UninstallTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            ScheduleSelfDelete(hadManifest ? dir : null);
            return clean && data == Engine.DataResult.Removed ? 0 : 4;
        }

        /// <summary>
        /// Deletes this temporary copy once it has exited, plus unins000.exe if it was still
        /// locked. "rmdir" without /s only removes the install folder when it is empty.
        /// </summary>
        static void ScheduleSelfDelete(string installDir)
        {
            try
            {
                var self = Application.ExecutablePath;
                var command = "/d /c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + self + "\"";
                if (installDir != null)
                {
                    command += " & del /f /q \"" + Path.Combine(installDir, Product.UninstallerName) + "\"" +
                               " & rmdir \"" + installDir + "\"";
                }
                Process.Start(new ProcessStartInfo("cmd.exe", command + " 2>nul")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    WindowStyle = ProcessWindowStyle.Hidden
                });
            }
            catch { }
        }
#endif
    }
}
