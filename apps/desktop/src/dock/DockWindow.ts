/**
 * Desktop dock (local addition): a liquid strip of agent icons at the right screen edge, a
 * drop hanging from the top edge with the most urgent thread, and a chat window that pours out
 * of the strip. The main renderer publishes thread statuses; this module owns the windows,
 * the conversations kept on the strip, and the user's dock settings.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - dock settings load synchronously before the windows open.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off - joins the settings path with Electron's userData.
import * as NodePath from "node:path";

import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import {
  DOCK_ACTIVATE_CHANNEL,
  DOCK_ANCHORS_CHANNEL,
  DOCK_CHAT_CONTROL_CHANNEL,
  DOCK_CHAT_PINNED_CHANNEL,
  DOCK_CHAT_SHOWN_CHANNEL,
  DOCK_CHAT_THEME_CHANNEL,
  DOCK_DRAG_CHANNEL,
  DOCK_HIT_CHANNEL,
  DOCK_ITEM_MENU_CHANNEL,
  DOCK_ITEMS_CHANNEL,
  DOCK_KEPT_CHANNEL,
  KONTROLER_OPEN_CHANNEL,
  DOCK_LOOKS_CHANNEL,
  DOCK_MENU_CHANNEL,
  DOCK_NEW_CHANNEL,
  DOCK_OPEN_NEW_CHANNEL,
  DOCK_OPEN_THREAD_CHANNEL,
  DOCK_POINTER_OUT_CHANNEL,
  DOCK_PUBLISH_CHANNEL,
  DOCK_REMOVE_CHANNEL,
  DOCK_RESIZE_CHANNEL,
  DOCK_SHAPE_CHANNEL,
  NOTCH_ACTIVATE_CHANNEL,
  NOTCH_HIT_CHANNEL,
  NOTCH_ITEMS_CHANNEL,
  NOTCH_POINTER_OUT_CHANNEL,
  NOTCH_SHAPE_CHANNEL,
} from "../ipc/channels.ts";
import {
  AGENT_FACES,
  AGENT_PALETTE,
  AGENT_SHAPES,
  type AgentLook,
  DEFAULT_AGENT_LOOKS,
  resolveAgentLooks,
} from "./agentLooks.ts";
import { createKontrolerWidget } from "../kontroler/KontrolerWidget.ts";
import { buildDockDataUrl, DOCK_LAYOUT } from "./dockPage.ts";
import { buildNotchDataUrl, NOTCH_LAYOUT } from "./notchPage.ts";
import { trustRenderer } from "./trustedRenderers.ts";

const MAX_KEPT = 8;
const ACTIVE = new Set(["approval", "input", "request", "preparing", "working", "waiting"]);

const DockItem = Schema.Struct({
  environmentId: Schema.String.check(Schema.isMaxLength(256)),
  threadId: Schema.String.check(Schema.isMaxLength(256)),
  title: Schema.String.check(Schema.isMaxLength(2_000)),
  agent: Schema.String.check(Schema.isMaxLength(32)),
  agentName: Schema.String.check(Schema.isMaxLength(64)),
  usage: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: Schema.String.check(Schema.isMaxLength(32)),
        label: Schema.String.check(Schema.isMaxLength(64)),
        remaining: Schema.Number,
        resetsAt: Schema.NullOr(Schema.String.check(Schema.isMaxLength(64))),
      }),
    ),
  ),
  status: Schema.Literals([
    "approval",
    "input",
    "request",
    "preparing",
    "working",
    "waiting",
    "failed",
    "limited",
    "done",
    "idle",
  ]),
});
type DockItem = typeof DockItem.Type;
const DockPublish = Schema.Struct({
  items: Schema.Array(DockItem),
  liveEnvironmentIds: Schema.Array(Schema.String.check(Schema.isMaxLength(256))),
});
type Target = { readonly environmentId: string; readonly threadId: string };

type MotionMode = "always" | "ac" | "never";
/** What the user set on the dock, kept across restarts. */
interface DockSettings {
  offsetY: number;
  scale: number;
  notch: boolean;
  motion: MotionMode;
  chatWidth: number;
  chatHeight: number;
  /** Cut the overlay windows to their shapes, for machines where transparency renders black. */
  clip: boolean;
  /** Per-agent colour, face and shape. */
  looks: Record<string, AgentLook>;
  /** Wear the agent's colours in the main window too, not only in the chat window. */
  themeMain: boolean;
  /** Conversations on the strip, `environmentId/threadId`, oldest first. */
  kept: Array<string>;
}
const DEFAULT_SETTINGS: DockSettings = {
  offsetY: 0,
  scale: 1,
  notch: true,
  motion: "ac",
  chatWidth: 400,
  chatHeight: 600,
  clip: false,
  looks: { ...DEFAULT_AGENT_LOOKS },
  themeMain: true,
  kept: [],
};
const SCALES = [
  { label: "Małe", value: 0.8 },
  { label: "Średnie", value: 1 },
  { label: "Duże", value: 1.25 },
] as const;
const MOTIONS: ReadonlyArray<{ label: string; value: MotionMode }> = [
  { label: "Zawsze", value: "always" },
  { label: "Tylko na zasilaczu", value: "ac" },
  { label: "Nigdy", value: "never" },
];

