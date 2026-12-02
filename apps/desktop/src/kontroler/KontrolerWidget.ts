/**
 * Kontroler widget (local addition): shows the day from a Kontroler server at a screen edge, in
 * the dock's drop and as Windows notifications, as set on this computer. The dock module owns
 * its lifetime and passes in the shared overlay helpers.
 */
// @effect-diagnostics globalDate:off - the day axis follows the wall clock of this computer.
import * as Electron from "electron";

import {
  KONTROLER_ACT_CHANNEL,
  KONTROLER_CONNECT_CHANNEL,
  KONTROLER_DISCONNECT_CHANNEL,
  KONTROLER_HIT_CHANNEL,
  KONTROLER_MENU_CHANNEL,
  KONTROLER_POINTER_OUT_CHANNEL,
  KONTROLER_SETTINGS_GET_CHANNEL,
  KONTROLER_SETTINGS_SAVE_CHANNEL,
  KONTROLER_SHAPE_CHANNEL,
  KONTROLER_STATE_CHANNEL,
} from "../ipc/channels.ts";
import {
  callKontroler,
  connectKontroler,
  connectedKontrolerUrl,
  disconnectKontroler,
  KontrolerSignedOut,
} from "./kontrolerClient.ts";
import {
  entriesFromDay,
  type KontrolerEntry,
  loadKontrolerSettings,
  sanitizeKontrolerSettings,
  saveKontrolerSettings,
} from "./kontrolerModel.ts";
import { buildKontrolerSettingsDataUrl } from "./settingsPage.ts";
import { buildTimelineDataUrl, TIMELINE_LAYOUT } from "./timelinePage.ts";

const POLL_MS = 60_000;

/** One line for the dock's drop. */
export interface KontrolerDropLine {
  readonly label: string;
  readonly text: string;
  readonly tone: "" | "attention" | "failed";
  readonly kind: KontrolerEntry["kind"];
  readonly state: KontrolerEntry["state"];
  readonly link: string;
  readonly urgent: boolean;
}
export interface KontrolerDropState {
  readonly head: KontrolerDropLine | null;
  readonly list: ReadonlyArray<KontrolerDropLine>;
}

interface WidgetOptions {
  readonly preload: string;
  readonly platform: string;
  readonly motion: () => boolean;
  readonly clipping: () => boolean;
  /** The drop or its visibility may have to change. */
  readonly onDropChange: () => void;
}

const pad = (n: number) => String(n).padStart(2, "0");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
const minutesOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const timeOf = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

