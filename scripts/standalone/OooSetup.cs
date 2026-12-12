using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class OooInstallState
{
    internal const string AppFile = "oOo.exe";
    internal const string UninstallFile = "Uninstall.exe";
    internal const string DisplayName = "oOo";
    internal const string ReceiptFile = ".ooo-install";
    private const string RegistryRoot = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\oOo.Setup.";

    internal static string ProgramRoot
    {
        get
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (String.IsNullOrEmpty(local))
                throw new IOException("无法找到当前用户的应用目录。");
            StandaloneOoo.RequirePlainPath(local);
            return Path.GetFullPath(Path.Combine(local, "Programs", "oOo"));
        }
    }

    internal static string NormalizeDirectory(string input)
    {
        string value = (input ?? "").Trim();
        if (value.Length < 3 || !Char.IsLetter(value[0]) || value[1] != ':' || (value[2] != '\\' && value[2] != '/'))
            throw new IOException("请输入包含盘符的完整安装路径。");
        string path = Path.GetFullPath(value).TrimEnd(Path.DirectorySeparatorChar);
        if (path.Length <= 2)
            throw new IOException("请在磁盘中指定一个安装文件夹。");
        string ancestor = path;
        while (!Directory.Exists(ancestor))
        {
            if (ancestor == null || ancestor.Length <= 2 || File.Exists(ancestor))
                throw new IOException("安装路径不可用。");
            ancestor = Path.GetDirectoryName(ancestor);
        }
        StandaloneOoo.RequirePlainPath(ancestor);
        return path;
    }

    internal static string DefaultDirectory()
    {
        return Path.Combine(ProgramRoot, StandaloneOoo.Version);
    }

    internal static string RegistryPath(string installed)
    {
        using (var sha = SHA256.Create())
        {
            string digest = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(installed.ToUpperInvariant()))).Replace("-", "");
            return RegistryRoot + StandaloneOoo.Version + "." + digest.Substring(0, 16);
        }
    }

    internal static string Receipt(string installed)
    {
        return StandaloneOoo.Version + "\n" + StandaloneOoo.ZipHash + "\n" + installed;
    }

    internal static bool OwnsDirectory(string installed)
    {
        string receipt = Path.Combine(installed, ReceiptFile);
        if (!File.Exists(receipt))
            return false;
        StandaloneOoo.RequirePlainPath(receipt);
        return SamePath(File.ReadAllText(receipt, Encoding.UTF8), Receipt(installed));
    }

    internal static Dictionary<string, string> Manifest()
    {
        return StandaloneOoo.ReadManifest(Assembly.GetExecutingAssembly().GetManifestResourceStream("oOo.Manifest"));
    }

    internal static bool SamePath(string a, string b)
    {
        return String.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsAppRunning(string appPath, bool sameVersion)
    {
        foreach (var process in Process.GetProcessesByName("oOo"))
            using (process)
                try
                {
                    if (SamePath(process.MainModule.FileName, appPath) == sameVersion)
                        return true;
                }
                catch (InvalidOperationException) { }
                catch (Win32Exception) { if (!process.HasExited) return true; }
        return false;
    }

    internal static void Shortcut(Environment.SpecialFolder folder, string appPath, bool remove)
    {
        string parent = Environment.GetFolderPath(folder);
        if (String.IsNullOrEmpty(parent))
            return;
        StandaloneOoo.RequirePlainPath(parent);
        string path = Path.Combine(parent, DisplayName + ".lnk");
        if (remove && !File.Exists(path))
            return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = shell.CreateShortcut(path);
        if (File.Exists(path))
        {
            string target = (string)link.TargetPath;
            if (!SamePath(target, appPath) && (remove || !IsOooProgram(target)))
                return;
        }
        if (remove)
        {
            File.Delete(path);
            return;
        }
        link.TargetPath = appPath;
        link.WorkingDirectory = Path.GetDirectoryName(appPath);
        link.Description = DisplayName;
        link.Save();
    }

    private static bool IsOooProgram(string path)
    {
        return File.Exists(path) && SamePath(Path.GetFileName(path), AppFile)
            && SamePath(FileVersionInfo.GetVersionInfo(path).ProductName, DisplayName);
    }

    internal static void Register(string installed, bool desktop)
    {
        string appPath = Path.Combine(installed, AppFile);
        using (var key = Registry.CurrentUser.CreateSubKey(RegistryPath(installed)))
        {
            key.SetValue("DisplayName", DisplayName);
            key.SetValue("DisplayVersion", StandaloneOoo.Version);
            key.SetValue("Publisher", "oOo");
            key.SetValue("InstallLocation", installed);
            key.SetValue("PackageHash", StandaloneOoo.ZipHash);
            key.SetValue("DisplayIcon", appPath);
            key.SetValue("UninstallString", "\"" + Path.Combine(installed, UninstallFile) + "\"");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
        Shortcut(Environment.SpecialFolder.Programs, appPath, false);
        if (desktop)
            Shortcut(Environment.SpecialFolder.DesktopDirectory, appPath, false);
    }

    internal static void RemoveFiles(string installed, Dictionary<string, string> manifest)
    {
        StandaloneOoo.RequirePlainPath(installed);
        var files = manifest.Keys.Concat(new[] { UninstallFile, ReceiptFile })
            .Select(name => StandaloneOoo.SafePath(installed, name)).Where(File.Exists).ToList();
        var directories = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { installed };
        foreach (string file in files)
        {
            StandaloneOoo.RequirePlainPath(file);
            for (string directory = Path.GetDirectoryName(file); !SamePath(directory, installed); directory = Path.GetDirectoryName(directory))
                directories.Add(directory);
        }
        foreach (string file in files)
            File.Delete(file);
        foreach (string directory in directories.OrderByDescending(path => path.Length))
            if (!Directory.EnumerateFileSystemEntries(directory).Any())
                Directory.Delete(directory);
    }
}

internal static class OooSetup
{
    [STAThread]
    private static int Main(string[] args)
    {
        bool verify = args.Length == 1 && args[0] == "--verify";
        if (args.Length != 0 && !verify)
            return 2;
        try
        {
            if (verify)
            {
                Verify();
                return 0;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupWindow());
            return 0;
        }
        catch (Exception error)
        {
            if (verify)
                Console.Error.WriteLine(error);
            else
                MessageBox.Show(error.Message, "oOo 安装向导", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    internal static string InstallFiles(string input)
    {
        var manifest = OooInstallState.Manifest();
        string destination = ValidateInstallDirectory(input, manifest);
        string parent = Path.GetDirectoryName(destination);
        Directory.CreateDirectory(parent);
        StandaloneOoo.RequirePlainPath(parent);
        byte[] uninstaller;
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("oOo.Uninstaller"))
        using (var buffer = new MemoryStream())
        {
            source.CopyTo(buffer);
            uninstaller = buffer.ToArray();
        }

        if (OooInstallState.OwnsDirectory(destination))
        {
            string existingUninstaller = Path.Combine(destination, OooInstallState.UninstallFile);
            if (!StandaloneOoo.VerifyFiles(destination, manifest) || !File.Exists(existingUninstaller))
                throw new IOException("现有安装未通过校验，请卸载此版本后重试。");
            StandaloneOoo.RequirePlainPath(existingUninstaller);
            if (!File.ReadAllBytes(existingUninstaller).SequenceEqual(uninstaller))
                throw new IOException("现有卸载程序未通过校验。");
            return destination;
        }
        bool emptyDirectory = Directory.Exists(destination);
        if (emptyDirectory && Directory.EnumerateFileSystemEntries(destination).Any())
            throw new IOException("该目录已有文件。请选择空目录或指定新的子目录。");

        string stage = StandaloneOoo.CreateStage(parent);
        try
        {
            using (var archive = Assembly.GetExecutingAssembly().GetManifestResourceStream("oOo.Payload"))
                StandaloneOoo.Extract(archive, manifest, stage);
            File.WriteAllBytes(Path.Combine(stage, OooInstallState.UninstallFile), uninstaller);
            File.WriteAllText(Path.Combine(stage, OooInstallState.ReceiptFile), OooInstallState.Receipt(destination), Encoding.UTF8);
            if (emptyDirectory)
            {
                StandaloneOoo.RequirePlainPath(destination);
                Directory.Delete(destination, false);
            }
            try { Directory.Move(stage, destination); }
            catch
            {
                if (emptyDirectory && !File.Exists(destination))
                    Directory.CreateDirectory(destination);
                throw;
            }
            return destination;
        }
        finally { StandaloneOoo.RemoveStage(stage); }
    }

    internal static string ValidateInstallDirectory(string input, Dictionary<string, string> manifest)
    {
        try
        {
            string destination = OooInstallState.NormalizeDirectory(input);
            StandaloneOoo.ValidateExtractionRoot(destination, manifest);
            StandaloneOoo.ValidateStagingParent(Path.GetDirectoryName(destination), manifest);
            return destination;
        }
        catch (PathTooLongException error)
        {
            throw new IOException(StandaloneOoo.PathLengthMessage, error);
        }
    }

    private static void Verify()
    {
        string parent = StandaloneOoo.CreateStage(Path.GetFullPath(Path.GetTempPath()));
        try
        {
            string selected = Path.Combine(parent, "自定义 目录");
            Directory.CreateDirectory(selected);
            string installed = InstallFiles(selected);
            if (installed != selected || InstallFiles(selected) != installed || !OooInstallState.OwnsDirectory(installed))
                throw new IOException("重复安装未识别已有版本。");
            string occupied = Path.Combine(parent, "existing");
            Directory.CreateDirectory(occupied);
            string existing = Path.Combine(occupied, "keep.txt");
            File.WriteAllText(existing, "keep");
            bool refused = false;
            try { InstallFiles(occupied); }
            catch (IOException) { refused = true; }
            if (!refused || File.ReadAllText(existing) != "keep")
                throw new IOException("目录保护校验失败。");
            string userFile = Path.Combine(installed, "uninstall-keep-test.txt");
            File.WriteAllText(userFile, "keep");
            OooInstallState.RemoveFiles(installed, OooInstallState.Manifest());
            if (File.ReadAllText(userFile) != "keep" || File.Exists(Path.Combine(installed, OooInstallState.AppFile)))
                throw new IOException("卸载文件范围校验失败。");
        }
        finally { StandaloneOoo.RemoveStage(parent); }
    }

    private static readonly Color Paper = Color.FromArgb(255, 251, 253);
    private static readonly Color Ink = Color.FromArgb(48, 30, 41);
    private static readonly Color Rose = Color.FromArgb(144, 59, 98);
    private static readonly Color DeepRose = Color.FromArgb(111, 39, 73);
    private static readonly Color Quiet = Color.FromArgb(105, 75, 93);
    private static readonly Color Outline = Color.FromArgb(232, 210, 223);
    private static readonly Color Tint = Color.FromArgb(251, 242, 247);
    private const TextFormatFlags TextCentered = TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding;

    private static GraphicsPath Rounded(Rectangle bounds, int radius)
    {
        int diameter = Math.Min(Math.Min(bounds.Width, bounds.Height), radius * 2);
        var shape = new GraphicsPath();
        shape.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        shape.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        shape.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        shape.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        shape.CloseFigure();
        return shape;
    }

    private sealed class RoseButton : Button
    {
        private readonly bool primary;
        internal RoseButton(string text, bool primaryAction, Rectangle bounds)
        {
            Bounds = bounds;
            Text = text;
            primary = primaryAction;
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            DoubleBuffered = true;
            Cursor = Cursors.Hand;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Parent.BackColor);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            bool hovered = Enabled && ClientRectangle.Contains(PointToClient(Cursor.Position));
            Color top = !Enabled ? Tint : primary ? (hovered ? DeepRose : Rose) : hovered ? Tint : Color.White;
            Color bottom = Enabled && primary ? DeepRose : top;
            var bounds = new Rectangle(1, 1, Width - 3, Height - 3);
            using (var path = Rounded(bounds, Math.Max(1, Height / 4)))
            using (var brush = new LinearGradientBrush(bounds, top, bottom, LinearGradientMode.Vertical))
            using (var border = new Pen(Focused ? Rose : Outline, Focused ? 2 : 1))
            {
                e.Graphics.FillPath(brush, path);
                if (!primary || !Enabled || Focused)
                    e.Graphics.DrawPath(border, path);
            }
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, primary && Enabled ? Color.White : Quiet,
                TextCentered | TextFormatFlags.HorizontalCenter);
            if (Focused)
                using (var ring = Rounded(Rectangle.Inflate(bounds, -4, -4), Math.Max(1, Height / 4 - 3)))
                using (var focus = new Pen(primary && Enabled ? Color.FromArgb(196, Color.White) : Rose, 1.3f))
                    e.Graphics.DrawPath(focus, ring);
        }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); Invalidate(); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); Invalidate(); }
    }

    private sealed class BrandPanel : Panel
    {
        private readonly Bitmap brand;

        internal BrandPanel()
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("oOo.BrandMark"))
            using (Image source = Image.FromStream(stream))
                brand = new Bitmap(source);
            DoubleBuffered = true;
            BackColor = Paper;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var graphics = e.Graphics;
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            var original = graphics.Save();
            graphics.ScaleTransform(Width / 234f, Height / 442f);
            var bounds = new Rectangle(1, 1, 232, 440);
            using (var shape = Rounded(bounds, 24))
            using (var wash = new LinearGradientBrush(bounds, Color.FromArgb(255, 249, 252), Color.FromArgb(231, 187, 212), 62f))
            using (var edge = new Pen(Outline))
            {
                graphics.FillPath(wash, shape);
                var clip = graphics.Save();
                graphics.SetClip(shape);
                DrawGlow(graphics, new Rectangle(-160, -103, 403, 355), Color.FromArgb(243, 255, 255, 255));
                DrawGlow(graphics, new Rectangle(37, 210, 309, 324), Color.FromArgb(108, 165, 68, 118));
                using (var rim = new Pen(Color.FromArgb(120, 255, 255, 255), 1.25f))
                {
                    graphics.DrawEllipse(rim, -105, 63, 389, 389);
                    graphics.DrawEllipse(rim, -145, 94, 389, 389);
                }
                DrawGlass(graphics, new Rectangle(30, 108, 131, 175), -14);
                DrawGlass(graphics, new Rectangle(76, 174, 130, 160), 13);
                DrawGlass(graphics, new Rectangle(67, 164, 102, 102), -4);
                graphics.DrawImage(brand, new Rectangle(81, 178, 74, 74));
                graphics.Restore(clip);
                graphics.DrawPath(edge, shape);
            }
            graphics.Restore(original);
        }

        private static void DrawGlow(Graphics graphics, Rectangle area, Color color)
        {
            using (var shape = new GraphicsPath())
            {
                shape.AddEllipse(area);
                using (var blend = new PathGradientBrush(shape))
                {
                    blend.CenterColor = color;
                    blend.SurroundColors = new[] { Color.FromArgb(0, color) };
                    graphics.FillPath(blend, shape);
                }
            }
        }

        private static void DrawGlass(Graphics graphics, Rectangle card, float angle)
        {
            var transform = graphics.Save();
            graphics.TranslateTransform(card.X + card.Width / 2f, card.Y + card.Height / 2f);
            graphics.RotateTransform(angle);
            var bounds = new Rectangle(-card.Width / 2, -card.Height / 2, card.Width, card.Height);
            var lower = bounds;
            lower.Offset(2, 8);
            using (var shadow = Rounded(lower, 23))
            using (var shade = new SolidBrush(Color.FromArgb(22, 121, 44, 88)))
                graphics.FillPath(shade, shadow);
            using (var shape = Rounded(bounds, 23))
            using (var wash = new LinearGradientBrush(bounds, Color.FromArgb(219, 255, 255, 255), Color.FromArgb(112, 255, 238, 248), 110f))
            using (var bevel = new Pen(Color.FromArgb(229, 255, 255, 255), 1.6f))
            {
                graphics.FillPath(wash, shape);
                graphics.DrawPath(bevel, shape);
            }
            graphics.Restore(transform);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) brand.Dispose();
            base.Dispose(disposing);
        }
    }

    private sealed class Surface : Panel
    {
        private readonly Color fill;

        internal Surface(Rectangle bounds, Color color)
        {
            Bounds = bounds;
            fill = color;
            BackColor = Paper;
            DoubleBuffered = true;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var shape = Rounded(new Rectangle(0, 0, Width - 1, Height - 1), Height / 4))
            using (var body = new SolidBrush(fill))
            using (var border = new Pen(ContainsFocus ? Rose : Outline))
            {
                e.Graphics.FillPath(body, shape);
                e.Graphics.DrawPath(border, shape);
            }
        }

        protected override void OnEnter(EventArgs e) { base.OnEnter(e); Invalidate(); }
        protected override void OnLeave(EventArgs e) { base.OnLeave(e); Invalidate(); }
    }

    private sealed class RoseCheckBox : CheckBox
    {
        internal RoseCheckBox(string text, Rectangle bounds)
        {
            Text = text;
            Bounds = bounds;
            BackColor = Tint;
            DoubleBuffered = true;
            Cursor = Cursors.Hand;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var graphics = e.Graphics;
            graphics.Clear(BackColor);
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            int size = Height / 2 + 2;
            var box = new Rectangle(2, (Height - size) / 2, size, size);
            Color fill = Checked && Enabled ? Rose : Color.White;
            using (var shape = Rounded(box, Math.Max(3, size / 4)))
            using (var brush = new SolidBrush(fill))
            using (var border = new Pen(Checked && Enabled ? Rose : Outline))
            {
                graphics.FillPath(brush, shape);
                graphics.DrawPath(border, shape);
            }
            if (Checked)
            {
                using (var check = new Pen(Enabled ? Color.White : Quiet, Math.Max(1.5f, size / 9f)))
                {
                    check.StartCap = check.EndCap = LineCap.Round;
                    check.LineJoin = LineJoin.Round;
                    graphics.DrawLines(check, new[] {
                        new PointF(box.X + size * .24f, box.Y + size * .51f),
                        new PointF(box.X + size * .43f, box.Y + size * .69f),
                        new PointF(box.X + size * .76f, box.Y + size * .32f)
                    });
                }
            }
            var label = new Rectangle(box.Right + 10, 0, Width - box.Right - 14, Height);
            TextRenderer.DrawText(graphics, Text, Font, label, Enabled ? Ink : Quiet, TextCentered | TextFormatFlags.EndEllipsis);
            if (Focused)
                ControlPaint.DrawFocusRectangle(graphics, new Rectangle(0, 0, Width - 1, Height - 1), Rose, BackColor);
        }
    }

    private sealed class InstallationProgress : Control
    {
        private readonly Timer timer;

        internal InstallationProgress(Rectangle bounds)
        {
            Bounds = bounds;
            AccessibleName = "正在安装";
            AccessibleRole = AccessibleRole.ProgressBar;
            DoubleBuffered = true;
            Visible = false;
            timer = new Timer { Interval = 35 };
            timer.Tick += (sender, args) => Invalidate();
        }

        internal void ShowProgress(bool active)
        {
            Visible = active;
            timer.Enabled = active && SystemInformation.UIEffectsEnabled;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var track = ClientRectangle;
            int beam = Width / 3;
            int x = timer.Enabled ? (Environment.TickCount & Int32.MaxValue) % 1700 * (Width + beam) / 1700 - beam : 0;
            var highlight = new Rectangle(x, 0, beam, Height);
            using (var shape = Rounded(track, Height / 2))
            using (var background = new SolidBrush(Outline))
            using (var gleam = new LinearGradientBrush(highlight, Color.FromArgb(194, 108, 151), Rose, LinearGradientMode.Horizontal))
            {
                e.Graphics.FillPath(background, shape);
                var clip = e.Graphics.Save();
                e.Graphics.SetClip(shape);
                e.Graphics.FillRectangle(gleam, highlight);
                e.Graphics.Restore(clip);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) timer.Dispose();
            base.Dispose(disposing);
        }
    }

    private sealed class SetupWindow : Form
    {
        private readonly Label title;
        private readonly Label description;
        private readonly Label status;
        private readonly TextBox location;
        private readonly CheckBox desktop;
        private readonly CheckBox launch;
        private readonly InstallationProgress progress;
        private readonly Button browse;
        private readonly Button next;
        private readonly Button cancel;
        private bool busy;
        private string installed;

        internal SetupWindow()
        {
            Text = "oOo 安装向导";
            Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            AutoScaleDimensions = new SizeF(96f, 96f);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(800, 474);
            BackColor = Paper;
            ForeColor = Ink;
            Font = new Font("Microsoft YaHei UI", 10);

            var artwork = new BrandPanel { Bounds = new Rectangle(16, 16, 234, 442) };
            var version = new Label {
                Text = StandaloneOoo.Version + "  ·  Windows x64", Font = new Font(Font.FontFamily, 9.5f),
                ForeColor = Rose, AutoSize = true, Location = new Point(282, 32)
            };
            title = new Label {
                Text = "安装 oOo", Font = new Font(Font.FontFamily, 29, FontStyle.Bold),
                AutoSize = true, Location = new Point(279, 58)
            };
            description = new Label {
                Text = "选择安装位置和启动选项。", ForeColor = Quiet, AutoSize = true, Location = new Point(282, 117)
            };
            var pathLabel = new Label {
                Text = "安装目录", Font = new Font(Font, FontStyle.Bold), AutoSize = true, Location = new Point(282, 154)
            };
            var pathBorder = new Surface(new Rectangle(282, 181, 368, 46), Color.White) { TabIndex = 0 };
            location = new TextBox {
                Text = OooInstallState.DefaultDirectory(), Location = new Point(14, 12), Width = 339,
                AccessibleName = "安装目录", ForeColor = Ink, BorderStyle = BorderStyle.None, BackColor = Color.White
            };
            pathBorder.Controls.Add(location);
            browse = new RoseButton("浏览…", false, new Rectangle(660, 181, 104, 46)) { TabIndex = 1 };
            browse.Click += ChooseDirectory;
            var options = new Surface(new Rectangle(282, 248, 482, 54), Tint) { TabIndex = 2 };
            desktop = new RoseCheckBox("创建桌面快捷方式", new Rectangle(14, 12, 220, 30)) { TabIndex = 0 };
            launch = new RoseCheckBox("安装后启动 oOo", new Rectangle(250, 12, 216, 30)) { Checked = true, TabIndex = 1 };
            options.Controls.AddRange(new Control[] { desktop, launch });
            status = new Label {
                Text = "为当前 Windows 用户安装。", ForeColor = Quiet,
                Size = new Size(482, 52), Location = new Point(282, 322), AutoEllipsis = true
            };
            progress = new InstallationProgress(new Rectangle(282, 387, 482, 7));
            var divider = new Panel { Bounds = new Rectangle(282, 406, 482, 1), BackColor = Outline };
            cancel = new RoseButton("取消", false, new Rectangle(536, 421, 92, 39)) { TabIndex = 3 };
            cancel.Click += (sender, args) => Close();
            next = new RoseButton("安装", true, new Rectangle(640, 421, 124, 39)) { TabIndex = 4 };
            next.Click += InstallOrFinish;
            launch.CheckedChanged += (sender, args) => { if (installed != null) next.Text = launch.Checked ? "打开 oOo" : "完成"; };
            Controls.AddRange(new Control[] { artwork, version, title, description, pathLabel, pathBorder, browse, options, status, progress, divider, cancel, next });
            AcceptButton = next;
            CancelButton = cancel;
            ActiveControl = next;
            FormClosing += (sender, args) => { if (busy) args.Cancel = true; };
        }

        private void ShowStatus(string message, bool error = false)
        {
            status.ForeColor = error ? DeepRose : Quiet;
            status.Text = message;
        }

        private void ChooseDirectory(object sender, EventArgs args)
        {
            using (var dialog = new FolderBrowserDialog { Description = "选择 oOo 的安装目录", ShowNewFolderButton = true })
            {
                if (Directory.Exists(location.Text))
                    dialog.SelectedPath = location.Text;
                if (dialog.ShowDialog(this) != DialogResult.OK)
                    return;
                try
                {
                    string path = dialog.SelectedPath;
                    if (Directory.EnumerateFileSystemEntries(path).Any() && !OooInstallState.OwnsDirectory(path))
                        path = Path.Combine(path, OooInstallState.SamePath(Path.GetFileName(path), "oOo") ? StandaloneOoo.Version : "oOo");
                    location.Text = ValidateInstallDirectory(path, OooInstallState.Manifest());
                    ShowStatus("为当前 Windows 用户安装。");
                }
                catch (Exception error) { ShowStatus(error.Message, true); }
            }
        }

        private async void InstallOrFinish(object sender, EventArgs args)
        {
            if (installed != null)
            {
                if (launch.Checked)
                {
                    string app = Path.Combine(installed, OooInstallState.AppFile);
                    try
                    {
                        if (OooInstallState.IsAppRunning(app, false))
                        {
                            ShowStatus("旧版 oOo 正在运行。退出后可从开始菜单启动新版。");
                            launch.Checked = false;
                            return;
                        }
                        using (Process.Start(new ProcessStartInfo(app) { WorkingDirectory = installed })) { }
                    }
                    catch (Exception error)
                    {
                        ShowStatus("安装已完成，暂时无法启动 oOo。\r\n" + error.Message, true);
                        launch.Checked = false;
                        return;
                    }
                }
                Close();
                return;
            }

            string target;
            try { target = ValidateInstallDirectory(location.Text, OooInstallState.Manifest()); }
            catch (Exception error) { ShowStatus(error.Message, true); return; }
            location.Text = target;
            busy = true;
            next.Enabled = cancel.Enabled = desktop.Enabled = browse.Enabled = location.Enabled = false;
            bool createDesktopShortcut = desktop.Checked;
            title.Text = "正在安装";
            ShowStatus("正在校验并安装程序文件…");
            progress.ShowProgress(true);
            try
            {
                installed = await Task.Run(() => {
                    string path = InstallFiles(target);
                    OooInstallState.Register(path, createDesktopShortcut);
                    return path;
                });
                title.Text = "安装完成";
                description.Text = "可以从开始菜单打开 oOo。";
                ShowStatus("程序文件已保存到所选目录。");
                next.Text = launch.Checked ? "打开 oOo" : "完成";
                cancel.Visible = false;
            }
            catch (Exception error)
            {
                title.Text = "安装 oOo";
                ShowStatus("安装未完成。\r\n" + error.Message, true);
                cancel.Enabled = desktop.Enabled = browse.Enabled = location.Enabled = true;
            }
            finally
            {
                busy = false;
                next.Enabled = true;
                progress.ShowProgress(false);
            }
        }
    }
}

