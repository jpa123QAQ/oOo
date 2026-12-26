import { BrowserWindow, desktopCapturer, ipcMain, screen } from "electron";
import { join } from "path";
import type { IslandProgress, IslandSong } from "../../shared/island";
import { ConfigService } from "../services/config";

// 通知交付分流：Windows 走特制液态玻璃通知窗口；
// Linux / macOS 走系统通知中心（systemNotificationService）
const isLinux = process.platform === "linux";
const isMac = process.platform === "darwin";
const usesSystemNotifications = isLinux || isMac;

// 原生液态玻璃（Windows 专用）：DXGI 零拷贝采集 + D3D11 玻璃管线 + DComp 直接上屏，
// 感知滞后中位 ~6ms（Chromium 流方案 ~77ms），渲染完全不经过 Electron 进程。
// 不可用（系统过旧 / 二进制缺失）时自动回退 Chromium 桌面流管线
type NativeCapturePolicy = "all" | "dda-only" | "none";
type NativeGlassModule = typeof import("@hicccc77/electron-liquid-glass") & {
  setWindowCapturePolicy: (
    windowOrHwnd: BrowserWindow | Buffer,
    policy: NativeCapturePolicy,
  ) => boolean;
};
type NativePanelOptions = Parameters<NativeGlassModule["createPanel"]>[0] & {
  capturePolicy: NativeCapturePolicy;
};
let nativeGlass: NativeGlassModule | null = null;
if (!usesSystemNotifications) {
  try {
    const mod: NativeGlassModule = require("@hicccc77/electron-liquid-glass");
    // DDA-only 排除是可截图原生玻璃的必要能力。旧版模块没有该 API 时
    // 直接走受 WDA 保护的 Chromium 回退，不能冒险让采集流拍到通知自身。
    nativeGlass =
      mod.isSupported() && typeof mod.setWindowCapturePolicy === "function"
        ? mod
        : null;
  } catch {
    nativeGlass = null;
  }
}

let systemNotificationService:
  | typeof import("../services/systemNotificationService")
  | null = null;

// 用于处理通知点击的回调函数（系统通知平台用于导航到会话）
let onNotificationNavigate: ((payload: unknown) => void) | null = null;

export function setNotificationNavigateHandler(
  callback: (payload: unknown) => void,
) {
  onNotificationNavigate = callback;
}

let notificationWindow: BrowserWindow | null = null;
let closeTimer: NodeJS.Timeout | null = null;

// 空闲销毁：隐藏的通知窗口（含渲染进程）常驻占用 ~120MB 工作集，
// 通知稀少时不值得养着。隐藏后闲置超时即销毁，下一条通知重新冷启动
const IDLE_DESTROY_DELAY_MS = 3 * 60 * 1000;
let idleDestroyTimer: NodeJS.Timeout | null = null;

function cancelIdleDestroy() {
  if (idleDestroyTimer) {
    clearTimeout(idleDestroyTimer);
    idleDestroyTimer = null;
  }
}

function scheduleIdleDestroy() {
  cancelIdleDestroy();
  idleDestroyTimer = setTimeout(() => {
    idleDestroyTimer = null;
    // 可见期间不销毁（cancel/schedule 时序兜底）
    if (notificationWindow && !notificationWindow.isDestroyed() && notificationWindow.isVisible()) {
      scheduleIdleDestroy();
      return;
    }
    destroyNotificationWindow();
  }, IDLE_DESTROY_DELAY_MS);
  idleDestroyTimer.unref?.();
}

// 原生玻璃面板：与通知窗口一样常驻复用（创建后隐藏待命），
// 展示期跟随渲染层上报的卡片实测矩形（notification:glassRect）
let glassPanel: import("@hicccc77/electron-liquid-glass").GlassPanel | null = null;
// 面板创建时的 dpr：原生端几何常量按 dpr 换算且仅在创建时设定，
// 显示器缩放变化后必须重建面板，否则复用旧 dpr 会算错折射几何
let glassPanelDpr = 0;

function destroyGlassPanel() {
  if (glassPanel) {
    try {
      glassPanel.destroy();
    } catch {
      /* 面板已随会话销毁 */
    }
    glassPanel = null;
  }
}

// 视觉参数换算（缺省值与渲染层 GLASS_PARAMS 一致，CSS 值 → 物理像素/比例）
function toGlassParams(payload: Record<string, number | undefined>, scale: number) {
  return {
    cornerRadius: (payload.cornerRadius ?? 16) * scale,
    blurSigma: (payload.blurSigma ?? 2) * scale,
    displacementScale: payload.displacementScale ?? 70,
    aberrationIntensity: payload.aberrationIntensity ?? 1,
    saturation: (payload.saturation ?? 140) / 100,
  };
}

