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
        return InstallWithProgress(input, null);
    }

    private static string InstallWithProgress(string input, IProgress<int> progress)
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
                StandaloneOoo.Extract(archive, manifest, stage, progress);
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

    private static readonly Color Paper = Color.FromArgb(12,19,34);
    private static readonly Color Ink = Color.FromArgb(244,248,255);
    private static readonly Color Ice = Color.FromArgb(200,226,255);
    private static readonly Color Blue = Color.FromArgb(154,193,249);
    private static readonly Color Quiet = Color.FromArgb(174,192,216);
    private static readonly Color Outline = Color.FromArgb(54,73,101);
    private static readonly Color Tint = Color.FromArgb(21,33,55);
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

    private sealed class IceButton : Button
    {
        private readonly bool primary;
        internal IceButton(string text, bool primaryAction, Rectangle bounds)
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
            Color top = !Enabled ? Tint : primary ? (hovered ? Blue : Ice) : hovered ? Outline : Tint;
            Color bottom = Enabled && primary ? Blue : top;
            var bounds = new Rectangle(1, 1, Width - 3, Height - 3);
            using (var path = Rounded(bounds, Math.Max(1, Height / 4)))
            using (var brush = new LinearGradientBrush(bounds, top, bottom, LinearGradientMode.Vertical))
            using (var border = new Pen(Focused ? Ice : Outline, Focused ? 2 : 1))
            {
                e.Graphics.FillPath(brush, path);
                if (!primary || !Enabled || Focused)
                    e.Graphics.DrawPath(border, path);
            }
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, primary && Enabled ? Paper : Enabled ? Ink : Quiet,
                TextCentered | TextFormatFlags.HorizontalCenter);
            if (Focused && ShowFocusCues)
                using (var ring = Rounded(Rectangle.Inflate(bounds, -4, -4), Math.Max(1, Height / 4 - 3)))
                using (var focus = new Pen(primary && Enabled ? Color.FromArgb(136, Paper) : Ice, 1.3f))
                    e.Graphics.DrawPath(focus, ring);
        }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); Invalidate(); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); Invalidate(); }
    }

    // M31 photograph. Credits and source URL ship beside the executable.
    private sealed class BrandPanel : Panel
    {
        private readonly Bitmap galaxy;
        private readonly Timer clock;
        private readonly Stopwatch elapsed = new Stopwatch();
        private readonly PointF[] stars = new PointF[200];
        private bool travelling;

        internal BrandPanel()
        {
            DoubleBuffered = true;
            BackColor = Paper;
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("oOo.Andromeda"))
            using (var photo = Image.FromStream(stream))
                galaxy = new Bitmap(photo);
            var random = new Random(31);
            for (int n = 0; n < stars.Length; n++)
                stars[n] = new PointF((float)random.NextDouble()*6.283f, (float)random.NextDouble());
            clock = new Timer { Interval = 34 };
            clock.Tick += (s,e) => { if (Visible && FindForm().WindowState != FormWindowState.Minimized) Invalidate(); };
        }
        internal void Travel(bool enabled)
        {
            travelling = enabled && SystemInformation.UIEffectsEnabled;
            clock.Enabled = travelling;
            if (travelling) elapsed.Restart(); else elapsed.Reset();
            Invalidate();
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var state = g.Save();
            g.ScaleTransform(Width/300f,Height/446f);
            using(var path = Rounded(new Rectangle(0,0,300,446),22))
                g.SetClip(path);
            double seconds = elapsed.Elapsed.TotalSeconds;
            float zoom = travelling ? 1 + .65f * (float)(1 - Math.Exp(-seconds*.48)) : 1;
            g.InterpolationMode = InterpolationMode.Bilinear;
            g.DrawImage(galaxy, new RectangleF(150-430*zoom,207-279*zoom,860*zoom,558*zoom));
            using (var veil = new LinearGradientBrush(new Rectangle(0,0,300,446), Color.Transparent, Paper, 90f))
            {
                veil.InterpolationColors = new ColorBlend {
                    Positions = new []{0f,.43f,.64f,1f},
                    Colors = new []{Color.FromArgb(202,10,22,48),Color.FromArgb(24,29,46,80),Color.FromArgb(90,12,23,47),Color.FromArgb(247,7,16,35)}
                };
                g.FillRectangle(veil, 0,0,300,446);
            }
            using (var pen = new Pen(Color.White))
            {
                for(int i=0;i<stars.Length;i++)
                {
                    var p=stars[i];
                    float z=(float)((p.Y+seconds*(.16+.045*(i%5)))%1);
                    float r=11+12/(1.028f-z);
                    float tail=travelling ? 1+z*z*r*.16f : .7f;
                    float x=(float)Math.Cos(p.X), y=(float)Math.Sin(p.X);
                    pen.Width=.4f+z*(i%4)*.36f;
                    pen.Color=Color.FromArgb(35+(int)(z*189), 210,229,255);
                    g.DrawLine(pen,150+r*x,207+r*y,150+(r+tail)*x,207+(r+tail)*y);
                }
                pen.Color=Color.FromArgb(244,248,255);
                pen.Width=3.2f;
                g.DrawEllipse(pen,25,37,15,15);
                g.DrawEllipse(pen,43,28,24,24);
                g.DrawEllipse(pen,70,37,15,15);
                pen.Width=1;
                pen.Color=Color.FromArgb(114,180,204,244);
                g.DrawLine(pen,26,331,76,331);
            }
            using(var title=new Font("Microsoft YaHei UI",26,FontStyle.Bold,GraphicsUnit.Pixel))
            using(var label=new Font("Segoe UI",12,FontStyle.Regular,GraphicsUnit.Pixel))
            using(var tint=new SolidBrush(Color.FromArgb(198,218,245)))
            {
                g.DrawString("M31    /    ANDROMEDA",label,tint,24,397);
                g.DrawString("探触群星。",title,Brushes.White,22,349);
            }
            g.Restore(state);
        }
        protected override void Dispose(bool disposing)
        {
            if(disposing) { clock.Dispose(); galaxy.Dispose(); }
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
            using (var border = new Pen(ContainsFocus ? Ice : Outline))
            {
                e.Graphics.FillPath(body, shape);
                e.Graphics.DrawPath(border, shape);
            }
        }

        protected override void OnEnter(EventArgs e) { base.OnEnter(e); Invalidate(); }
        protected override void OnLeave(EventArgs e) { base.OnLeave(e); Invalidate(); }
    }

    private sealed class IceCheckBox : CheckBox
    {
        internal IceCheckBox(string text, Rectangle bounds)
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
            Color fill = Checked && Enabled ? Ice : Tint;
            using (var shape = Rounded(box, Math.Max(3, size / 4)))
            using (var brush = new SolidBrush(fill))
            using (var border = new Pen(Checked && Enabled ? Ice : Outline))
            {
                graphics.FillPath(brush, shape);
                graphics.DrawPath(border, shape);
            }
            if (Checked)
            {
                using (var check = new Pen(Enabled ? Paper : Quiet, Math.Max(1.5f, size / 9f)))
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
                ControlPaint.DrawFocusRectangle(graphics, new Rectangle(0, 0, Width - 1, Height - 1), Ice, BackColor);
        }
    }

    private sealed class InstallationProgress : Control
    {
        private int percent;
        internal InstallationProgress(Rectangle bounds)
        {
            Bounds = bounds;
            AccessibleName = "解包进度";
            AccessibleRole = AccessibleRole.ProgressBar;
            DoubleBuffered = true;
            Visible = false;
        }
        internal void SetValue(int value)
        {
            percent = Math.Max(0, Math.Min(value, 100));
            AccessibleDescription = percent + "%";
            Invalidate();
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var shape = Rounded(ClientRectangle, Height/2))
            using (var baseColor = new SolidBrush(Outline))
            using (var beam = new LinearGradientBrush(ClientRectangle, Color.FromArgb(81,132,213), Ice, 0f))
            {
                e.Graphics.FillPath(baseColor,shape);
                e.Graphics.SetClip(shape);
                e.Graphics.FillRectangle(beam,0,0,Width*percent/100,Height);
            }
        }
    }


    private sealed class SetupWindow : Form
    {
        private readonly BrandPanel artwork;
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
        private readonly Button close;

        private Button Caption(string glyph, string label, int x)
        {
            var button = new Button {
                Bounds = new Rectangle(x, 12, 38, 36), AccessibleName = label, Text = glyph,
                TabIndex = x, FlatStyle = FlatStyle.Flat, ForeColor = Quiet, BackColor = Paper,
                Font = new Font("Segoe UI", 15), Cursor = Cursors.Hand
            };
            button.FlatAppearance.BorderSize = 0;
            button.FlatAppearance.MouseOverBackColor = Tint;
            button.FlatAppearance.MouseDownBackColor = Outline;
            return button;
        }
        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (ClientSize.Width < 160 || ClientSize.Height < 120) return;
            using(var border = Rounded(ClientRectangle, Math.Max(12, ClientSize.Width / 39)))
                Region = new Region(border);
        }

        private Point press;
        private Point origin;
        private void EnableMove(Control source)
        {
            source.MouseDown += (sender,e) => {
                if(e.Button != MouseButtons.Left) return;
                press = Cursor.Position;
                origin = Location;
                source.Capture = true;
            };
            source.MouseMove += (sender,e) => {
                if (source.Capture && e.Button == MouseButtons.Left) {
                    var at = Cursor.Position;
                    Location = new Point(origin.X + at.X - press.X, origin.Y + at.Y - press.Y);
                }
            };
            source.MouseUp += (sender,e) => source.Capture = false;
        }
        private bool busy;
        private string installed;

        internal SetupWindow()
        {
            Text = "oOo 安装向导";
            Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.None;
            DoubleBuffered = true;
            MaximizeBox = false;
            AutoScaleDimensions = new SizeF(96f, 96f);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(870, 478);
            BackColor = Paper;
            ForeColor = Ink;
            Font = new Font("Microsoft YaHei UI", 10);

            var minimize = Caption("−","最小化",760);
            close = Caption("×","关闭",804);
            minimize.Click += (sender,args) => WindowState = FormWindowState.Minimized;
            close.Click += (sender,args) => Close();
            artwork = new BrandPanel { Bounds = new Rectangle(16, 16, 300, 446) };
            var version = new Label {
                Text = StandaloneOoo.Version + "  ·  Windows x64", Font = new Font(Font.FontFamily, 9.5f),
                ForeColor = Ice, AutoSize = true, Location = new Point(352, 32)
            };
            title = new Label {
                Text = "安装 oOo", Font = new Font(Font.FontFamily, 29, FontStyle.Bold),
                AutoSize = true, Location = new Point(349, 58)
            };
            description = new Label {
                Text = "为你的对话与记忆，留一处空间。", ForeColor = Quiet, AutoSize = true, Location = new Point(352, 117)
            };
            var pathLabel = new Label {
                Text = "安装目录", Font = new Font(Font, FontStyle.Bold), AutoSize = true, Location = new Point(352, 154)
            };
            var pathBorder = new Surface(new Rectangle(352, 181, 368, 46), Tint) { TabIndex = 0 };
            location = new TextBox {
                Text = OooInstallState.DefaultDirectory(), Location = new Point(14, 12), Width = 339,
                AccessibleName = "安装目录", ForeColor = Ink, BorderStyle = BorderStyle.None, BackColor = Tint
            };
            pathBorder.Controls.Add(location);
            browse = new IceButton("浏览…", false, new Rectangle(730, 181, 104, 46)) { TabIndex = 1 };
            browse.Click += ChooseDirectory;
            var options = new Surface(new Rectangle(352, 248, 482, 54), Tint) { TabIndex = 2 };
            desktop = new IceCheckBox("创建桌面快捷方式", new Rectangle(14, 12, 220, 30)) { TabIndex = 0 };
            launch = new IceCheckBox("安装后启动 oOo", new Rectangle(250, 12, 216, 30)) { Checked = true, TabIndex = 1 };
            options.Controls.AddRange(new Control[] { desktop, launch });
            status = new Label {
                Text = "仅为当前 Windows 用户安装。", ForeColor = Quiet,
                Size = new Size(482, 52), Location = new Point(352, 322), AutoEllipsis = true
            };
            progress = new InstallationProgress(new Rectangle(352, 381, 482, 5));
            
            cancel = new IceButton("取消", false, new Rectangle(576, 408, 104, 46)) { TabIndex = 3 };
            cancel.Click += (sender, args) => Close();
            next = new IceButton("开始安装", true, new Rectangle(692, 408, 142, 46)) { TabIndex = 4 };
            next.Click += InstallOrFinish;
            launch.CheckedChanged += (sender, args) => { if (installed != null) next.Text = launch.Checked ? "打开 oOo" : "完成"; };
            Controls.AddRange(new Control[] { artwork, version, title, description, pathLabel, pathBorder, browse, options, status, progress, cancel, next });
            Controls.AddRange(new Control[] { minimize, close });
            foreach (Control source in new Control[]{this,version,title,artwork,description})
                EnableMove(source);
            AcceptButton = next;
            CancelButton = cancel;
            ActiveControl = next;
            FormClosing += (sender, args) => { if (busy) args.Cancel = true; };
        }

        private void ShowStatus(string message, bool error = false)
        {
            status.ForeColor = error ? Color.FromArgb(255,170,158) : Quiet;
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
            close.Enabled = next.Enabled = cancel.Enabled = desktop.Enabled = browse.Enabled = location.Enabled = false;
            bool createDesktopShortcut = desktop.Checked;
            title.Text = "正在安装";
            ShowStatus("正在校验并安装程序文件…");
            description.Text = "正在校验内置安装包。";
            artwork.Travel(true);
            progress.SetValue(0);
            progress.Visible = true;
            var observer = new Progress<int>(percent => {
                if (!busy || IsDisposed) return;
                progress.SetValue(percent);
                description.Text = percent < 100 ? "正在解包   " + percent + "%" : "正在校验文件和设置快捷方式…";
                ShowStatus(percent < 100 ? "正在写入所选目录，请保持窗口打开。" : "正在完成安装，请稍候。");
            });
            try
            {
                installed = await Task.Run(() => {
                    string path = InstallWithProgress(target, observer);
                    OooInstallState.Register(path, createDesktopShortcut);
                    return path;
                });
                progress.SetValue(100);
                title.Text = "安装完成";
                description.Text = "可以从开始菜单打开 oOo。";
                ShowStatus("程序文件已保存到所选目录。");
                next.Text = launch.Checked ? "打开 oOo" : "完成";
                cancel.Visible = false;
            }
            catch (Exception error)
            {
                title.Text = "安装 oOo";
                description.Text = "请检查安装位置后重试。";
                ShowStatus("安装未完成。\r\n" + error.Message, true);
                cancel.Enabled = desktop.Enabled = browse.Enabled = location.Enabled = true;
            }
            finally
            {
                busy = false;
                close.Enabled = next.Enabled = true;
                artwork.Travel(false);
                progress.Visible = installed != null;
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