export function createKontrolerWidget(options: WidgetOptions) {
  let settings = loadKontrolerSettings();
  let entries: Array<KontrolerEntry> = [];
  let error: string | null = null;
  let timeline: Electron.BrowserWindow | null = null;
  let timelineLoaded = false;
  let settingsWindow: Electron.BrowserWindow | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let pointerTimer: ReturnType<typeof setInterval> | null = null;
  let shape: Array<Electron.Rectangle> = [];
  let active = false;
  const notified = new Set<string>();
  let notifiedDay = "";
  let morningDay = "";

  const alive = (window: Electron.BrowserWindow | null): window is Electron.BrowserWindow =>
    window !== null && !window.isDestroyed();
  const connected = () => connectedKontrolerUrl() !== null;

  const inQuiet = () => {
    if (!settings.quietFrom || !settings.quietTo) return false;
    const now = nowMinutes();
    const from = minutesOf(settings.quietFrom);
    const to = minutesOf(settings.quietTo);
    return from <= to ? now >= from && now < to : now >= from || now < to;
  };

  const sendState = () => {
    if (!alive(timeline) || !timelineLoaded) return;
    timeline.webContents.send(KONTROLER_STATE_CHANNEL, {
      side: settings.side,
      hoursFrom: settings.hoursFrom,
      hoursTo: settings.hoursTo,
      entries,
      connected: connected(),
      error,
      actions: settings.actions,
      motion: options.motion(),
    });
  };

  const applyShape = () => {
    if (!alive(timeline) || options.platform === "darwin") return;
    timeline.setShape(options.clipping() ? shape : []);
  };

  const placeTimeline = () => {
    if (!alive(timeline)) return;
    const area = Electron.screen.getPrimaryDisplay().workArea;
    const width = TIMELINE_LAYOUT.windowWidth;
    timeline.setBounds({
      x: settings.side === "left" ? area.x : area.x + area.width - width,
      y: area.y,
      width,
      height: area.height,
    });
  };

  const ensureTimeline = () => {
    if (settings.form !== "timeline" || !connected()) {
      if (alive(timeline)) timeline.destroy();
      timeline = null;
      return;
    }
    if (alive(timeline)) {
      placeTimeline();
      sendState();
      return;
    }
    timelineLoaded = false;
    const window = new Electron.BrowserWindow({
      width: TIMELINE_LAYOUT.windowWidth,
      height: 600,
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
      webPreferences: {
        preload: options.preload,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.setAlwaysOnTop(true, "floating");
    window.setIgnoreMouseEvents(true, { forward: true });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.on("did-finish-load", () => {
      timelineLoaded = true;
      sendState();
      window.showInactive();
    });
    window.on("closed", () => {
      if (timeline === window) timeline = null;
    });
    timeline = window;
    placeTimeline();
    void window.loadURL(buildTimelineDataUrl());
  };

  const notify = (title: string, body: string, link: string) => {
    if (!Electron.Notification.isSupported() || inQuiet()) return;
    const notification = new Electron.Notification({ title, body, silent: false });
    notification.on("click", () => openLink(link));
    notification.show();
  };

  const runNotifications = () => {
    const today = todayIso();
    if (notifiedDay !== today) {
      notified.clear();
      notifiedDay = today;
    }
    if (inQuiet()) return;
    if (settings.notify === "morning") {
      if (morningDay === today || entries.length === 0) return;
      morningDay = today;
      const timed = entries.filter((entry) => entry.time !== null).length;
      notify(
        "Kontroler: dziś",
        `${entries.length} spraw, z tego ${timed} o konkretnej godzinie.`,
        entries[0]!.link,
      );
      return;
    }
    const now = nowMinutes();
    for (const entry of entries) {
      const key = `${entry.kind}:${entry.id}:${entry.state}`;
      if (notified.has(key)) continue;
      const urgent = entry.state === "question" || entry.state === "overdue";
      const due =
        settings.notify === "each" &&
        entry.state === "due" &&
        entry.time !== null &&
        entry.date === today &&
        minutesOf(entry.time) <= now;
      if (!urgent && !due) continue;
      notified.add(key);
      const title =
        entry.state === "question"
          ? "Agent czeka na Twoją odpowiedź"
          : entry.state === "overdue"
            ? "Po terminie"
            : `Teraz: ${entry.time}`;
      notify(title, [entry.title, entry.detail].filter(Boolean).join(" · "), entry.link);
    }
  };

  const refresh = async () => {
    if (!connected()) {
      entries = [];
      ensureTimeline();
      options.onDropChange();
      return;
    }
    const profiles = (["work", "personal"] as const).filter(
      (profile) => settings.profiles[profile],
    );
    try {
      const days = await Promise.all(
        profiles.map((profile) => callKontroler("przeglad_dnia", { profil: profile })),
      );
      const url = connectedKontrolerUrl() ?? "";
      entries = days.flatMap((day, i) =>
        entriesFromDay(day, profiles[i]!, settings).map((entry) =>
          entry.link || entry.kind !== "zadanie"
            ? entry
            : { ...entry, link: `${url}/#zadanie/${entry.id}` },
        ),
      );
      error = null;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Brak połączenia z Kontrolerem.";
      if (cause instanceof KontrolerSignedOut) entries = [];
    }
    ensureTimeline();
    sendState();
    options.onDropChange();
    runNotifications();
  };

  const openLink = (link: string) => {
    const base = connectedKontrolerUrl();
    try {
      if (base !== null && new URL(link).origin === base) void Electron.shell.openExternal(link);
    } catch {
      // Not a link to the connected Kontroler; ignore it.
    }
  };

  const act = async (raw: unknown) => {
    if (typeof raw !== "object" || raw === null) return;
    const { id, kind, action, link, time } = raw as Record<string, unknown>;
    if (typeof id !== "string" || typeof action !== "string") return;
    if (action === "open") {
      if (typeof link === "string") openLink(link);
      return;
    }
    if (!settings.actions) return;
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    const tomorrowIso = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
    const reason = "Przesunięte z widgetu na komputerze";
    try {
      if (kind === "kontrola" && (action === "later1" || action === "later2")) {
        const later = Math.ceil((nowMinutes() + (action === "later1" ? 60 : 120)) / 15) * 15;
        if (later >= 24 * 60) return;
        await callKontroler("przeloz_kontrole", {
          kontrola_id: id,
          powod: reason,
          termin: todayIso(),
          godzina: timeOf(later),
        });
      } else if (kind === "kontrola" && action === "tomorrow") {
        await callKontroler("przeloz_kontrole", {
          kontrola_id: id,
          powod: reason,
          termin: tomorrowIso,
          ...(typeof time === "string" && /^\d\d:\d\d$/.test(time) ? { godzina: time } : {}),
        });
      } else if (kind === "przypomnienie" && action === "done") {
        await callKontroler("wykonaj_przypomnienie", {
          przypomnienie_id: id,
          notatka: "Odhaczone z widgetu na komputerze",
        });
      } else if (kind === "przypomnienie" && action === "tomorrow") {
        await callKontroler("przeloz_przypomnienie", {
          przypomnienie_id: id,
          powod: reason,
          po_dniach: 1,
        });
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Nie udało się.";
    }
    await refresh();
  };

  const openSettings = () => {
    if (alive(settingsWindow)) {
      settingsWindow.focus();
      return;
    }
    const window = new Electron.BrowserWindow({
      width: 520,
      height: 760,
      title: "Kontroler na tym komputerze",
      backgroundColor: "#141416",
      autoHideMenuBar: true,
      webPreferences: {
        preload: options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.on("closed", () => {
      if (settingsWindow === window) settingsWindow = null;
    });
    settingsWindow = window;
    void window.loadURL(buildKontrolerSettingsDataUrl());
    settings = { ...settings, setupShown: true };
    void saveKontrolerSettings(settings);
  };

  const fromTimeline = (event: Electron.IpcMainEvent) =>
    alive(timeline) && event.sender.id === timeline.webContents.id;
  const fromSettings = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    alive(settingsWindow) && event.sender.id === settingsWindow.webContents.id;

  const showMenu = () => {
    if (!alive(timeline)) return;
    Electron.Menu.buildFromTemplate([
      { label: "Kontroler na tym komputerze…", click: openSettings },
      { label: "Odśwież teraz", click: () => void refresh() },
    ]).popup({ window: timeline });
  };

  const watchPointer = () => {
    if (pointerTimer !== null) clearInterval(pointerTimer);
    // @effect-diagnostics-next-line globalTimers:off - forwarded mouse events miss leaving the window.
    pointerTimer = setInterval(() => {
      if (!alive(timeline)) return;
      const point = Electron.screen.getCursorScreenPoint();
      const bounds = timeline.getBounds();
      const inside =
        point.x >= bounds.x &&
        point.x < bounds.x + bounds.width &&
        point.y >= bounds.y &&
        point.y < bounds.y + bounds.height;
      if (inside) return;
      if (pointerTimer !== null) clearInterval(pointerTimer);
      pointerTimer = null;
      timeline.setIgnoreMouseEvents(true, { forward: true });
      timeline.webContents.send(KONTROLER_POINTER_OUT_CHANNEL);
    }, 200);
  };

  const listeners: ReadonlyArray<[string, (event: Electron.IpcMainEvent, value: unknown) => void]> =
    [
      [
        KONTROLER_HIT_CHANNEL,
        (event, inside) => {
          if (!fromTimeline(event)) return;
          timeline!.setIgnoreMouseEvents(inside !== true, { forward: true });
          if (inside === true) watchPointer();
        },
      ],
      [
        KONTROLER_SHAPE_CHANNEL,
        (event, value) => {
          if (!fromTimeline(event) || !Array.isArray(value)) return;
          shape = value.slice(0, 16).flatMap((rect) => {
            const { x, y, width, height } = (rect ?? {}) as Record<string, unknown>;
            return [x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n))
              ? [
                  {
                    x: x as number,
                    y: y as number,
                    width: width as number,
                    height: height as number,
                  },
                ]
              : [];
          });
          applyShape();
        },
      ],
      [KONTROLER_MENU_CHANNEL, (event) => fromTimeline(event) && showMenu()],
      [KONTROLER_ACT_CHANNEL, (event, value) => fromTimeline(event) && void act(value)],
      [
        KONTROLER_SETTINGS_SAVE_CHANNEL,
        (event, value) => {
          if (!fromSettings(event)) return;
          settings = { ...sanitizeKontrolerSettings(value), setupShown: true };
          void saveKontrolerSettings(settings);
          ensureTimeline();
          placeTimeline();
          void refresh();
        },
      ],
    ];
  const handlers: ReadonlyArray<
    [string, (event: Electron.IpcMainInvokeEvent, value: unknown) => Promise<unknown>]
  > = [
    [
      KONTROLER_SETTINGS_GET_CHANNEL,
      async (event) =>
        fromSettings(event) ? { settings, connectedUrl: connectedKontrolerUrl() } : null,
    ],
    [
      KONTROLER_CONNECT_CHANNEL,
      async (event, url) => {
        if (!fromSettings(event) || typeof url !== "string") return { ok: false, error: "Odmowa." };
        try {
          const connectedUrl = await connectKontroler(url);
          void refresh();
          return { ok: true, url: connectedUrl };
        } catch (cause) {
          return {
            ok: false,
            error: cause instanceof Error ? cause.message : "Nie udało się połączyć.",
          };
        }
      },
    ],
    [
      KONTROLER_DISCONNECT_CHANNEL,
      async (event) => {
        if (!fromSettings(event)) return false;
        disconnectKontroler();
        await refresh();
        return true;
      },
    ],
  ];
  for (const [channel, listener] of listeners) Electron.ipcMain.on(channel, listener);
  for (const [channel, handler] of handlers) Electron.ipcMain.handle(channel, handler);

  return {
    /** Called whenever the dock's overlays exist; starts polling once. */
    ensure: () => {
      if (active) return;
      active = true;
      void refresh();
      // @effect-diagnostics-next-line globalTimers:off - the day view refreshes once a minute.
      pollTimer = setInterval(() => void refresh(), POLL_MS);
      if (!settings.setupShown) openSettings();
    },
    destroy: () => {
      active = false;
      if (pollTimer !== null) clearInterval(pollTimer);
      if (pointerTimer !== null) clearInterval(pointerTimer);
      pollTimer = null;
      pointerTimer = null;
      for (const window of [timeline, settingsWindow]) if (alive(window)) window.destroy();
      timeline = null;
      settingsWindow = null;
    },
    openSettings,
    openLink,
    /** Motion, display or clipping changed. */
    refreshLook: () => {
      placeTimeline();
      applyShape();
      sendState();
    },
    dropState: (): KontrolerDropState => {
      if (settings.form === "toasts" || !connected()) return { head: null, list: [] };
      const now = nowMinutes();
      const today = todayIso();
      const lines = entries.map((entry): KontrolerDropLine => {
        const soon =
          entry.state === "due" && entry.time !== null && entry.date === today
            ? minutesOf(entry.time) - now
            : null;
        const urgent =
          entry.state === "question" || entry.state === "overdue" || (soon !== null && soon <= 15);
        const suffix =
          entry.state === "question"
            ? " · czeka na Ciebie"
            : entry.state === "overdue"
              ? " · po terminie"
              : soon !== null && soon >= 0
                ? ` · za ${soon >= 60 ? `${Math.floor(soon / 60)} h ` : ""}${soon % 60} min`
                : "";
        return {
          label: entry.time ?? (entry.kind === "przypomnienie" ? "Dziś" : "Kontroler"),
          text: `${entry.title}${suffix}`,
          tone: entry.state === "overdue" ? "failed" : urgent ? "attention" : "",
          kind: entry.kind,
          state: entry.state,
          link: entry.link,
          urgent,
        };
      });
      const upcoming = lines
        .filter((line, i) => {
          const entry = entries[i]!;
          return (
            entry.state === "due" &&
            entry.time !== null &&
            entry.date === today &&
            minutesOf(entry.time) >= now
          );
        })
        .sort((a, b) => a.label.localeCompare(b.label));
      const head =
        lines.find((line) => line.urgent) ??
        (settings.form === "drop" ? (upcoming[0] ?? null) : null);
      return { head, list: lines.slice(0, 6) };
    },
  };
}

export type KontrolerWidget = ReturnType<typeof createKontrolerWidget>;