// 创建或复用玻璃面板并同步全部状态（不负责 show/hide）。
// 空闲预热与 glassRect 上报共用此路径：预热时占位几何 + 空亮度带，
// 首次上报会以实测值幂等覆盖
function ensureGlassPanel(
  bounds: { x: number; y: number; width: number; height: number },
  params: ReturnType<typeof toGlassParams>,
  scale: number,
  bands: Array<{ id: number; x: number; y: number; width: number; height: number }>,
) {
  if (!nativeGlass || !notificationWindow || notificationWindow.isDestroyed()) {
    return null;
  }
  if (glassPanel && glassPanelDpr !== scale) destroyGlassPanel();
  if (!glassPanel) {
    const panelOptions: NativePanelOptions = {
      ...bounds,
      ...params,
      dpr: scale,
      // 仅从本模块使用的 Desktop Duplication 输入中排除；WGC 等外部
      // 捕获仍能看到原生 DComp 玻璃面板。
      capturePolicy: "dda-only" as const,
      anchorWindow: notificationWindow,
      lumaBands: bands,
      onLuma: (bandStats) => {
        if (notificationWindow && !notificationWindow.isDestroyed()) {
          notificationWindow.webContents.send("notification:luma", bandStats);
        }
      },
    };
    glassPanel = nativeGlass.createPanel(panelOptions);
    glassPanelDpr = scale;
  } else {
    glassPanel.setBounds(bounds);
    glassPanel.setParams(params);
    glassPanel.setLumaBands(bands);
    glassPanel.anchor(notificationWindow);
  }
  return glassPanel;
}

// —— Chromium 桌面流回退管线（仅原生玻璃不可用时启用：系统过旧 / 二进制缺失）——
// 透明窗口内 backdrop-filter 采样不到桌面像素（Chromium 只能采样页面内容），
// 回退路径下折射源由渲染层用 getUserMedia 开启的实时桌面视频流提供。
// 主进程只负责预热并缓存屏幕采集源 ID：desktopCapturer.getSources 会同步
// 初始化 DirectX 采集管线（实测阻塞主线程 300ms+，不要缩略图也一样），
// 绝不能出现在通知弹出路径上，否则每条通知都会让整个应用卡一下。
// 回退模式下通知窗口使用 content protection，不会被拍进视频流造成折射回环
let cachedSourceId: string | null = null;
let sourceIdRefreshing: Promise<void> | null = null;

type NotificationSettings = ReturnType<ConfigService['getNotificationSettings']>;

function needsGlass(settings: NotificationSettings = ConfigService.getInstance().getNotificationSettings()) {
  return settings.notificationEnabled !== false && settings.glassEffectEnabled !== false && settings.notificationStyle !== 'ink' && settings.notificationStyle !== 'island';
}

function refreshDesktopSourceId(): Promise<void> {
  if (!needsGlass()) return Promise.resolve();
  if (sourceIdRefreshing) return sourceIdRefreshing;
  sourceIdRefreshing = (async () => {
    try {
      const display = screen.getPrimaryDisplay();
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      const source =
        sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
      cachedSourceId = needsGlass() ? (source?.id ?? null) : null;
    } catch (error) {
      console.warn(
        "[NotificationWindow] Failed to refresh desktop source id:",
        error,
      );
    } finally {
      sourceIdRefreshing = null;
    }
  })();
  return sourceIdRefreshing;
}

let materialWarmup: ReturnType<typeof setTimeout> | undefined;

// Re-enable the fallback when the app started with an opaque material.
// Prewarm only an ID (no thumbnails), once, after the user stops switching.
export function syncNotificationMaterial() {
  if (usesSystemNotifications) return;
  clearTimeout(materialWarmup);
  materialWarmup = undefined;
  const settings = ConfigService.getInstance().getNotificationSettings();
  syncStandby(settings);
  if (!needsGlass(settings)) {
    cachedSourceId = null;
    destroyGlassPanel();
    return;
  }
  if (nativeGlass || cachedSourceId || sourceIdRefreshing) return;
  materialWarmup = setTimeout(() => {
    materialWarmup = undefined;
    if (!nativeGlass && !cachedSourceId) void refreshDesktopSourceId();
  }, 350);
  materialWarmup.unref();
}

