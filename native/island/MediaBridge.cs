// Windows 10 1809+, read-only SMTC observer. No player commands or network access.
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;
using Session = Windows.Media.Control.GlobalSystemMediaTransportControlsSession;
using Manager = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager;

internal static class MediaBridge {
    static readonly AutoResetEvent Signal = new AutoResetEvent(false);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static Session bound;
    static int dirty = 1;
    static string title, artist, cover, previous;
    static long lastArtworkTry;
    static long Now() { return (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000; }

    static T Read<T>(IAsyncOperation<T> op) {
        try {
            using (var wait = new ManualResetEventSlim()) {
                op.Completed = (s,status) => { try { wait.Set(); } catch (ObjectDisposedException) {} };
                if (!wait.Wait(2600)) { op.Cancel(); throw new TimeoutException(); }
                return op.GetResults();
            }
        } finally { op.Close(); }
    }

    static void Dirty() { Interlocked.Exchange(ref dirty, 1); Signal.Set(); }
    static void Metadata(Session s, MediaPropertiesChangedEventArgs a) { Dirty(); }
    static void Player(Session s, PlaybackInfoChangedEventArgs a) { Signal.Set(); }
    static void Position(Session s, TimelinePropertiesChangedEventArgs a) { Signal.Set(); }
    static void Bind(Session s) {
        if (Object.ReferenceEquals(s, bound)) return;
        if (bound != null) {
            try { bound.MediaPropertiesChanged -= Metadata; } catch {}
            try { bound.PlaybackInfoChanged -= Player; } catch {}
            try { bound.TimelinePropertiesChanged -= Position; } catch {}
        }
        bound = s; title = artist = cover = ""; lastArtworkTry = 0;
        Interlocked.Exchange(ref dirty, 1);
        if (bound == null) return;
        bound.MediaPropertiesChanged += Metadata;
        bound.PlaybackInfoChanged += Player;
        bound.TimelinePropertiesChanged += Position;
    }

    static string PlayerName(string a) {
        a = (a ?? "").ToLowerInvariant();
        if (a.Contains("spotify")) return "Spotify";
        if (a.Contains("cloudmusic") || a.Contains("neteasemusic") || a.Contains("netease.cloud") || a.Contains("网易云音乐")) return "网易云音乐";
        if (a.Contains("qqmusic")) return "QQ音乐";
        if (a.Contains("applemusic") || a.Contains("apple.music")) return "Apple Music";
        if (a.Contains("itunes")) return "iTunes";
        if (a.Contains("kugou")) return "酷狗音乐";
        if (a.Contains("kuwo") || a.Contains("kwmusic")) return "酷我音乐";
        if (a.Contains("zunemusic") || a.Contains("wmplayer")) return "媒体播放器";
        if (a.Contains("foobar2000")) return "foobar2000";
        if (a.Contains("musicbee")) return "MusicBee";
        if (a.Contains("aimp")) return "AIMP";
        return "Windows";
    }
    static string Clean(string s) {
        var v = (s ?? "").Replace('\n',' ').Replace('\r',' ').Replace('\0',' ').Trim();
        return v.Length > 220 ? v.Substring(0,220) : v;
    }
    static string Artwork(IRandomAccessStreamReference thumbnail) {
        if (thumbnail == null) return "";
        using (var stream = Read(thumbnail.OpenReadAsync())) {
            if (stream.Size == 0 || stream.Size > 4194304) return "";
            using (var reader = new DataReader(stream)) {
                uint n = Read(reader.LoadAsync((uint)stream.Size));
                if (n == 0) return "";
                byte[] bytes = new byte[n]; reader.ReadBytes(bytes);
                using (var input = new MemoryStream(bytes))
                using (var source = Image.FromStream(input, false, false)) {
                    if (source.Width > 4096 || source.Height > 4096) return "";
                    using (var tile = new Bitmap(112,112))
                    using (var g = Graphics.FromImage(tile))
                    using (var output = new MemoryStream()) {
                        int side = Math.Min(source.Width,source.Height);
                        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                        g.DrawImage(source, new Rectangle(0,0,112,112),
                            new Rectangle((source.Width-side)/2,(source.Height-side)/2,side,side), GraphicsUnit.Pixel);
                        tile.Save(output, ImageFormat.Jpeg);
                        return Convert.ToBase64String(output.ToArray());
                    }
                }
            }
        }
    }

    static void Send(object value) {
        string line = Json.Serialize(value);
        if (line == previous) return;
        previous = line;
        Console.WriteLine(line);
    }
    static Session Choose(Manager manager) {
        var current = manager.GetCurrentSession();
        Session selected = null;
        int best = -1;
        foreach (var s in manager.GetSessions()) {
            try {
                var p = s.GetPlaybackInfo();
                bool known = PlayerName(s.SourceAppUserModelId) != "Windows";
                string type = p.PlaybackType.ToString();
                if (type == "Video" || (!known && type != "Music")) continue;
                bool playing = p.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                if (!playing && p.PlaybackStatus != GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused) continue;
                int score = (playing?16:0) + (known?4:0) + (Object.ReferenceEquals(current,s)?2:0)
                    + (PlayerName(s.SourceAppUserModelId)=="网易云音乐" ? 8 : 0);
                if (score > best) { best=score; selected=s; }
            } catch { }
        }
        return selected;
    }
    // NetEase 3.x can publish "track - artist" in its ordinary window title
    // without an SMTC session. Never infer timeline, play state, or cover here.
    static void ReadNetEaseWindow() {
        foreach (var process in Process.GetProcessesByName("cloudmusic")) {
            using (process) {
                try {
                    string caption = process.MainWindowTitle.Trim();
                    string suffix = " - 网易云音乐";
                    if (caption.EndsWith(suffix, StringComparison.Ordinal))
                        caption=caption.Substring(0,caption.Length-suffix.Length);
                    int split=caption.LastIndexOf(" - ",StringComparison.Ordinal);
                    if (split<=0 || split+3>=caption.Length) continue;
                    string track=Clean(caption.Substring(0,split));
                    string who=Clean(caption.Substring(split+3));
                    if (track.Length==0 || who.Length==0 || track=="网易云音乐" || who=="网易云音乐") continue;
                    Send(new { title=track, artist=who, player="网易云音乐", titleOnly=true });
                    return;
                } catch { }
            }
        }
        Send(null);
    }
    static void Refresh(Manager manager) {
        Bind(Choose(manager));
        if (bound == null) { ReadNetEaseWindow(); return; }
        if (Interlocked.Exchange(ref dirty,0) != 0 || String.IsNullOrEmpty(title)) {
            var media = Read(bound.TryGetMediaPropertiesAsync());
            string next = Clean(media.Title), who = Clean(media.Artist);
            if (who.Length == 0) who = Clean(media.AlbumArtist);
            if (title != next || artist != who) { cover = ""; lastArtworkTry=0; }
            title = next; artist = who;
            if (lastArtworkTry == 0 || (cover.Length == 0 && Now()-lastArtworkTry > 2500)) {
                lastArtworkTry = Now();
                try { cover = Artwork(media.Thumbnail); } catch { cover=""; }
            }
        }
        if (String.IsNullOrWhiteSpace(title)) { ReadNetEaseWindow(); return; }
        var info=bound.GetPlaybackInfo();
        var t=bound.GetTimelineProperties();
        var updated = (t.LastUpdatedTime.UtcDateTime.Ticks - 621355968000000000L) / 10000;
        bool playing=info.PlaybackStatus==GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
        Send(new {
            title, artist, cover, player=PlayerName(bound.SourceAppUserModelId), playing,
            rate=info.PlaybackRate.GetValueOrDefault(1.0),
            position=Math.Max(0L,(long)(t.Position-t.StartTime).TotalMilliseconds),
            duration=Math.Max(0L,(long)(t.EndTime-t.StartTime).TotalMilliseconds),
            updated
        });
    }
    [MTAThread]
    static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            Manager manager = null;
            try { manager = Read(Manager.RequestAsync()); } catch { }
            if (args.Length > 0 && args[0] == "--check") {
                Console.WriteLine(manager == null ? "Title mode" : "SMTC available, sessions: " + manager.GetSessions().Count);
                return 0;
            }
            var input = new Thread(() => { try { while (Console.ReadLine()!=null) {} } finally { Environment.Exit(0); } });
            input.IsBackground = true; input.Start();
            if (manager != null) {
                manager.CurrentSessionChanged += (s,e) => Dirty();
                manager.SessionsChanged += (s,e) => Dirty();
            }
            for (;;) {
                bool error=false;
                try { if (manager != null) Refresh(manager); else ReadNetEaseWindow(); }
                catch { Bind(null); Send(null); error=true; }
                // Coalesce timeline bursts. The slow wake only covers missing player events.
                if (Signal.WaitOne(error ? 3000 : bound == null ? 3000 : 5500)) {
                    Thread.Sleep(140);
                    Signal.Reset();
                } else if (bound != null) Interlocked.Exchange(ref dirty,1);
            }
        } catch { return 2; }
    }
}