internal static class OooUninstall
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            bool worker = args.Length == 3 && args[0] == "--remove";
            int processId = 0;
            if (args.Length != 0 && (!worker || !Int32.TryParse(args[1], out processId)))
                return 2;
            string currentFolder = Path.GetDirectoryName(Application.ExecutablePath);
            if (worker)
            {
                string tempRoot = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar);
                StandaloneOoo.RequirePlainPath(Application.ExecutablePath);
                if (!OooInstallState.SamePath(Path.GetDirectoryName(currentFolder), tempRoot)
                    || !Path.GetFileName(currentFolder).StartsWith(StandaloneOoo.StagePrefix, StringComparison.Ordinal))
                    return 2;
            }
            string installed = OooInstallState.NormalizeDirectory(worker ? args[2] : currentFolder);
            string registry = OooInstallState.RegistryPath(installed);
            using (var key = Registry.CurrentUser.OpenSubKey(registry))
                if (key == null || !OooInstallState.SamePath((string)key.GetValue("InstallLocation"), installed)
                    || !String.Equals((string)key.GetValue("PackageHash"), StandaloneOoo.ZipHash, StringComparison.Ordinal)
                    || !OooInstallState.OwnsDirectory(installed))
                    throw new IOException("未找到此版本的安装记录。");
            StandaloneOoo.RequirePlainPath(installed);
            string uninstaller = Path.Combine(installed, OooInstallState.UninstallFile);
            if (args.Length == 0)
            {
                if (!OooInstallState.SamePath(Application.ExecutablePath, uninstaller))
                    throw new IOException("请从 Windows 已安装应用中卸载此版本。");
                if (MessageBox.Show("卸载 " + OooInstallState.DisplayName + "？聊天档案和设置会保留。", "卸载 oOo",
                    MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK)
                    return 0;
                string temp = StandaloneOoo.CreateStage(Path.GetFullPath(Path.GetTempPath()));
                string removal = Path.Combine(temp, OooInstallState.UninstallFile);
                File.Copy(uninstaller, removal);
                using (var current = Process.GetCurrentProcess())
                using (Process.Start(new ProcessStartInfo(removal, "--remove " + current.Id + " \"" + installed + "\"") { WorkingDirectory = temp })) { }
                return 0;
            }

            try
            {
                using (var original = Process.GetProcessById(processId))
                    if (!original.WaitForExit(10000))
                        throw new IOException("卸载程序尚未退出，请稍后重试。");
            }
            catch (ArgumentException) { }
            var manifest = OooInstallState.Manifest();
            string app = Path.Combine(installed, OooInstallState.AppFile);
            if (OooInstallState.IsAppRunning(app, true))
                throw new IOException("请退出正在运行的此版本 oOo，再继续卸载。");
            OooInstallState.Shortcut(Environment.SpecialFolder.Programs, app, true);
            OooInstallState.Shortcut(Environment.SpecialFolder.DesktopDirectory, app, true);
            OooInstallState.RemoveFiles(installed, manifest);
            Registry.CurrentUser.DeleteSubKey(registry, false);
            MessageBox.Show("已卸载 " + OooInstallState.DisplayName + "。", "卸载 oOo", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "卸载 oOo", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
