/**
 * Desktop dock (local addition): agent icons at the right screen edge, a notch at the top with
 * the most urgent thread, and a compact chat window beside the strip. The main renderer
 * publishes the thread list; this module owns the three windows.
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
  DOCK_CHAT_CONTROL_CHANNEL,
  DOCK_CHAT_PINNED_CHANNEL,
  DOCK_DRAG_CHANNEL,
  DOCK_ITEMS_CHANNEL,
  DOCK_MENU_CHANNEL,
  DOCK_NEW_CHANNEL,
  DOCK_OPEN_NEW_CHANNEL,
  DOCK_OPEN_THREAD_CHANNEL,
  DOCK_PUBLISH_CHANNEL,
  DOCK_RESIZE_CHANNEL,
  NOTCH_ACTIVATE_CHANNEL,
  NOTCH_ITEMS_CHANNEL,
  NOTCH_RESIZE_CHANNEL,
} from "../ipc/channels.ts";
import { buildDockDataUrl } from "./dockPage.ts";
import { buildNotchDataUrl } from "./notchPage.ts";
import { trustRenderer } from "./trustedRenderers.ts";

const MAX_ITEMS = 12;
const STRIP_WIDTH = 62;
const CHAT_GAP = 10;

const DockItem = Schema.Struct({
  environmentId: Schema.String.check(Schema.isMaxLength(256)),
  threadId: Schema.String.check(Schema.isMaxLength(256)),
  title: Schema.String.check(Schema.isMaxLength(2_000)),
  agent: Schema.String.check(Schema.isMaxLength(32)),
  agentName: Schema.String.check(Schema.isMaxLength(64)),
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
  ]),
});
type DockItem = typeof DockItem.Type;
type Target = { readonly environmentId: string; readonly threadId: string };
type Size = { width: number; height: number };

/** What the user set on the dock: where the strip sits, how big it is, the chat size. */
interface DockSettings {
  offsetY: number;
  scale: number;
  notch: boolean;
  chatWidth: number;
  chatHeight: number;
}
const DEFAULT_SETTINGS: DockSettings = {
  offsetY: 0,
  scale: 1,
  notch: true,
  chatWidth: 400,
  chatHeight: 600,
};
const SCALES = [
  { label: "Małe", value: 0.8 },
  { label: "Średnie", value: 1 },
  { label: "Duże", value: 1.25 },
] as const;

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
      chatWidth: Math.max(340, number(raw.chatWidth, DEFAULT_SETTINGS.chatWidth)),
      chatHeight: Math.max(360, number(raw.chatHeight, DEFAULT_SETTINGS.chatHeight)),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
};

const keyOf = (target: Target) => `${target.environmentId}/${target.threadId}`;

const isTarget = (value: unknown): value is Target => {
  if (typeof value !== "object" || value === null) return false;
  const { environmentId, threadId } = value as { environmentId?: unknown; threadId?: unknown };
  return typeof environmentId === "string" && typeof threadId === "string";
};