export function destroyNotificationWindow() {
  standbyId = null;
  clearTimeout(materialWarmup);
  materialWarmup = undefined;
  cancelIdleDestroy();
  clearTimeout(deliveryWatchdog);
  deliveryWatchdog = undefined;
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  activeNotificationData = null;
  pendingNotificationData = null;
  notificationRendererReady = false;
  lastReadyRendererSessionId = null;
  destroyGlassPanel();

  // Linux/macOS：关闭系统通知服务并清理缓存（fire-and-forget，不阻塞退出）
  if (usesSystemNotifications && systemNotificationService) {
    systemNotificationService.shutdownSystemNotificationService().catch((error) => {
      console.warn("[NotificationWindow] Failed to shutdown system notification service:", error);
    });
    systemNotificationService = null;
  }

  if (!notificationWindow || notificationWindow.isDestroyed()) {
    notificationWindow = null;
    return;
  }

  const win = notificationWindow;
  notificationWindow = null;

  try {
    win.destroy();
  } catch (error) {
    console.warn("[NotificationWindow] Failed to destroy window:", error);
  }
}

// 窗口通过 min/max 锁定尺寸，程序化调整尺寸前需要同步放宽限制。
// 尺寸未变化时直接跳过：可见状态下重复 setSize 会让 DWM
// 短暂拉伸旧帧缓冲，在通知周围闪出一圈"幽灵轮廓"
function applyWindowSize(win: BrowserWindow, width: number, height: number) {
  const [currentWidth, currentHeight] = win.getSize();
  if (currentWidth === width && currentHeight === height) return;
  win.setMinimumSize(width, height);
  win.setMaximumSize(width, height);
  win.setSize(width, height);
}

export function createNotificationWindow() {
  if (notificationWindow && !notificationWindow.isDestroyed()) {
    return notificationWindow;
  }

  const isDev = !!process.env.VITE_DEV_SERVER_URL;
  const iconPath = isDev
    ? join(__dirname, "../../public/ooo.ico")
    : join(process.resourcesPath, "ooo.ico");

  console.log("[NotificationWindow] Creating window...");
  const width = 344;
  const height = 114;

  // Update default creation size
  notificationWindow = new BrowserWindow({
    width: width,
    height: height,
    type: "toolbar", // 辅助置顶（仅 Windows 走此窗口）
    frame: false,
    // 无边框透明窗口：不会出现 DWM 材质窗口的系统描边，
    // 玻璃底下的"桌面"由原生面板或渲染层的实时桌面视频流提供
    transparent: true,
    hasShadow: false, // 卡片投影由 CSS 提供
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false, // 不抢占焦点
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, "preload.js"), // FIX: Use correct relative path (same dir in dist)
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      // devTools: true // Enable DevTools
    },
  });

  if (nativeGlass) {
    // 原生玻璃内部只使用 DXGI Desktop Duplication。仅从 DDA 排除宿主
    // HWND 可阻断自采集回环，同时保留 WGC 等外部截图/录屏可见性。
    let capturePolicyApplied = false;
    try {
      capturePolicyApplied = nativeGlass.setWindowCapturePolicy(
        notificationWindow,
        "dda-only",
      );
    } catch (error) {
      console.warn(
        "[NotificationWindow] Failed to apply DDA-only capture policy:",
        error,
      );
    }

    if (!capturePolicyApplied) {
      // 策略不可用时必须整体降级：Chromium 回退的具体采集后端不固定，
      // 继续使用 DDA-only 会在 WGC/GDI 路径重新拍到自身形成反馈。
      nativeGlass = null;
      notificationWindow.setContentProtection(true);
    }
  } else {
    // Chromium 桌面流回退仍需全捕获保护，避免视频流递归采到通知窗口。
    notificationWindow.setContentProtection(true);
  }

  applyWindowSize(notificationWindow, width, height);

  // notificationWindow.webContents.openDevTools({ mode: 'detach' }) // DEBUG: Force Open DevTools
  notificationWindow.setIgnoreMouseEvents(true, { forward: true }); // 初始点击穿透

  // 处理鼠标事件 (如果需要从渲染进程转发，但目前特定区域处理?)
  // 实际上，我们希望窗口可点击。
  // 我们将在显示时将忽略鼠标事件设为 false。

  const loadUrl = isDev
    ? `${new URL('notification.html', process.env.VITE_DEV_SERVER_URL)}#/notification-window`
    : `file://${join(__dirname, "../dist/notification.html")}#/notification-window`;

  console.log("[NotificationWindow] Loading URL:", loadUrl);
  const win = notificationWindow;
  notificationRendererReady = false;
  lastReadyRendererSessionId = null;
  win.webContents.on("did-start-loading", () => {
    if (notificationWindow !== win) return;
    notificationRendererReady = false;
    lastReadyRendererSessionId = null;
  });
  void win.loadURL(loadUrl).catch(error => {
    console.warn("[NotificationWindow] Failed to load notification page:", error);
    recoverNotification(win);
  });
  win.webContents.on("render-process-gone", () => recoverNotification(win));

  // Chromium 会按 file:// 域持久化页面缩放（主窗口与通知窗口同域）：
  // 任何来源的缩放残留都会让通知按错误的逻辑尺寸排版，这里强制钉回 1
  notificationWindow.webContents.on("did-finish-load", () => {
    if (!win.isDestroyed()) win.webContents.setZoomFactor(1);
  });

  notificationWindow.on("closed", () => {
    if (notificationWindow !== win) return;
    standbyId = null;
    clearTimeout(deliveryWatchdog);
    deliveryWatchdog = undefined;
    notificationWindow = null;
    notificationRendererReady = false;
    lastReadyRendererSessionId = null;
    activeNotificationData = null;
    pendingNotificationData = null;
    destroyGlassPanel();
  });

  return notificationWindow;
}