const settingsPath = () => NodePath.join(Electron.app.getPath("userData"), "dock-settings.json");
const loadSettings = (): DockSettings => {
  try {
    const raw = JSON.parse(NodeFS.readFileSync(settingsPath(), "utf8")) as Partial<DockSettings>;
    const number = (value: unknown, fallback: number) =>
      typeof value === "number" && Number.isFinite(value) ? value : fallback;
    return {
      offsetY: number(raw.offsetY, DEFAULT_SETTINGS.offsetY),
      scale: Math.min(1.5, Math.max(0.6, number(raw.scale, DEFAULT_SETTINGS.scale))),
      notch: typeof raw.notch === "boolean" ? raw.notch : DEFAULT_SETTINGS.notch,
      motion: MOTIONS.some((option) => option.value === raw.motion)
        ? (raw.motion as MotionMode)
        : DEFAULT_SETTINGS.motion,
      chatWidth: Math.max(340, number(raw.chatWidth, DEFAULT_SETTINGS.chatWidth)),
      chatHeight: Math.max(360, number(raw.chatHeight, DEFAULT_SETTINGS.chatHeight)),
      clip: raw.clip === true,
      looks: resolveAgentLooks(raw.looks),
      themeMain: raw.themeMain !== false,
      kept: Array.isArray(raw.kept)
        ? raw.kept.filter((key): key is string => typeof key === "string").slice(-MAX_KEPT)
        : [],
    };
  } catch {
    return { ...DEFAULT_SETTINGS, looks: { ...DEFAULT_AGENT_LOOKS }, kept: [] };
  }
};

const keyOf = (target: Target) => `${target.environmentId}/${target.threadId}`;
const environmentOf = (key: string) => key.slice(0, key.indexOf("/"));
const threadOf = (key: string) => key.slice(key.indexOf("/") + 1);
const lookKey = (agent: string) => (agent in DEFAULT_AGENT_LOOKS ? agent : "other");

const isTarget = (value: unknown): value is Target => {
  if (typeof value !== "object" || value === null) return false;
  const { environmentId, threadId } = value as { environmentId?: unknown; threadId?: unknown };
  return typeof environmentId === "string" && typeof threadId === "string";
};

/** The thread a chat window shows, read from its hash route (`#/<environment>/<thread>`). */
const targetFromUrl = (url: string): Target | null => {
  const hash = url.split("#")[1] ?? "";
  const [environmentId, threadId] = (hash.split("?")[0] ?? "").split("/").filter(Boolean);
  if (!environmentId || !threadId || environmentId === "new" || environmentId === "draft") {
    return null;
  }
  return {
    environmentId: decodeURIComponent(environmentId),
    threadId: decodeURIComponent(threadId),
  };
};