const readSize = (value: unknown, limits: { maxWidth: number; maxHeight: number }) => {
  if (typeof value !== "object" || value === null) return null;
  const { width, height } = value as { width?: unknown; height?: unknown };
  if (typeof width !== "number" || typeof height !== "number") return null;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  return {
    width: Math.max(1, Math.min(limits.maxWidth, Math.ceil(width))),
    height: Math.max(1, Math.min(limits.maxHeight, Math.ceil(height))),
  };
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

  let items: ReadonlyArray<DockItem> = [];
  let selected: string | null = null;
  let pinned = false;
  let publisherId: number | null = null;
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
  let dockSize: Size = { width: STRIP_WIDTH, height: 60 };
  let notchSize: Size = { width: 300, height: 38 };

  let dock: Electron.BrowserWindow | null = null;
  let dockLoaded = false;
  let notch: Electron.BrowserWindow | null = null;
  let notchLoaded = false;
  let chat: Electron.BrowserWindow | null = null;
  let chatLoaded = false;

  const alive = (window: Electron.BrowserWindow | null): window is Electron.BrowserWindow =>
    window !== null && !window.isDestroyed();
  const workArea = () => Electron.screen.getPrimaryDisplay().workArea;

  const makeOverlay = (url: string, onLoad: () => void) => {
    const window = new Electron.BrowserWindow({
      width: 100,
      height: 60,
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
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.on("did-finish-load", onLoad);
    void window.loadURL(url).catch(() => undefined);
    return window;
  };

  /**
   * Windows with fractional display scaling round every setBounds, so re-applying a window's
   * own size makes it creep larger. Only resize when the size really changes.
   */
  const moveWindow = (window: Electron.BrowserWindow, bounds: Electron.Rectangle) => {
    const current = window.getBounds();
    if (current.width === bounds.width && current.height === bounds.height) {
      if (current.x !== bounds.x || current.y !== bounds.y) window.setPosition(bounds.x, bounds.y);
      return;
    }
    window.setBounds(bounds);
  };

  /** Top of the strip: centred, moved by the user's drag, kept on screen. */
  const dockTop = (height: number) => {
    const area = workArea();
    const centred = area.y + (area.height - height) / 2 + settings.offsetY;
    return Math.max(area.y, Math.min(area.y + area.height - height, centred));
  };
  const placeDock = () => {
    if (!alive(dock)) return;
    const area = workArea();
    const width = Math.min(dockSize.width, area.width);
    const height = Math.min(dockSize.height, area.height);
    moveWindow(dock, {
      x: Math.round(area.x + area.width - width),
      y: Math.round(dockTop(height)),
      width,
      height,
    });
  };
  const placeNotch = () => {
    if (!alive(notch)) return;
    const display = Electron.screen.getPrimaryDisplay().bounds;
    const width = Math.min(notchSize.width, display.width);
    moveWindow(notch, {
      x: Math.round(display.x + (display.width - width) / 2),
      y: display.y,
      width,
      height: notchSize.height,
    });
  };
  const placeChat = () => {
    if (!alive(chat)) return;
    const area = workArea();
    // The remembered size, not getSize(): reading it back drifts under display scaling.
    const currentWidth = settings.chatWidth;
    const currentHeight = settings.chatHeight;
    const width = Math.min(currentWidth, area.width - STRIP_WIDTH - CHAT_GAP);
    const height = Math.min(currentHeight, area.height);
    const center = dockTop(dockSize.height) + dockSize.height / 2;
    const y = Math.max(area.y, Math.min(area.y + area.height - height, center - height / 2));
    moveWindow(chat, {
      x: Math.round(area.x + area.width - STRIP_WIDTH - CHAT_GAP - width),
      y: Math.round(y),
      width,
      height,
    });
  };

  const broadcast = () => {
    if (alive(dock) && dockLoaded) dock.webContents.send(DOCK_ITEMS_CHANNEL, { items, selected });
    if (alive(notch) && notchLoaded) {
      notch.webContents.send(NOTCH_ITEMS_CHANNEL, { items, selected });
      const wanted = settings.notch && items.length > 0;
      if (wanted && !notch.isVisible()) notch.showInactive();
      if (!wanted && notch.isVisible()) notch.hide();
    }
  };

  const ensureOverlays = () => {
    if (!alive(dock)) {
      dockLoaded = false;
      const window = makeOverlay(buildDockDataUrl(), () => {
        dockLoaded = true;
        window.webContents.setZoomFactor(settings.scale);
        broadcast();
        window.showInactive();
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
        window.webContents.setZoomFactor(settings.scale);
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

  const hideChat = () => {
    if (alive(chat) && chat.isVisible()) chat.hide();
    selected = null;
    broadcast();
  };

  const createChat = (target: Target | null) => {
    chatLoaded = false;
    const window = new Electron.BrowserWindow({
      width: settings.chatWidth,
      height: settings.chatHeight,
      minWidth: 340,
      minHeight: 360,
      show: false,
      frame: false,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#151517",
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
      window.webContents.send(DOCK_CHAT_PINNED_CHANNEL, pinned);
    });
    window.on("resized", () => {
      const [width, height] = window.getSize();
      if (width === undefined || height === undefined) return;
      // Rounding under display scaling reports a pixel or two of change; only a real drag counts.
      if (Math.abs(width - settings.chatWidth) <= 2 && Math.abs(height - settings.chatHeight) <= 2)
        return;
      settings.chatWidth = width;
      settings.chatHeight = height;
      saveSettings();
    });
    window.on("blur", () => {
      if (!pinned) hideChat();
    });
    window.on("closed", () => {
      if (chat !== window) return;
      chat = null;
      chatLoaded = false;
      selected = null;
      broadcast();
    });
    window.once("ready-to-show", () => {
      window.show();
      window.focus();
    });
    chat = window;
    placeChat();
    void window.loadURL(chatUrl(target)).catch(() => undefined);
  };

  const openChat = (target: Target | null) => {
    if (target !== null && alive(chat) && chat.isVisible() && selected === keyOf(target)) {
      hideChat();
      return;
    }
    selected = target === null ? null : keyOf(target);
    broadcast();
    if (!alive(chat)) {
      createChat(target);
      return;
    }
    if (!chatLoaded) void chat.loadURL(chatUrl(target)).catch(() => undefined);
    else if (target === null) chat.webContents.send(DOCK_OPEN_NEW_CHANNEL);
    else chat.webContents.send(DOCK_OPEN_THREAD_CHANNEL, target);
    placeChat();
    chat.show();
    chat.focus();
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
    for (const window of [dock, notch, chat]) if (alive(window)) window.destroy();
    dock = null;
    notch = null;
    chat = null;
    dockLoaded = false;
    notchLoaded = false;
    chatLoaded = false;
  };

  const fromDock = (event: Electron.IpcMainEvent) =>
    alive(dock) && event.sender.id === dock.webContents.id;
  const fromNotch = (event: Electron.IpcMainEvent) =>
    alive(notch) && event.sender.id === notch.webContents.id;
  const fromChat = (event: Electron.IpcMainEvent) =>
    alive(chat) && event.sender.id === chat.webContents.id;

  const onActivate = (event: Electron.IpcMainEvent, target: unknown) => {
    if ((fromDock(event) || fromNotch(event)) && isTarget(target)) openChat(target);
  };
  const onNew = (event: Electron.IpcMainEvent) => {
    if (fromDock(event)) openChat(null);
  };
  const onDockResize = (event: Electron.IpcMainEvent, value: unknown) => {
    if (!fromDock(event)) return;
    const next = readSize(value, { maxWidth: 340, maxHeight: 900 });
    if (next === null) return;
    dockSize = {
      width: Math.ceil(next.width * settings.scale),
      height: Math.ceil(next.height * settings.scale),
    };
    placeDock();
  };
  const onNotchResize = (event: Electron.IpcMainEvent, value: unknown) => {
    if (!fromNotch(event)) return;
    const next = readSize(value, { maxWidth: 480, maxHeight: 600 });
    if (next === null) return;
    notchSize = {
      width: Math.ceil(next.width * settings.scale),
      height: Math.ceil(next.height * settings.scale),
    };
    placeNotch();
  };
  const onChatControl = (event: Electron.IpcMainEvent, action: unknown) => {
    if (!fromChat(event) || !alive(chat)) return;
    if (action === "pin") setPinned(true);
    else if (action === "unpin") setPinned(false);
    else if (action === "close") hideChat();
    else if (action === "open-main") {
      const target = targetFromUrl(chat.webContents.getURL());
      hideChat();
      openInMain(target);
    }
  };
  // Dragging the grip: follow the cursor until the page reports the button released.
  let drag: { timer: ReturnType<typeof setInterval>; startY: number; startOffset: number } | null =
    null;
  const stopDrag = () => {
    if (drag === null) return;
    clearInterval(drag.timer);
    drag = null;
    const area = workArea();
    const top = dockTop(dockSize.height);
    settings.offsetY = Math.round(top - (area.y + (area.height - dockSize.height) / 2));
    saveSettings();
  };
  const onDockDrag = (event: Electron.IpcMainEvent, phase: unknown) => {
    if (!fromDock(event)) return;
    if (phase === "end") {
      stopDrag();
      return;
    }
    if (phase !== "start" || drag !== null) return;
    // @effect-diagnostics-next-line globalDate:off - wall-clock guard for a drag driven by Electron callbacks.
    const startedAt = Date.now();
    drag = {
      startY: Electron.screen.getCursorScreenPoint().y,
      startOffset: settings.offsetY,
      // @effect-diagnostics-next-line globalTimers:off - follows the cursor while the grip is held.
      timer: setInterval(() => {
        if (drag === null) return;
        // A lost pointer-up must not leave the strip glued to the cursor.
        // @effect-diagnostics-next-line globalDate:off - same guard as above.
        if (Date.now() - startedAt > 20_000) {
          stopDrag();
          return;
        }
        settings.offsetY =
          drag.startOffset + (Electron.screen.getCursorScreenPoint().y - drag.startY);
        placeDock();
        placeChat();
      }, 16),
    };
  };
  const applyScale = (scale: number) => {
    settings.scale = scale;
    saveSettings();
    if (alive(dock)) dock.webContents.setZoomFactor(scale);
    if (alive(notch)) notch.webContents.setZoomFactor(scale);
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
        label: "Pokazuj notch u góry",
        type: "checkbox",
        checked: settings.notch,
        click: () => {
          settings.notch = !settings.notch;
          saveSettings();
          broadcast();
        },
      },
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
          if (alive(chat)) chat.setSize(settings.chatWidth, settings.chatHeight);
          placeChat();
        },
      },
    ]).popup({ window: dock });
  };
  const onDisplayChange = () => {
    placeDock();
    placeNotch();
    placeChat();
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: DOCK_PUBLISH_CHANNEL,
      payload: Schema.Array(DockItem),
      result: Schema.Void,
      handler: (next, event) =>
        Effect.sync(() => {
          items = next.slice(0, MAX_ITEMS);
          // The overlays must not keep the app alive once the window that feeds them is gone.
          if (event !== undefined && publisherId !== event.sender.id) {
            const senderId = event.sender.id;
            publisherId = senderId;
            Electron.webContents.fromId(senderId)?.once("destroyed", () => {
              if (publisherId !== senderId) return;
              publisherId = null;
              destroyAll();
            });
          }
          ensureOverlays();
          broadcast();
        }),
    }),
  );

  Electron.ipcMain.on(DOCK_ACTIVATE_CHANNEL, onActivate);
  Electron.ipcMain.on(NOTCH_ACTIVATE_CHANNEL, onActivate);
  Electron.ipcMain.on(DOCK_NEW_CHANNEL, onNew);
  Electron.ipcMain.on(DOCK_RESIZE_CHANNEL, onDockResize);
  Electron.ipcMain.on(NOTCH_RESIZE_CHANNEL, onNotchResize);
  Electron.ipcMain.on(DOCK_CHAT_CONTROL_CHANNEL, onChatControl);
  Electron.ipcMain.on(DOCK_DRAG_CHANNEL, onDockDrag);
  Electron.ipcMain.on(DOCK_MENU_CHANNEL, onDockMenu);
  Electron.screen.on("display-metrics-changed", onDisplayChange);
  Electron.screen.on("display-added", onDisplayChange);
  Electron.screen.on("display-removed", onDisplayChange);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      Electron.ipcMain.removeListener(DOCK_ACTIVATE_CHANNEL, onActivate);
      Electron.ipcMain.removeListener(NOTCH_ACTIVATE_CHANNEL, onActivate);
      Electron.ipcMain.removeListener(DOCK_NEW_CHANNEL, onNew);
      Electron.ipcMain.removeListener(DOCK_RESIZE_CHANNEL, onDockResize);
      Electron.ipcMain.removeListener(NOTCH_RESIZE_CHANNEL, onNotchResize);
      Electron.ipcMain.removeListener(DOCK_CHAT_CONTROL_CHANNEL, onChatControl);
      Electron.ipcMain.removeListener(DOCK_DRAG_CHANNEL, onDockDrag);
      Electron.ipcMain.removeListener(DOCK_MENU_CHANNEL, onDockMenu);
      stopDrag();
      Electron.screen.removeListener("display-metrics-changed", onDisplayChange);
      Electron.screen.removeListener("display-added", onDisplayChange);
      Electron.screen.removeListener("display-removed", onDisplayChange);
      destroyAll();
    }),
  );
});
