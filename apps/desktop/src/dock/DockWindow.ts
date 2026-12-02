/**
 * Desktop dock (local addition): an always-on-top strip at the screen edge listing the
 * threads at work. The main renderer publishes the list; a click reveals the main window
 * and asks its renderer to open that thread.
 */
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import {
  DOCK_ACTIVATE_CHANNEL,
  DOCK_ITEMS_CHANNEL,
  DOCK_OPEN_THREAD_CHANNEL,
  DOCK_PUBLISH_CHANNEL,
  DOCK_RESIZE_CHANNEL,
} from "../ipc/channels.ts";
import { buildDockDataUrl } from "./dockPage.ts";

const MAX_ITEMS = 12;
const COLLAPSED_WIDTH = 64;
const MAX_WIDTH = 340;
const MAX_HEIGHT = 720;

const DockItem = Schema.Struct({
  environmentId: Schema.String.check(Schema.isMaxLength(256)),
  threadId: Schema.String.check(Schema.isMaxLength(256)),
  title: Schema.String.check(Schema.isMaxLength(2_000)),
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
const DockItems = Schema.Array(DockItem);
type DockItem = typeof DockItem.Type;

const isTarget = (value: unknown): value is { environmentId: string; threadId: string } => {
  if (typeof value !== "object" || value === null) return false;
  const { environmentId, threadId } = value as { environmentId?: unknown; threadId?: unknown };
  return typeof environmentId === "string" && typeof threadId === "string";
};

export const installDock = Effect.fn("desktop.dock.install")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const preloadPath = environment.path.join(environment.dirname, "dock-preload.cjs");

  let dock: Electron.BrowserWindow | null = null;
  let loaded = false;
  let items: ReadonlyArray<DockItem> = [];
  let size = { width: COLLAPSED_WIDTH, height: 120 };
  let publisherId: number | null = null;

  const place = () => {
    if (dock === null || dock.isDestroyed()) return;
    const area = Electron.screen.getPrimaryDisplay().workArea;
    const width = Math.min(size.width, area.width);
    const height = Math.min(size.height, area.height);
    dock.setBounds({
      x: Math.round(area.x + area.width - width),
      y: Math.round(area.y + (area.height - height) / 2),
      width: Math.round(width),
      height: Math.round(height),
    });
  };

  const send = () => {
    if (dock === null || dock.isDestroyed() || !loaded) return;
    dock.webContents.send(DOCK_ITEMS_CHANNEL, items);
  };

  const destroy = () => {
    if (dock !== null && !dock.isDestroyed()) dock.destroy();
    dock = null;
    loaded = false;
  };

  const ensure = () => {
    if (dock !== null && !dock.isDestroyed()) return dock;
    loaded = false;
    const window = new Electron.BrowserWindow({
      width: size.width,
      height: size.height,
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
      title: "T3 Dock",
      ...(environment.platform === "darwin" ? { type: "panel" as const } : {}),
      webPreferences: {
        preload: preloadPath,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.setAlwaysOnTop(true, "floating");
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.on("did-finish-load", () => {
      loaded = true;
      send();
      if (items.length > 0) window.showInactive();
    });
    window.on("closed", () => {
      if (dock === window) {
        dock = null;
        loaded = false;
      }
    });
    dock = window;
    place();
    void window.loadURL(buildDockDataUrl()).catch(() => undefined);
    return window;
  };

  const onActivate = (event: Electron.IpcMainEvent, target: unknown) => {
    if (dock === null || dock.isDestroyed() || event.sender.id !== dock.webContents.id) return;
    if (!isTarget(target)) return;
    runFork(
      Effect.gen(function* () {
        const main = yield* electronWindow.main;
        if (Option.isNone(main) || main.value.isDestroyed()) return;
        yield* electronWindow.reveal(main.value);
        main.value.webContents.send(DOCK_OPEN_THREAD_CHANNEL, {
          environmentId: target.environmentId,
          threadId: target.threadId,
        });
      }),
    );
  };

  const onResize = (event: Electron.IpcMainEvent, next: unknown) => {
    if (dock === null || dock.isDestroyed() || event.sender.id !== dock.webContents.id) return;
    if (typeof next !== "object" || next === null) return;
    const { width, height } = next as { width?: unknown; height?: unknown };
    if (typeof width !== "number" || typeof height !== "number") return;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    size = {
      width: Math.max(COLLAPSED_WIDTH, Math.min(MAX_WIDTH, Math.ceil(width))),
      height: Math.max(48, Math.min(MAX_HEIGHT, Math.ceil(height))),
    };
    place();
  };

  const onDisplayChange = () => place();

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: DOCK_PUBLISH_CHANNEL,
      payload: DockItems,
      result: Schema.Void,
      handler: (next, event) =>
        Effect.sync(() => {
          items = next.slice(0, MAX_ITEMS);
          // The dock must not keep the app alive once the window that feeds it is gone.
          if (event !== undefined && publisherId !== event.sender.id) {
            publisherId = event.sender.id;
            const publisher = Electron.webContents.fromId(event.sender.id);
            publisher?.once("destroyed", () => {
              if (publisherId === event.sender.id) {
                publisherId = null;
                destroy();
              }
            });
          }
          if (items.length === 0) {
            if (dock !== null && !dock.isDestroyed()) dock.hide();
            send();
            return;
          }
          const window = ensure();
          send();
          if (loaded && !window.isVisible()) window.showInactive();
        }),
    }),
  );

  Electron.ipcMain.on(DOCK_ACTIVATE_CHANNEL, onActivate);
  Electron.ipcMain.on(DOCK_RESIZE_CHANNEL, onResize);
  Electron.screen.on("display-metrics-changed", onDisplayChange);
  Electron.screen.on("display-added", onDisplayChange);
  Electron.screen.on("display-removed", onDisplayChange);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      Electron.ipcMain.removeListener(DOCK_ACTIVATE_CHANNEL, onActivate);
      Electron.ipcMain.removeListener(DOCK_RESIZE_CHANNEL, onResize);
      Electron.screen.removeListener("display-metrics-changed", onDisplayChange);
      Electron.screen.removeListener("display-added", onDisplayChange);
      Electron.screen.removeListener("display-removed", onDisplayChange);
      destroy();
    }),
  );
});