export async function showNotification(data: any, retried = false) {
  // 先检查配置
  const config = ConfigService.getInstance();
  const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
  const channel = typeof data.channel === "string" ? data.channel : "";
  const isAiInsightNotification = channel === "ai-insight";
  if (channel === "wechat-message" && !config.isUnlocked()) return;

  const settings = config.getNotificationSettings();
  if (isAiInsightNotification) {
    const enabled = settings.aiInsightNotificationEnabled;
    if (enabled === false) return; // 默认为 true
  } else {
    const enabled = settings.notificationEnabled;
    if (enabled === false) return; // 默认为 true

    // 检查会话过滤
    const filterMode = settings.notificationFilterMode || "all";
    const filterList = settings.notificationFilterList || [];
    // 系统通知（如 "WeFlow 准备就绪"）不是聊天消息，不应受会话白/黑名单影响
    const isSystemNotification = sessionId.startsWith("weflow-");

    if (!isSystemNotification && filterMode !== "all") {
      const isInList = sessionId !== "" && filterList.includes(sessionId);
      if (filterMode === "whitelist" && !isInList) {
        // 白名单模式：不在列表中则不显示（空列表视为全部拦截）
        return;
      }
      if (filterMode === "blacklist" && isInList) {
        // 黑名单模式：在列表中则不显示
        return;
      }
    }
  }

  // Linux / macOS 走系统通知中心，仅 Windows 使用特制液态玻璃窗口
  if (usesSystemNotifications) {
    await showViaSystemNotification(data);
    return;
  }

  cancelIdleDestroy();
  let win = notificationWindow;
  if (!win || win.isDestroyed()) {
    win = createNotificationWindow();
  }

  if (!win) return;

  // Payloads are queued until React has installed its listener. Electron's
  // ready-to-show can occur before that listener or before a hidden reload.
  showAndSend(win, data, retried, settings);
}

// 经系统通知中心显示（Linux / macOS）
async function showViaSystemNotification(data: any) {
  if (!systemNotificationService) {
    try {
      systemNotificationService =
        await import("../services/systemNotificationService");
    } catch (error) {
      console.error(
        "[NotificationWindow] Failed to load system notification service:",
        error,
      );
      return;
    }
  }

  systemNotificationService.showSystemNotification({
    title: data.title,
    content: data.content,
    avatarUrl: data.avatarUrl,
    sessionId: data.sessionId,
    channel: data.channel,
    insightRecordId: data.insightRecordId,
    targetRoute: data.targetRoute,
    expireTimeout: 5000,
  });
}

type NotificationDeliveryPayload = Record<string, any> & {
  deliveryId: string;
};

// active 表示当前仍处于展示生命周期内的通知；close 时立即清空。
// pending 只覆盖 IPC 投递到 renderer 的短暂窗口，renderer ACK 后立即清空。
// 二者分离后既能在可见窗口热重载时恢复当前通知，也不会复活已经关闭的旧通知。
let activeNotificationData: NotificationDeliveryPayload | null = null;
let pendingNotificationData: NotificationDeliveryPayload | null = null;
let notificationDeliverySequence = 0;
let lastReadyRendererSessionId: string | null = null;
let notificationRendererReady = false;
let deliveryWatchdog: NodeJS.Timeout | undefined;
let deliveryRetried = false;
let standbyId: string | null = null;
let recoveryAt = 0;
const exportJobs = new Map<symbol, IslandProgress>();
let islandSong: IslandSong | null = null;