export const installDock = Effect.fn("desktop.dock.install")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const overlayPreload = environment.path.join(environment.dirname, "dock-preload.cjs");
  const appUrl = getDesktopUrl(environment.isDevelopment);
  const appOrigin = new URL(appUrl).origin;

  const settings = loadSettings();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const saveSettings = () => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    // @effect-diagnostics-next-line globalTimers:off - debounces writes from Electron event callbacks.
    saveTimer = setTimeout(() => {
      saveTimer = null;
      NodeFS.promises
        .writeFile(settingsPath(), JSON.stringify(settings, null, 2))
        .catch(() => undefined);
    }, 400);
  };

  /** Latest status of every thread the publisher reported, by key. */
  let reported = new Map<string, DockItem>();
  let shown: ReadonlyArray<DockItem> = [];
  let selected: string | null = null;
  let chatTarget: string | null = null;
  let pinned = false;
  let publisherId: number | null = null;
  let dockHeight = 200;
  let anchors: Record<string, number> = {};

  let dock: Electron.BrowserWindow | null = null;
  let dockLoaded = false;
  let notch: Electron.BrowserWindow | null = null;
  let notchLoaded = false;
  let chat: Electron.BrowserWindow | null = null;
  let chatLoaded = false;

  const alive = (window: Electron.BrowserWindow | null): window is Electron.BrowserWindow =>
    window !== null && !window.isDestroyed();
  const workArea = () => Electron.screen.getPrimaryDisplay().workArea;
  const scale = () => settings.scale;
  const motion = () =>
    settings.motion === "always" ||
    (settings.motion === "ac" && !Electron.powerMonitor.isOnBatteryPower());

  /**
   * Windows with fractional display scaling round every setBounds, so re-applying a window's
   * own size makes it creep larger. Only resize when the size really changes.
   */
  const moveWindow = (window: Electron.BrowserWindow, bounds: Electron.Rectangle) => {
    const target = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    };
    const current = window.getBounds();
    if (current.width === target.width && current.height === target.height) {
      if (current.x !== target.x || current.y !== target.y) window.setPosition(target.x, target.y);
      return;
    }
    window.setBounds(target);
  };

  const dockWidth = () => DOCK_LAYOUT.windowWidth * scale();
  const dockTop = () => {
    const area = workArea();
    const margin = (DOCK_LAYOUT.pad - 8) * scale();
    const centred = area.y + (area.height - dockHeight) / 2 + settings.offsetY;
    return Math.max(area.y - margin, Math.min(area.y + area.height - dockHeight + margin, centred));
  };
  const chatBounds = () => {
    const area = workArea();
    const right = area.x + area.width - (DOCK_LAYOUT.body + DOCK_LAYOUT.neck) * scale();
    const width = Math.min(settings.chatWidth, right - area.x);
    const height = Math.min(settings.chatHeight, area.height);
    const anchor = anchors[selected ?? "new"] ?? dockHeight / scale() / 2;
    const anchorY = dockTop() + anchor * scale();
    const y = Math.max(area.y, Math.min(area.y + area.height - height, anchorY - height / 2));
    return { x: right - width, y, width, height };
  };

  const placeDock = () => {
    if (!alive(dock)) return;
    const area = workArea();
    moveWindow(dock, {
      x: area.x + area.width - dockWidth(),
      y: dockTop(),
      width: dockWidth(),
      height: dockHeight,
    });
  };
  const placeNotch = () => {
    if (!alive(notch)) return;
    const display = Electron.screen.getPrimaryDisplay().bounds;
    const width = NOTCH_LAYOUT.windowWidth * scale();
    moveWindow(notch, {
      x: display.x + (display.width - width) / 2,
      y: display.y,
      width,
      height: NOTCH_LAYOUT.windowHeight * scale(),
    });
  };
  const placeChat = () => {
    if (alive(chat)) moveWindow(chat, chatBounds());
  };
  const placeAll = () => {
    placeDock();
    placeNotch();
    placeChat();
  };

  const chatVisible = () => alive(chat) && chat.isVisible();
  let sentTheme = "";
  const sendTheme = () => {
    if (!alive(chat) || !chatLoaded) return;
    // A chat started from "+" has no dock target yet: read the thread from its route.
    const fromRoute = targetFromUrl(chat.webContents.getURL());
    const key = chatTarget ?? (fromRoute === null ? null : keyOf(fromRoute));
    const item = key === null ? undefined : reported.get(key);
    const theme = item ? { agent: item.agent, agentName: item.agentName } : null;
    const serialized = JSON.stringify(theme);
    if (serialized === sentTheme) return;
    sentTheme = serialized;
    chat.webContents.send(DOCK_CHAT_THEME_CHANNEL, theme);
  };
  const broadcast = () => {
    sendTheme();
    const on = motion();
    if (alive(dock) && dockLoaded) {
      let chatGeometry: { top: number; bottom: number } | null = null;
      if (chatVisible()) {
        const bounds = chatBounds();
        const top = dockTop();
        chatGeometry = {
          top: (bounds.y - top) / scale(),
          bottom: (bounds.y + bounds.height - top) / scale(),
        };
      }
      dock.webContents.send(DOCK_ITEMS_CHANNEL, {
        items: shown,
        selected,
        chat: chatGeometry,
        motion: on,
        looks: settings.looks,
      });
    }
    if (alive(notch) && notchLoaded) {
      const kontrolerDrop = kontroler.dropState();
      notch.webContents.send(NOTCH_ITEMS_CHANNEL, {
        items: shown,
        motion: on,
        looks: settings.looks,
        kontroler: kontrolerDrop,
      });
      const wanted = settings.notch && (shown.length > 0 || kontrolerDrop.head !== null);
      if (wanted && !notch.isVisible()) notch.showInactive();
      if (!wanted && notch.isVisible()) notch.hide();
    }
  };

  /** The main window and the chat window colour themselves from these. */
  const sendLooks = () => {
    const payload = { looks: settings.looks, themeMain: settings.themeMain };
    const targets = [publisherId === null ? null : Electron.webContents.fromId(publisherId)];
    if (alive(chat) && chatLoaded) targets.push(chat.webContents);
    for (const target of targets) target?.send(DOCK_LOOKS_CHANNEL, payload);
  };
  const setLook = (agent: string, change: Partial<AgentLook>) => {
    const base = settings.looks[agent] ?? DEFAULT_AGENT_LOOKS[agent] ?? DEFAULT_AGENT_LOOKS.other!;
    settings.looks = { ...settings.looks, [agent]: { ...base, ...change } };
    saveSettings();
    sendLooks();
    broadcast();
  };
  const swatch = (hex: string) => {
    const size = 12;
    const n = Number.parseInt(hex.slice(1), 16);
    const pixels = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      pixels[i * 4] = n & 255;
      pixels[i * 4 + 1] = (n >> 8) & 255;
      pixels[i * 4 + 2] = (n >> 16) & 255;
      pixels[i * 4 + 3] = 255;
    }
    return Electron.nativeImage.createFromBitmap(pixels, { width: size, height: size });
  };
  const lookMenu = (agent: string, agentName: string): Electron.MenuItemConstructorOptions => {
    const look = settings.looks[agent] ?? DEFAULT_AGENT_LOOKS.other!;
    return {
      label: `Wygląd: ${agentName}`,
      submenu: [
        {
          label: "Kolor",
          submenu: AGENT_PALETTE.map((option) => ({
            label: option.label,
            type: "radio" as const,
            icon: swatch(option.value),
            checked: look.color === option.value,
            click: () => setLook(agent, { color: option.value }),
          })),
        },
        {
          label: "Twarz",
          submenu: AGENT_FACES.map((option) => ({
            label: option.label,
            type: "radio" as const,
            checked: look.face === option.value,
            click: () => setLook(agent, { face: option.value }),
          })),
        },
        {
          label: "Kształt",
          submenu: AGENT_SHAPES.map((option) => ({
            label: option.label,
            type: "radio" as const,
            checked: look.shape === option.value,
            click: () => setLook(agent, { shape: option.value }),
          })),
        },
        { type: "separator" },
        {
          label: "Przywróć domyślny wygląd",
          click: () => setLook(agent, DEFAULT_AGENT_LOOKS[agent] ?? DEFAULT_AGENT_LOOKS.other!),
        },
      ],
    };
  };

  const sendKept = () => {
    if (publisherId === null) return;
    Electron.webContents.fromId(publisherId)?.send(DOCK_KEPT_CHANNEL, settings.kept);
  };

  /** Rebuilds the strip from the kept conversations, adding threads that started working. */
  const refreshKept = (liveEnvironmentIds: ReadonlySet<string> | null) => {
    const before = settings.kept.join("|");
    for (const [key, item] of reported) {
      if (!ACTIVE.has(item.status) || settings.kept.includes(key)) continue;
      // The same thread kept under another environment moves to this one.
      settings.kept = settings.kept.filter((candidate) => threadOf(candidate) !== item.threadId);
      settings.kept.push(key);
    }
    const seenThreads = new Set<string>();
    settings.kept = settings.kept.filter((key) => {
      if (seenThreads.has(threadOf(key))) return false;
      seenThreads.add(threadOf(key));
      return true;
    });
    // A kept thread missing from a loaded environment was archived or deleted.
    if (liveEnvironmentIds !== null) {
      settings.kept = settings.kept.filter(
        (key) => reported.has(key) || !liveEnvironmentIds.has(environmentOf(key)),
      );
    }
    while (settings.kept.length > MAX_KEPT) {
      const quiet = settings.kept.findIndex((key) => {
        const status = reported.get(key)?.status;
        return status === undefined || !ACTIVE.has(status);
      });
      settings.kept.splice(quiet === -1 ? 0 : quiet, 1);
    }
    shown = settings.kept.flatMap((key) => {
      const item = reported.get(key);
      return item === undefined ? [] : [item];
    });
    if (settings.kept.join("|") !== before) {
      saveSettings();
      sendKept();
    }
  };

  const keep = (key: string) => {
    if (settings.kept.includes(key)) return;
    settings.kept.push(key);
    refreshKept(null);
  };
  const unkeep = (key: string) => {
    settings.kept = settings.kept.filter((candidate) => candidate !== key);
    saveSettings();
    sendKept();
    refreshKept(null);
    if (chatTarget === key) hideChat();
    else broadcast();
  };

  const makeOverlay = (url: string, onLoad: (window: Electron.BrowserWindow) => void) => {
    const window = new Electron.BrowserWindow({
      width: 100,
      height: 100,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      ...(environment.platform === "darwin" ? { type: "panel" as const } : {}),
      webPreferences: {
        preload: overlayPreload,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.setAlwaysOnTop(true, "floating");
    // Transparent margins around the liquid shapes must not swallow clicks.
    window.setIgnoreMouseEvents(true, { forward: true });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.on("did-finish-load", () => {
      window.webContents.setZoomFactor(scale());
      onLoad(window);
    });
    void window.loadURL(url).catch(() => undefined);
    return window;
  };

  const ensureOverlays = () => {
    kontroler.ensure();
    if (!alive(dock)) {
      dockLoaded = false;
      const window = makeOverlay(buildDockDataUrl(), (loaded) => {
        dockLoaded = true;
        broadcast();
        loaded.showInactive();
      });
      window.on("closed", () => {
        if (dock === window) dock = null;
      });
      dock = window;
      placeDock();
    }
    if (!alive(notch)) {
      notchLoaded = false;
      const window = makeOverlay(buildNotchDataUrl(), () => {
        notchLoaded = true;
        broadcast();
      });
      window.on("closed", () => {
        if (notch === window) notch = null;
      });
      notch = window;
      placeNotch();
    }
  };

  const chatUrl = (target: Target | null) => {
    const route =
      target === null
        ? ""
        : `${encodeURIComponent(target.environmentId)}/${encodeURIComponent(target.threadId)}`;
    return `${appUrl}?mini=1#/${route}`;
  };

  const setPinned = (next: boolean) => {
    pinned = next;
    if (alive(chat)) chat.webContents.send(DOCK_CHAT_PINNED_CHANNEL, pinned);
  };

  function hideChat() {
    stopResize();
    if (alive(chat) && chat.isVisible()) chat.hide();
    selected = null;
    chatTarget = null;
    broadcast();
  }

  const showChat = (window: Electron.BrowserWindow) => {
    placeChat();
    window.show();
    window.focus();
    window.webContents.send(DOCK_CHAT_SHOWN_CHANNEL);
    broadcast();
  };

  const createChat = (target: Target | null) => {
    chatLoaded = false;
    const bounds = chatBounds();
    const window = new Electron.BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "T3 Code",
      webPreferences: {
        preload: environment.preloadPath,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    trustRenderer(window.webContents);
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void Electron.shell.openExternal(url).catch(() => undefined);
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== appOrigin) event.preventDefault();
    });
    window.webContents.on("did-finish-load", () => {
      chatLoaded = true;
      sentTheme = "";
      window.webContents.send(DOCK_CHAT_PINNED_CHANNEL, pinned);
      sendTheme();
      sendLooks();
    });
    window.on("blur", () => {
      if (!pinned && resize === null) hideChat();
    });
    window.on("closed", () => {
      if (chat !== window) return;
      chat = null;
      chatLoaded = false;
      selected = null;
      chatTarget = null;
      broadcast();
    });
    window.once("ready-to-show", () => showChat(window));
    chat = window;
    void window.loadURL(chatUrl(target)).catch(() => undefined);
  };

  const openChat = (target: Target | null) => {
    if (target !== null && chatVisible() && chatTarget === keyOf(target)) {
      hideChat();
      return;
    }
    selected = target === null ? null : keyOf(target);
    chatTarget = selected;
    if (target !== null) keep(keyOf(target));
    if (!alive(chat)) {
      createChat(target);
      broadcast();
      return;
    }
    if (!chatLoaded) void chat.loadURL(chatUrl(target)).catch(() => undefined);
    else if (target === null) chat.webContents.send(DOCK_OPEN_NEW_CHANNEL);
    else chat.webContents.send(DOCK_OPEN_THREAD_CHANNEL, target);
    showChat(chat);
  };

  const openInMain = (target: Target | null) =>
    runFork(
      Effect.gen(function* () {
        const main = yield* electronWindow.main;
        if (Option.isNone(main) || main.value.isDestroyed()) return;
        yield* electronWindow.reveal(main.value);
        if (target !== null) main.value.webContents.send(DOCK_OPEN_THREAD_CHANNEL, target);
      }),
    );

  const destroyAll = () => {
    kontroler.destroy();
    for (const timer of pointerWatch.values()) clearInterval(timer);
    pointerWatch.clear();
    stopDrag();
    stopResize();
    for (const window of [dock, notch, chat]) if (alive(window)) window.destroy();
    dock = null;
    notch = null;
    chat = null;
    dockLoaded = false;
    notchLoaded = false;
    chatLoaded = false;
  };

  type Follow = { timer: ReturnType<typeof setInterval>; startX: number; startY: number };
  const follow = (onMove: (dx: number, dy: number) => void, onEnd: () => void): Follow => {
    const start = Electron.screen.getCursorScreenPoint();
    // @effect-diagnostics-next-line globalDate:off - wall-clock guard for a gesture driven by Electron callbacks.
    const startedAt = Date.now();
    const gesture: Follow = {
      startX: start.x,
      startY: start.y,
      // @effect-diagnostics-next-line globalTimers:off - follows the cursor while the button is held.
      timer: setInterval(() => {
        // A lost pointer-up must not leave the gesture running.
        // @effect-diagnostics-next-line globalDate:off - same guard as above.
        if (Date.now() - startedAt > 30_000) {
          onEnd();
          return;
        }
        const point = Electron.screen.getCursorScreenPoint();
        onMove(point.x - gesture.startX, point.y - gesture.startY);
      }, 16),
    };
    return gesture;
  };

  let drag: (Follow & { startOffset: number }) | null = null;
  function stopDrag() {
    if (drag === null) return;
    clearInterval(drag.timer);
    drag = null;
    const area = workArea();
    settings.offsetY = Math.round(dockTop() - (area.y + (area.height - dockHeight) / 2));
    saveSettings();
  }
  const startDrag = () => {
    if (drag !== null) return;
    if (alive(dock)) dock.setIgnoreMouseEvents(false);
    const startOffset = settings.offsetY;
    drag = {
      ...follow((_dx, dy) => {
        settings.offsetY = startOffset + dy;
        placeDock();
        placeChat();
      }, stopDrag),
      startOffset,
    };
  };

  let resize: (Follow & { width: number; height: number }) | null = null;
  function stopResize() {
    if (resize === null) return;
    clearInterval(resize.timer);
    resize = null;
    saveSettings();
  }
  const startResize = () => {
    if (resize !== null) return;
    const width = settings.chatWidth;
    const height = settings.chatHeight;
    resize = {
      // The handle is at the bottom-left; the window stays centred on its anchor.
      ...follow((dx, dy) => {
        settings.chatWidth = Math.max(340, Math.min(1000, width - dx));
        settings.chatHeight = Math.max(360, height + dy * 2);
        placeChat();
        broadcast();
      }, stopResize),
      width,
      height,
    };
  };

  const fromDock = (event: Electron.IpcMainEvent) =>
    alive(dock) && event.sender.id === dock.webContents.id;
  const fromNotch = (event: Electron.IpcMainEvent) =>
    alive(notch) && event.sender.id === notch.webContents.id;
  const fromChat = (event: Electron.IpcMainEvent) =>
    alive(chat) && event.sender.id === chat.webContents.id;

  // Without GPU compositing Windows paints transparent windows black, so they are cut to shape.
  const gpuCompositing = () => {
    const status = (Electron.app.getGPUFeatureStatus() as { gpu_compositing?: unknown })
      .gpu_compositing;
    return typeof status !== "string" || status.startsWith("enabled");
  };
  const clipping = () => environment.platform !== "darwin" && (settings.clip || !gpuCompositing());
  const shapes = new Map<number, Array<Electron.Rectangle>>();
  const applyShape = (window: Electron.BrowserWindow | null) => {
    if (!alive(window) || environment.platform === "darwin") return;
    const rects = clipping() ? (shapes.get(window.webContents.id) ?? []) : [];
    window.setShape(rects);
  };
  const kontroler = createKontrolerWidget({
    preload: overlayPreload,
    platform: environment.platform,
    motion,
    clipping,
    onDropChange: () => broadcast(),
  });

  const onShape =
    (window: () => Electron.BrowserWindow | null) =>
    (event: Electron.IpcMainEvent, value: unknown) => {
      const target = window();
      if (!alive(target) || event.sender.id !== target.webContents.id || !Array.isArray(value)) {
        return;
      }
      const zoom = scale();
      const rects: Array<Electron.Rectangle> = [];
      for (const rect of value.slice(0, 32)) {
        if (typeof rect !== "object" || rect === null) continue;
        const { x, y, width, height } = rect as Record<string, unknown>;
        if (
          typeof x !== "number" ||
          typeof y !== "number" ||
          typeof width !== "number" ||
          typeof height !== "number" ||
          ![x, y, width, height].every(Number.isFinite)
        ) {
          continue;
        }
        rects.push({
          x: Math.floor(x * zoom),
          y: Math.floor(y * zoom),
          width: Math.ceil(width * zoom),
          height: Math.ceil(height * zoom),
        });
      }
      shapes.set(target.webContents.id, rects);
      if (clipping()) applyShape(target);
    };

  const onActivate = (event: Electron.IpcMainEvent, target: unknown) => {
    if ((fromDock(event) || fromNotch(event)) && isTarget(target)) openChat(target);
  };
  const onNew = (event: Electron.IpcMainEvent) => {
    if (fromDock(event)) openChat(null);
  };
  const onDockResize = (event: Electron.IpcMainEvent, value: unknown) => {
    if (!fromDock(event) || typeof value !== "object" || value === null) return;
    const { height } = value as { height?: unknown };
    if (typeof height !== "number" || !Number.isFinite(height)) return;
    dockHeight = Math.max(80, Math.min(1200, Math.ceil(height * scale())));
    placeDock();
    placeChat();
  };
  const onAnchors = (event: Electron.IpcMainEvent, value: unknown) => {
    if (!fromDock(event) || typeof value !== "object" || value === null) return;
    const next: Record<string, number> = {};
    for (const [key, y] of Object.entries(value as Record<string, unknown>)) {
      if (typeof y === "number" && Number.isFinite(y)) next[key] = y;
    }
    anchors = next;
    if (chatVisible() && resize === null && drag === null) placeChat();
  };
  /**
   * Forwarded mouse events stop once the pointer leaves a click-through window, so the page
   * cannot see it go. While a page holds the pointer, poll the cursor and tell it when it left.
   */
  const watchPointer = (window: Electron.BrowserWindow, channel: string) => {
    // @effect-diagnostics-next-line globalTimers:off - cheap cursor poll only while hovered.
    const timer = setInterval(() => {
      if (window.isDestroyed()) {
        clearInterval(timer);
        return;
      }
      if (drag !== null || resize !== null) return;
      const point = Electron.screen.getCursorScreenPoint();
      const bounds = window.getBounds();
      const inside =
        point.x >= bounds.x &&
        point.x < bounds.x + bounds.width &&
        point.y >= bounds.y &&
        point.y < bounds.y + bounds.height;
      if (inside) return;
      clearInterval(timer);
      window.setIgnoreMouseEvents(true, { forward: true });
      window.webContents.send(channel);
    }, 200);
    return timer;
  };
  const pointerWatch = new Map<number, ReturnType<typeof setInterval>>();
  const onHit =
    (window: () => Electron.BrowserWindow | null, channel: string) =>
    (event: Electron.IpcMainEvent, inside: unknown) => {
      const target = window();
      if (!alive(target) || event.sender.id !== target.webContents.id) return;
      if (inside !== true && target === dock && drag !== null) return;
      target.setIgnoreMouseEvents(inside !== true, { forward: true });
      const id = target.webContents.id;
      const existing = pointerWatch.get(id);
      if (existing !== undefined) clearInterval(existing);
      pointerWatch.delete(id);
      if (inside === true) pointerWatch.set(id, watchPointer(target, channel));
    };
  const onDockHit = onHit(() => dock, DOCK_POINTER_OUT_CHANNEL);
  const onNotchHit = onHit(() => notch, NOTCH_POINTER_OUT_CHANNEL);
  const onChatControl = (event: Electron.IpcMainEvent, action: unknown) => {
    if (!fromChat(event) || !alive(chat)) return;
    if (action === "pin") setPinned(true);
    else if (action === "unpin") setPinned(false);
    else if (action === "close") hideChat();
    else if (action === "resize-start") startResize();
    else if (action === "resize-end") stopResize();
    else if (action === "open-main") {
      const target = targetFromUrl(chat.webContents.getURL());
      hideChat();
      openInMain(target);
    }
  };

  const applyScale = (next: number) => {
    settings.scale = next;
    saveSettings();
    for (const window of [dock, notch]) if (alive(window)) window.webContents.setZoomFactor(next);
    placeAll();
    broadcast();
  };
  const onDockMenu = (event: Electron.IpcMainEvent) => {
    if (!fromDock(event) || !alive(dock)) return;
    Electron.Menu.buildFromTemplate([
      {
        label: "Rozmiar ikon",
        submenu: SCALES.map((option) => ({
          label: option.label,
          type: "radio" as const,
          checked: settings.scale === option.value,
          click: () => applyScale(option.value),
        })),
      },
      {
        label: "Falowanie kształtów",
        submenu: MOTIONS.map((option) => ({
          label: option.label,
          type: "radio" as const,
          checked: settings.motion === option.value,
          click: () => {
            settings.motion = option.value;
            saveSettings();
            broadcast();
          },
        })),
      },
      {
        label: "Pokazuj kroplę u góry",
        type: "checkbox",
        checked: settings.notch,
        click: () => {
          settings.notch = !settings.notch;
          saveSettings();
          broadcast();
        },
      },
      {
        label: "Kolory agenta w głównym oknie",
        type: "checkbox",
        checked: settings.themeMain,
        click: () => {
          settings.themeMain = !settings.themeMain;
          saveSettings();
          sendLooks();
        },
      },
      {
        label: "Przytnij do kształtu (gdy widać czarne tło)",
        type: "checkbox",
        checked: clipping(),
        enabled: gpuCompositing(),
        click: () => {
          settings.clip = !settings.clip;
          saveSettings();
          applyShape(dock);
          applyShape(notch);
          kontroler.refreshLook();
        },
      },
      { type: "separator" },
      { label: "Kontroler na tym komputerze…", click: () => kontroler.openSettings() },
      { type: "separator" },
      {
        label: "Przywróć położenie paska",
        click: () => {
          settings.offsetY = 0;
          saveSettings();
          placeDock();
          placeChat();
        },
      },
      {
        label: "Przywróć rozmiar okna rozmowy",
        click: () => {
          settings.chatWidth = DEFAULT_SETTINGS.chatWidth;
          settings.chatHeight = DEFAULT_SETTINGS.chatHeight;
          saveSettings();
          placeChat();
          broadcast();
        },
      },
    ]).popup({ window: dock });
  };
  const onRemove = (event: Electron.IpcMainEvent, target: unknown) => {
    if (fromDock(event) && isTarget(target)) unkeep(keyOf(target));
  };
  const onItemMenu = (event: Electron.IpcMainEvent, target: unknown) => {
    if (!fromDock(event) || !alive(dock) || !isTarget(target)) return;
    const item = reported.get(keyOf(target));
    Electron.Menu.buildFromTemplate([
      { label: "Otwórz obok paska", click: () => openChat(target) },
      { label: "Otwórz w głównym oknie T3", click: () => openInMain(target) },
      { type: "separator" },
      ...(item === undefined ? [] : [lookMenu(lookKey(item.agent), item.agentName)]),
      { type: "separator" },
      { label: "Usuń z paska", click: () => unkeep(keyOf(target)) },
    ]).popup({ window: dock });
  };
  const onDisplayChange = () => {
    placeAll();
    kontroler.refreshLook();
  };
  const onPowerChange = () => {
    broadcast();
    kontroler.refreshLook();
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: DOCK_PUBLISH_CHANNEL,
      payload: DockPublish,
      result: Schema.Void,
      handler: (next, event) =>
        Effect.sync(() => {
          // The overlays must not keep the app alive once the window that feeds them is gone.
          if (event !== undefined && publisherId !== event.sender.id) {
            const senderId = event.sender.id;
            publisherId = senderId;
            Electron.webContents.fromId(senderId)?.once("destroyed", () => {
              if (publisherId !== senderId) return;
              publisherId = null;
              destroyAll();
            });
            sendKept();
            sendLooks();
          }
          // One entry per thread: the first, most urgent report wins.
          reported = new Map();
          const reportedThreads = new Set<string>();
          for (const item of next.items) {
            if (reportedThreads.has(item.threadId)) continue;
            reportedThreads.add(item.threadId);
            reported.set(keyOf(item), item);
          }
          refreshKept(new Set(next.liveEnvironmentIds));
          ensureOverlays();
          broadcast();
        }),
    }),
  );

  const listeners: ReadonlyArray<[string, (event: Electron.IpcMainEvent, value: unknown) => void]> =
    [
      [DOCK_ACTIVATE_CHANNEL, onActivate],
      [NOTCH_ACTIVATE_CHANNEL, onActivate],
      [DOCK_NEW_CHANNEL, onNew],
      [DOCK_RESIZE_CHANNEL, onDockResize],
      [DOCK_ANCHORS_CHANNEL, onAnchors],
      [DOCK_HIT_CHANNEL, onDockHit],
      [NOTCH_HIT_CHANNEL, onNotchHit],
      [DOCK_SHAPE_CHANNEL, onShape(() => dock)],
      [NOTCH_SHAPE_CHANNEL, onShape(() => notch)],
      [
        KONTROLER_OPEN_CHANNEL,
        (event, link) => {
          if (fromNotch(event) && typeof link === "string") kontroler.openLink(link);
        },
      ],
      [DOCK_CHAT_CONTROL_CHANNEL, onChatControl],
      [
        DOCK_DRAG_CHANNEL,
        (event, phase) => {
          if (!fromDock(event)) return;
          if (phase === "start") startDrag();
          else stopDrag();
        },
      ],
      [DOCK_MENU_CHANNEL, onDockMenu],
      [DOCK_ITEM_MENU_CHANNEL, onItemMenu],
      [DOCK_REMOVE_CHANNEL, onRemove],
    ];
  for (const [channel, listener] of listeners) Electron.ipcMain.on(channel, listener);
  Electron.screen.on("display-metrics-changed", onDisplayChange);
  Electron.screen.on("display-added", onDisplayChange);
  Electron.screen.on("display-removed", onDisplayChange);
  Electron.powerMonitor.on("on-battery", onPowerChange);
  Electron.powerMonitor.on("on-ac", onPowerChange);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const [channel, listener] of listeners)
        Electron.ipcMain.removeListener(channel, listener);
      Electron.screen.removeListener("display-metrics-changed", onDisplayChange);
      Electron.screen.removeListener("display-added", onDisplayChange);
      Electron.screen.removeListener("display-removed", onDisplayChange);
      Electron.powerMonitor.removeListener("on-battery", onPowerChange);
      Electron.powerMonitor.removeListener("on-ac", onPowerChange);
      destroyAll();
    }),
  );
});
