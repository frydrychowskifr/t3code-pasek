import type { DesktopDockItem } from "@t3tools/contracts";
import { contextBridge, ipcRenderer } from "electron";

import { DOCK_ACTIVATE_CHANNEL, DOCK_ITEMS_CHANNEL, DOCK_RESIZE_CHANNEL } from "./ipc/channels.ts";

contextBridge.exposeInMainWorld("t3Dock", {
  onItems: (listener: (items: ReadonlyArray<DesktopDockItem>) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, items: unknown) => {
      if (!Array.isArray(items)) return;
      listener(items as ReadonlyArray<DesktopDockItem>);
    };
    ipcRenderer.on(DOCK_ITEMS_CHANNEL, wrapped);
    return () => ipcRenderer.removeListener(DOCK_ITEMS_CHANNEL, wrapped);
  },
  activate: (target: { environmentId: string; threadId: string }) =>
    ipcRenderer.send(DOCK_ACTIVATE_CHANNEL, target),
  resize: (size: { width: number; height: number }) => ipcRenderer.send(DOCK_RESIZE_CHANNEL, size),
});