export function updateIslandSong(song: IslandSong | null) {
  if (song === islandSong) return;
  islandSong = song;
  if (standbyId && notificationWindow && notificationRendererReady) sendStandby(notificationWindow);
}

// Only aggregate counters pass this boundary. Never forward the worker's
// current session, destination path or free-form phase label to the island.
export function updateIslandExport(job: symbol, progress: IslandProgress | null) {
  if (usesSystemNotifications) return;
  if (!progress) {
    if (!exportJobs.delete(job)) return;
  } else {
    const phase = ['preparing', 'exporting', 'exporting-media', 'exporting-voice', 'writing', 'complete']
      .includes(progress.phase) ? progress.phase : 'exporting';
    const total = Number.isSafeInteger(progress.total) ? Math.max(0, progress.total) : 0;
    const current = Number.isSafeInteger(progress.current) ? Math.min(total, Math.max(0, progress.current)) : 0;
    const prior = exportJobs.get(job);
    if (prior && prior.phase === phase && prior.total === total && prior.current === current) return;
    exportJobs.set(job, { phase, current, total });
  }
  if (standbyId && notificationWindow && notificationRendererReady) sendStandby(notificationWindow);
}

function sendStandby(win: BrowserWindow) {
  if (!standbyId || win.isDestroyed() || win.webContents.isDestroyed?.()) return;
  const progress = exportJobs.values().next().value ?? null;
  win.webContents.send("notification:standby", { id: standbyId, progress, song: islandSong });
}

function pinned(settings: NotificationSettings) {
  return settings.notificationStyle === 'island' && settings.notificationIslandPinned !== false;
}

function syncStandby(settings: NotificationSettings, reposition = false) {
  if (usesSystemNotifications || activeNotificationData || pendingNotificationData) return;
  if (!pinned(settings)) {
    if (standbyId && notificationWindow && !notificationWindow.isDestroyed()) {
      standbyId = null;
      const win = notificationWindow;
      win.hide();
      win.setIgnoreMouseEvents(true, { forward: true });
      setIslandRegion(win, true);
      if (notificationRendererReady) win.webContents.send('notification:standby', null);
      scheduleIdleDestroy();
    }
    return;
  }

  cancelIdleDestroy();
  const win = createNotificationWindow();
  if (!win || !notificationRendererReady) return;
  if (standbyId && !reposition && win.isVisible()) return;
  const area = screen.getPrimaryDisplay().workArea;
  placeNotification(win, 'island', area, 392, 182);
  standbyId = 'idle-' + nextNotificationDeliveryId();
  setIslandRegion(win, false);
  sendStandby(win);
  win.setIgnoreMouseEvents(false);
  if (!win.isVisible()) {
    win.showInactive();
    win.setAlwaysOnTop(true, 'screen-saver');
  }
}


function recoverNotification(win: BrowserWindow) {
  if (win !== notificationWindow) return;
  const pending = pendingNotificationData;
  const restoreIdle = Boolean(standbyId || activeNotificationData?.island);
  const retried = deliveryRetried;
  destroyNotificationWindow();
  if (pending && !retried) {
    void showNotification(pending, true).catch(() => console.warn("[NotificationWindow] Failed to restore notification window"));
  } else if (restoreIdle && Date.now() - recoveryAt > 5000) {
    recoveryAt = Date.now();
    syncStandby(ConfigService.getInstance().getNotificationSettings());
  }
}

function waitForNotificationAck(win: BrowserWindow) {
  // Bound a whole burst, not each replacement. An unresponsive renderer
  // must recover even if more notifications arrive before the deadline.
  if (deliveryWatchdog) return;
  deliveryWatchdog = setTimeout(() => {
    if (win === notificationWindow && pendingNotificationData) recoverNotification(win);
  }, 1600);
  deliveryWatchdog.unref?.();
}

function nextNotificationDeliveryId() {
  notificationDeliverySequence += 1;
  return `${Date.now()}-${notificationDeliverySequence}`;
}

function deliverNotification(win: BrowserWindow, payload: NotificationDeliveryPayload) {
  if (win !== notificationWindow || win.isDestroyed() || !notificationRendererReady) return;
  pendingNotificationData = payload;
  waitForNotificationAck(win);
  win.webContents.send("notification:show", payload);
  win.setIgnoreMouseEvents(false);
  if (!win.isVisible()) {
    win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
  }
}

function isCurrentNotificationEvent(sender: Electron.WebContents, deliveryId: unknown) {
  return Boolean(notificationWindow && !notificationWindow.isDestroyed()
    && sender === notificationWindow.webContents
    && typeof deliveryId === 'string'
    && activeNotificationData?.deliveryId === deliveryId);
}

