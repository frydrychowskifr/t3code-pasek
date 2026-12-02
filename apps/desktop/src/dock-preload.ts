import type { DesktopDockItem } from "@t3tools/contracts";
import { contextBridge, ipcRenderer } from "electron";

import {
  DOCK_ACTIVATE_CHANNEL,
  DOCK_DRAG_CHANNEL,
  DOCK_ITEMS_CHANNEL,
  DOCK_MENU_CHANNEL,
  DOCK_NEW_CHANNEL,
  DOCK_RESIZE_CHANNEL,
  NOTCH_ACTIVATE_CHANNEL,
  NOTCH_ITEMS_CHANNEL,
  NOTCH_RESIZE_CHANNEL,
} from "./ipc/channels.ts";

interface DockState {
  readonly items: ReadonlyArray<DesktopDockItem>;
  readonly selected: string | null;
}

const listen = (channel: string, listener: (state: DockState) => void) => {
  const wrapped = (_event: Electron.IpcRendererEvent, state: unknown) => {
    if (typeof state !== "object" || state === null) return;
    if (!Array.isArray((state as { items?: unknown }).items)) return;
    listener(state as DockState);
  };
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
};

type Target = { environmentId: string; threadId: string };
type Size = { width: number; height: number };

contextBridge.exposeInMainWorld("t3Dock", {
  onItems: (listener: (state: DockState) => void) => listen(DOCK_ITEMS_CHANNEL, listener),
  activate: (target: Target) => ipcRenderer.send(DOCK_ACTIVATE_CHANNEL, target),
  newThread: () => ipcRenderer.send(DOCK_NEW_CHANNEL),
  resize: (size: Size) => ipcRenderer.send(DOCK_RESIZE_CHANNEL, size),
  drag: (phase: "start" | "end") => ipcRenderer.send(DOCK_DRAG_CHANNEL, phase),
  menu: () => ipcRenderer.send(DOCK_MENU_CHANNEL),
});

contextBridge.exposeInMainWorld("t3Notch", {
  onItems: (listener: (state: DockState) => void) => listen(NOTCH_ITEMS_CHANNEL, listener),
  activate: (target: Target) => ipcRenderer.send(NOTCH_ACTIVATE_CHANNEL, target),
  resize: (size: Size) => ipcRenderer.send(NOTCH_RESIZE_CHANNEL, size),
});
