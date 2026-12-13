using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

[assembly: AssemblyTitle("oOo")]
[assembly: AssemblyProduct("oOo")]
[assembly: AssemblyDescription("oOo __VERSION__")]
[assembly: AssemblyInformationalVersion("__VERSION__")]
[assembly: AssemblyFileVersion("__FILE_VERSION__")]

internal static class StandaloneOoo
{
    internal const string Version = "__VERSION__";
    internal const string ZipHash = "__ZIP_HASH__";
    internal const string StagePrefix = ".ooo-";
    internal const string PathLengthMessage = "安装位置太长，无法完整保存程序文件。请选择较短的目录，例如 D:\\oOo。";
    private const string ZipPrefix = "oOo-" + Version + "/";

    [STAThread]
    private static int Main(string[] args)
    {
        bool verify = args.Length == 1 && args[0] == "--verify";
        if (args.Length != 0 && !verify)
            return 2;

        try
        {
            var assembly = Assembly.GetExecutingAssembly();
            using (var payload = assembly.GetManifestResourceStream("oOo.Payload"))
            using (var manifest = assembly.GetManifestResourceStream("oOo.Manifest"))
            {
                var files = ReadManifest(manifest);
                if (verify)
                {
                    string test = CreateStage(Path.GetFullPath(Path.GetTempPath()));
                    try { Extract(payload, files, test); }
                    finally { RemoveStage(test); }
                    return 0;
                }

                string appData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (String.IsNullOrEmpty(appData))
                    throw new IOException("无法找到本机应用目录。");
                string parent = Path.Combine(appData, "Programs", "oOo");
                Directory.CreateDirectory(parent);
                RequirePlainPath(parent);
                string install = Path.Combine(parent, Version + "-" + ZipHash.Substring(0, 12));
                if (!VerifyFiles(install, files))
                {
                    if (Directory.Exists(install) || File.Exists(install))
                        install += "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
                    string stage = CreateStage(parent);
                    try
                    {
                        Extract(payload, files, stage);
                        try { Directory.Move(stage, install); }
                        catch (IOException)
                        {
                            if (!VerifyFiles(install, files))
                                throw;
                        }
                    }
                    finally { RemoveStage(stage); }
                }

                var launch = new ProcessStartInfo(Path.Combine(install, "oOo.exe"));
                launch.WorkingDirectory = install;
                launch.UseShellExecute = false;
                using (var app = Process.Start(launch))
                {
                    if (app == null)
                        throw new IOException("无法启动 oOo。");
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (verify)
                Console.Error.WriteLine(error);
            else
                MessageBox.Show(error.Message, "oOo " + Version, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    internal static Dictionary<string, string> ReadManifest(Stream stream)
    {
        var files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using (var reader = new StreamReader(stream))
        {
            for (string line; (line = reader.ReadLine()) != null;)
                files.Add(line.Substring(65), line.Substring(0, 64));
        }
        if (!files.ContainsKey("oOo.exe") || !files.ContainsKey("resources/app.asar"))
            throw new InvalidDataException("程序清单不完整。");
        return files;
    }

    internal static void Extract(Stream payload, Dictionary<string, string> files, string target, IProgress<int> progress = null)
    {
        ValidateExtractionRoot(target, files);
        if (Sha256(payload) != ZipHash)
            throw new InvalidDataException("内置压缩包的 SHA-256 校验失败。");
        payload.Position = 0;
        var extracted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (var zip = new ZipArchive(payload, ZipArchiveMode.Read, true))
        {
            long total = 0, copied = 0;
            foreach (var item in zip.Entries) total += item.Length;
            int previous = -1;
            var chunk = new byte[131072];
            foreach (var entry in zip.Entries)
            {
                if (!entry.FullName.StartsWith(ZipPrefix, StringComparison.Ordinal))
                    throw new InvalidDataException("内置压缩包包含异常路径。");
                string name = entry.FullName.Substring(ZipPrefix.Length);
                if (entry.FullName.EndsWith("/", StringComparison.Ordinal))
                    continue;
                if (!files.ContainsKey(name) || !extracted.Add(name))
                    throw new InvalidDataException("内置压缩包与文件清单不一致。");

                string output = SafePath(target, name);
                Directory.CreateDirectory(Path.GetDirectoryName(output));
                using (var content = entry.Open())
                using (var file = new FileStream(output, FileMode.CreateNew, FileAccess.Write))
                {
                    int length;
                    while ((length = content.Read(chunk,0,chunk.Length)) > 0)
                    {
                        file.Write(chunk,0,length);
                        copied += length;
                        int current = (int)(100L * copied / Math.Max(1L,total));
                        if (current != previous && progress != null) progress.Report(current);
                        previous = current;
                    }
                }
            }
        }
        if (extracted.Count != files.Count || !VerifyFiles(target, files))
            throw new InvalidDataException("解包后的程序文件校验失败。");
    }

    internal static bool VerifyFiles(string root, Dictionary<string, string> files)
    {
        if (!Directory.Exists(root))
            return false;
        try
        {
            RequirePlainPath(root);
            foreach (var item in files)
            {
                string file = SafePath(root, item.Key);
                RequirePlainPath(file);
                using (var stream = File.OpenRead(file))
                    if (Sha256(stream) != item.Value)
                        return false;
            }
            return true;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    private static string Sha256(Stream stream)
    {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    internal static string SafePath(string root, string name)
    {
        foreach (string part in name.Split('/'))
            if (part.Length == 0 || part.EndsWith(".", StringComparison.Ordinal) || part.EndsWith(" ", StringComparison.Ordinal)
                || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                throw new InvalidDataException("程序文件名无效。");
        string combined = Path.Combine(root, name.Replace('/', Path.DirectorySeparatorChar));
        // This .NET Framework launcher deliberately uses ordinary Win32 paths.
        // Check both file and directory limits before normalization or any writes.
        if (combined.Length >= 260 || combined.LastIndexOf(Path.DirectorySeparatorChar) >= 248)
            throw new IOException(PathLengthMessage);
        string path;
        try { path = Path.GetFullPath(combined); }
        catch (PathTooLongException error) { throw new IOException(PathLengthMessage, error); }
        if (!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("程序文件超出目标目录。");
        return path;
    }

    internal static void ValidateExtractionRoot(string root, Dictionary<string, string> files)
    {
        foreach (string name in files.Keys)
            SafePath(root, name);
    }

    internal static void ValidateStagingParent(string parent, Dictionary<string, string> files)
    {
        // Path.GetRandomFileName always has twelve characters, including its dot.
        // Reserve the same space as CreateStage so validation and extraction agree.
        ValidateExtractionRoot(Path.Combine(parent, StagePrefix + "aaaaaaaa.aaa"), files);
    }

    internal static void RequirePlainPath(string path)
    {
        for (string part = path; !String.IsNullOrEmpty(part); part = Path.GetDirectoryName(part))
            if ((File.GetAttributes(part) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("程序目录使用了重解析点。");
    }

    internal static string CreateStage(string parent)
    {
        RequirePlainPath(parent);
        string stage;
        do { stage = Path.Combine(parent, StagePrefix + Path.GetRandomFileName()); }
        while (Directory.Exists(stage) || File.Exists(stage));
        Directory.CreateDirectory(stage);
        return stage;
    }

    internal static void RemoveStage(string stage)
    {
        if (!Directory.Exists(stage))
            return;
        RequirePlainPath(stage);
        Directory.Delete(stage, true);
    }
}