// Keep the selected edge fixed when text wraps. A burst at the same
// position should not force DWM to reposition or resize each new card.
function placeNotification(
  win: BrowserWindow, position: string, area: Electron.Rectangle,
  width: number, height: number, current = win.getBounds()
) {
  const gap = position === "island" ? 2 : 20;
  const x = position === "top-center" || position === "island"
    ? area.x + Math.floor((area.width - width) / 2)
    : position.endsWith("left") ? area.x + gap : area.x + area.width - width - gap;
  const y = position.startsWith("bottom") ? area.y + area.height - height - gap : area.y + gap;
  if (current.width !== width || current.height !== height) {
    win.setMinimumSize(Math.min(width, current.width), Math.min(height, current.height));
    win.setMaximumSize(Math.max(width, current.width), Math.max(height, current.height));
    win.setBounds({x, y, width, height});
    win.setMinimumSize(width, height);
    win.setMaximumSize(width, height);
  } else if (x !== current.x || y !== current.y) {
    win.setPosition(x, y);
  }
  return {x, y};
}

// Keep native bounds steady through the spring. A compact island must not
// intercept clicks in the empty area reserved for the expanded controls.
function setIslandRegion(win: BrowserWindow, expanded: boolean) {
  try {
    win.setShape(expanded ? [] : [{ x: 74, y: 0, width: 244, height: 67 }]);
  } catch {
    // Some compositors do not support custom window shapes.
  }
}

function showAndSend(win: BrowserWindow, data: any, retried: boolean, settings: NotificationSettings) {
  const fromStandby = !!standbyId;
  standbyId = null;
  const island = settings.notificationStyle === "island";
  const position = island ? "top-center" : settings.notificationPosition || "top-right";
  const display = screen.getPrimaryDisplay();
  const width = island ? 392 : position === "top-center" ? 280 : 344;
  const bounds = win.getBounds();
  const height = island ? 182 : bounds.width === 392 ? 114 : bounds.height;
  const {x: winX, y: winY} = placeNotification(win, island ? "island" : position, display.workArea, width, height, bounds);
  if (island) {
    glassPanel?.hide(0);
    if (!activeNotificationData?.island) setIslandRegion(win, false);
  } else if (activeNotificationData?.island || fromStandby) setIslandRegion(win, true);

  // Desktop capture is warmed separately. A cold capture may block the main
  // thread, so an uncached first popup uses its CSS surface immediately.
  const glassEnabled = needsGlass(settings);
  const payload = {
    ...data,
    deliveryId: nextNotificationDeliveryId(),
    island,
    position,
    backdrop: {
      native: glassEnabled && Boolean(nativeGlass),
      sourceId: !glassEnabled || nativeGlass ? null : cachedSourceId,
      winX,
      winY,
      width: display.size.width,
      height: display.size.height,
    },
  };
  activeNotificationData = payload;
  pendingNotificationData = payload;
  deliveryRetried = retried;

  if (notificationRendererReady) deliverNotification(win, payload);
  else waitForNotificationAck(win);

  // 自动关闭计时器通常由渲染进程管理
  // 渲染进程发送 'notification:close' 来隐藏窗口
}

