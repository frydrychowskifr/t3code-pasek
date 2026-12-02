import { contextBridge, ipcRenderer } from "electron";

import {
  DOCK_ACTIVATE_CHANNEL,
  NOTCH_FOCUS_CHANNEL,
  NOTCH_RESPOND_CHANNEL,
  DOCK_ANCHORS_CHANNEL,
  DOCK_DRAG_CHANNEL,
  DOCK_HIT_CHANNEL,
  DOCK_ITEM_MENU_CHANNEL,
  DOCK_ITEMS_CHANNEL,
  DOCK_MENU_CHANNEL,
  DOCK_NEW_CHANNEL,
  DOCK_POINTER_OUT_CHANNEL,
  DOCK_REMOVE_CHANNEL,
  DOCK_RESIZE_CHANNEL,
  DOCK_SHAPE_CHANNEL,
  NOTCH_ACTIVATE_CHANNEL,
  NOTCH_HIT_CHANNEL,
  NOTCH_ITEMS_CHANNEL,
  NOTCH_POINTER_OUT_CHANNEL,
  NOTCH_RESIZE_CHANNEL,
  NOTCH_SHAPE_CHANNEL,
} from "./ipc/channels.ts";

const listen = (channel: string, listener: (state: unknown) => void) => {
  const wrapped = (_event: Electron.IpcRendererEvent, state: unknown) => {
    if (typeof state === "object" && state !== null) listener(state);
  };
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
};

type Target = { environmentId: string; threadId: string };
type Size = { width: number; height: number };
type Rect = { x: number; y: number; width: number; height: number };

contextBridge.exposeInMainWorld("t3Dock", {
  onState: (listener: (state: unknown) => void) => listen(DOCK_ITEMS_CHANNEL, listener),
  activate: (target: Target) => ipcRenderer.send(DOCK_ACTIVATE_CHANNEL, target),
  newThread: () => ipcRenderer.send(DOCK_NEW_CHANNEL),
  resize: (size: Size) => ipcRenderer.send(DOCK_RESIZE_CHANNEL, size),
  drag: (phase: "start" | "end") => ipcRenderer.send(DOCK_DRAG_CHANNEL, phase),
  menu: () => ipcRenderer.send(DOCK_MENU_CHANNEL),
  itemMenu: (target: Target) => ipcRenderer.send(DOCK_ITEM_MENU_CHANNEL, target),
  remove: (target: Target) => ipcRenderer.send(DOCK_REMOVE_CHANNEL, target),
  hit: (inside: boolean) => ipcRenderer.send(DOCK_HIT_CHANNEL, inside),
  shape: (rects: Array<Rect>) => ipcRenderer.send(DOCK_SHAPE_CHANNEL, rects),
  anchors: (anchors: Record<string, number>) => ipcRenderer.send(DOCK_ANCHORS_CHANNEL, anchors),
  onPointerOut: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on(DOCK_POINTER_OUT_CHANNEL, wrapped);
    return () => ipcRenderer.removeListener(DOCK_POINTER_OUT_CHANNEL, wrapped);
  },
});

contextBridge.exposeInMainWorld("t3Notch", {
  onState: (listener: (state: unknown) => void) => listen(NOTCH_ITEMS_CHANNEL, listener),
  activate: (target: Target) => ipcRenderer.send(NOTCH_ACTIVATE_CHANNEL, target),
  respond: (response: unknown) => ipcRenderer.send(NOTCH_RESPOND_CHANNEL, response),
  focus: (on: boolean) => ipcRenderer.send(NOTCH_FOCUS_CHANNEL, on === true),
  resize: (size: Size) => ipcRenderer.send(NOTCH_RESIZE_CHANNEL, size),
  hit: (inside: boolean) => ipcRenderer.send(NOTCH_HIT_CHANNEL, inside),
  shape: (rects: Array<Rect>) => ipcRenderer.send(NOTCH_SHAPE_CHANNEL, rects),
  onPointerOut: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on(NOTCH_POINTER_OUT_CHANNEL, wrapped);
    return () => ipcRenderer.removeListener(NOTCH_POINTER_OUT_CHANNEL, wrapped);
  },
});