// 注册通知处理
export async function registerNotificationHandlers() {
  const validStandby = (sender: Electron.WebContents, id: unknown) =>
    !!standbyId && id === standbyId && !activeNotificationData && sender === notificationWindow?.webContents;
  ipcMain.on("notification:islandExpanded", (event, id: unknown, expanded: unknown) => {
    if (!notificationWindow || typeof expanded !== 'boolean') return;
    if (validStandby(event.sender, id) || (activeNotificationData?.island && isCurrentNotificationEvent(event.sender, id))) {
      setIslandRegion(notificationWindow, expanded);
    }
  });
  ipcMain.on("notification:islandShortcut", (event, id: unknown, route: unknown) => {
    if (!validStandby(event.sender, id) || !onNotificationNavigate) return;
    if (route === '/chat' || route === '/ai' || route === '/export') onNotificationNavigate({ targetRoute: route });
  });
  ipcMain.handle("notification:appearance", () => ConfigService.getInstance().getNotificationAppearance());
  // Linux / macOS：初始化系统通知服务
  if (usesSystemNotifications) {
    try {
      const systemNotificationModule =
        await import("../services/systemNotificationService");
      systemNotificationService = systemNotificationModule;

      // 初始化服务
      await systemNotificationModule.initSystemNotificationService();

      // 注册通知点击回调（导航到会话/洞察）
      systemNotificationModule.onNotificationAction((payload: unknown) => {
        console.log(
          "[NotificationWindow] System notification clicked, payload:",
          payload,
        );
        // 如果设置了导航处理程序，则使用该处理程序；否则，回退到ipcMain方法。
        if (onNotificationNavigate) {
          onNotificationNavigate(payload);
        } else {
          // 如果尚未设置处理程序，则通过ipcMain发出事件
          // 正常流程中不应该发生这种情况，因为我们在初始化之前设置了处理程序。
          console.warn(
            "[NotificationWindow] onNotificationNavigate not set yet",
          );
        }
      });

      console.log(
        "[NotificationWindow] System notification service initialized",
      );
    } catch (error) {
      console.error(
        "[NotificationWindow] Failed to initialize system notification service:",
        error,
      );
    }
  }

  ipcMain.handle("notification:show", (_, data) => showNotification(data));

  ipcMain.handle("notification:close", (event, deliveryId: unknown) => {
    if (usesSystemNotifications) {
      // 系统通知由通知中心管理生命周期，无窗口可关
      return;
    }
    if (!isCurrentNotificationEvent(event.sender, deliveryId)) return;
    if (notificationWindow && activeNotificationData?.island) setIslandRegion(notificationWindow, true);
    activeNotificationData = null;
    pendingNotificationData = null;
    clearTimeout(deliveryWatchdog);
    deliveryWatchdog = undefined;
    // 窗口即将隐藏，玻璃面板立即消失（渲染层通常已提前发过淡出信号）
    glassPanel?.hide(0);
    const settings = ConfigService.getInstance().getNotificationSettings();
    if (pinned(settings)) {
      syncStandby(settings);
      return;
    }
    if (notificationWindow && !notificationWindow.isDestroyed()) {
      notificationWindow.hide();
      notificationWindow.setIgnoreMouseEvents(true, { forward: true });
    }
    scheduleIdleDestroy();
  });

  // —— 原生玻璃面板生命周期（仅 nativeGlass 可用时渲染层才会发这些消息）——

  // 渲染层在卡片入场动画落定后上报实测几何（窗口本地 CSS 像素）
  ipcMain.on("notification:glassRect", (event, payload) => {
    if (!isCurrentNotificationEvent(event.sender, payload?.deliveryId)) return;
    if (!needsGlass()) { glassPanel?.hide(0); return; }
    if (!nativeGlass || !notificationWindow || notificationWindow.isDestroyed()) return;
    const display = screen.getDisplayMatching(notificationWindow.getBounds());
    // 优先用渲染层实测的 devicePixelRatio（已含可能的页面缩放），显示器缩放兜底
    const scale = payload.dpr || display.scaleFactor;
    const [winX, winY] = notificationWindow.getPosition();
    const toPhysical = (rect: { x: number; y: number; width: number; height: number }) => ({
      x: Math.round(rect.x * scale),
      y: Math.round(rect.y * scale),
      width: Math.round(rect.width * scale),
      height: Math.round(rect.height * scale),
    });
    const bounds = {
      x: Math.round((winX + payload.card.x) * scale),
      y: Math.round((winY + payload.card.y) * scale),
      width: Math.round(payload.card.width * scale),
      height: Math.round(payload.card.height * scale),
    };
    // 亮度带矩形是卡片本地坐标（带 id：0=整卡 1=标题行 2=正文）
    const bands = (payload.bands ?? []).map(
      (band: { id: number; x: number; y: number; width: number; height: number }) => ({
        id: band.id,
        ...toPhysical(band),
      }),
    );

    const panel = ensureGlassPanel(bounds, toGlassParams(payload, scale), scale, bands);
    panel?.show(120);
  });

  // 渲染层退场动画开始：面板与卡片的 0.3s 渐隐同步淡出
  ipcMain.on("notification:glassHide", (event, deliveryId: unknown) => {
    if (!isCurrentNotificationEvent(event.sender, deliveryId)) return;
    glassPanel?.hide(240);
  });

  // renderer 每次文档加载生成一个 session id。React StrictMode 会重复执行 effect，
  // 相同 session 的第二次 ready 不应再次触发通知及玻璃几何上报。
  ipcMain.on("notification:ready", (event, rendererSessionId: unknown) => {
    if (usesSystemNotifications) {
      // 系统通知平台不需要通知窗口，拦截通知窗口渲染
      return;
    }
    if (
      !notificationWindow ||
      notificationWindow.isDestroyed() ||
      event.sender !== notificationWindow.webContents
    ) {
      return;
    }

    const normalizedSessionId =
      typeof rendererSessionId === "string" ? rendererSessionId : "";
    if (
      normalizedSessionId &&
      normalizedSessionId === lastReadyRendererSessionId
    ) {
      return;
    }
    lastReadyRendererSessionId = normalizedSessionId || null;
    // Startup completed. Give the first actual delivery its own ACK deadline.
    if (!notificationRendererReady) {
      clearTimeout(deliveryWatchdog);
      deliveryWatchdog = undefined;
    }
    notificationRendererReady = true;

    console.log("[NotificationWindow] Renderer ready, checking active data");
    if (activeNotificationData) deliverNotification(notificationWindow, activeNotificationData);
    else syncStandby(ConfigService.getInstance().getNotificationSettings(), true);
  });

  // ACK 只清除与当前投递 id 匹配的 pending，避免旧 renderer 的迟到 ACK
  // 清掉刚刚替换的新通知。active 保留到 close，以支持展示期间的 renderer 重载。
  ipcMain.on("notification:received", (event, deliveryId: unknown) => {
    if (
      !notificationWindow ||
      notificationWindow.isDestroyed() ||
      event.sender !== notificationWindow.webContents ||
      typeof deliveryId !== "string" ||
      pendingNotificationData?.deliveryId !== deliveryId
    ) {
      return;
    }
    pendingNotificationData = null;
    clearTimeout(deliveryWatchdog);
    deliveryWatchdog = undefined;
  });

  // 启动空闲期预热（系统通知平台不需要）：
  // - 采集源 ID：getSources 初始化采集管线会同步阻塞主线程 300ms+，放到空闲期一次性完成
  //   （原生玻璃可用时不需要 Chromium 采集源，跳过）
  // - 预创建通知窗口：首条通知免去窗口创建和渲染器冷启动
  // - 预创建原生玻璃面板（隐藏待命）：worker 线程、D3D 设备、着色器编译、
  //   DComp 窗口链全部离开首条通知的可见路径（原生端实测 ~150ms）；
  //   隐藏面板零渲染零采集，常驻开销可忽略
  if (!usesSystemNotifications) {
    setTimeout(() => {
      // A message may have arrived during startup. Never resize its live panel.
      if (activeNotificationData || pendingNotificationData) return;
      const settings = ConfigService.getInstance().getNotificationSettings();
      if (pinned(settings)) { syncStandby(settings); return; }
      if (settings.notificationEnabled === false && settings.aiInsightNotificationEnabled === false) return;
      const win = createNotificationWindow();
      if (!needsGlass(settings)) { scheduleIdleDestroy(); return; }
      // createNotificationWindow 可能因 DDA-only 策略设置失败而切到回退，
      // 因此应在窗口创建后再判断并预热 Chromium 采集源。
      if (!nativeGlass) refreshDesktopSourceId();
      if (nativeGlass && win) {
        const scale = screen.getPrimaryDisplay().scaleFactor;
        const [winX, winY] = win.getPosition();
        ensureGlassPanel(
          {
            x: Math.round(winX * scale),
            y: Math.round(winY * scale),
            width: Math.round(344 * scale),
            height: Math.round(96 * scale),
          },
          toGlassParams({}, scale),
          scale,
          [],
        );
      }
      // 预热窗口若迟迟没有通知到来，按空闲策略回收
      scheduleIdleDestroy();
    }, 300);
    const alignIsland = () => {
      if (standbyId) syncStandby(ConfigService.getInstance().getNotificationSettings(), true);
    };
    screen.on('display-metrics-changed', alignIsland);
    screen.on('display-removed', alignIsland);
    screen.on('display-added', alignIsland);
    if (!nativeGlass) {
      // 显示器增删后源 ID 可能失效，重新预热
      screen.on("display-added", () => refreshDesktopSourceId());
      screen.on("display-removed", () => refreshDesktopSourceId());
    }
  }

  // Handle resize request from renderer
  ipcMain.handle("notification:resize", (event, { height, deliveryId }) => {
    const data = activeNotificationData;
    const win = notificationWindow;
    if (usesSystemNotifications || !win || !data || data.island || !Number.isFinite(height)
        || !isCurrentNotificationEvent(event.sender, deliveryId)) return;
    const width = data.position === "top-center" ? 280 : 344;
    const {x, y} = placeNotification(win, data.position, screen.getPrimaryDisplay().workArea,
      width, Math.max(32, Math.min(300, Math.round(height))));
    data.backdrop.winX = x;
    data.backdrop.winY = y;
    return {screenX: x, screenY: y};
  });

  // 'notification-clicked' 在 main.ts 中处理 (导航)
}
