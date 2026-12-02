/** Kontroler widget (local addition): per-computer settings and the day's entries it shows. */
// @effect-diagnostics-next-line nodeBuiltinImport:off - settings load synchronously before the window opens.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off - joins the settings path with Electron's userData.
import * as NodePath from "node:path";

import * as Electron from "electron";

export type WidgetForm = "timeline" | "drop" | "toasts";
export type NotifyMode = "each" | "morning" | "urgent";

/** What this computer shows; nothing here is shared with the server or other computers. */
export interface KontrolerSettings {
  profiles: { work: boolean; personal: boolean };
  show: { kontrole: boolean; przypomnienia: boolean; zadania: boolean; pytania: boolean };
  form: WidgetForm;
  side: "left" | "right";
  hoursFrom: number;
  hoursTo: number;
  notify: NotifyMode;
  quietFrom: string;
  quietTo: string;
  actions: boolean;
  setupShown: boolean;
}

const DEFAULT_KONTROLER_SETTINGS: KontrolerSettings = {
  profiles: { work: true, personal: false },
  show: { kontrole: true, przypomnienia: false, zadania: false, pytania: true },
  form: "timeline",
  side: "left",
  hoursFrom: 8,
  hoursTo: 18,
  notify: "each",
  quietFrom: "18:00",
  quietTo: "08:00",
  actions: true,
  setupShown: false,
};

const settingsPath = () =>
  NodePath.join(Electron.app.getPath("userData"), "kontroler-settings.json");
const isTime = (value: unknown): value is string =>
  typeof value === "string" && /^(([01]\d|2[0-3]):[0-5]\d)?$/.test(value);
const hour = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 24
    ? value
    : fallback;

/** Anything malformed falls back to the default, field by field. */
export function sanitizeKontrolerSettings(raw: unknown): KontrolerSettings {
  const d = DEFAULT_KONTROLER_SETTINGS;
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, any>;
  const flag = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  let hoursFrom = hour(r.hoursFrom, d.hoursFrom);
  let hoursTo = hour(r.hoursTo, d.hoursTo);
  if (hoursTo - hoursFrom < 2) [hoursFrom, hoursTo] = [d.hoursFrom, d.hoursTo];
  return {
    profiles: {
      work: flag(r.profiles?.work, d.profiles.work),
      personal: flag(r.profiles?.personal, d.profiles.personal),
    },
    show: {
      kontrole: flag(r.show?.kontrole, d.show.kontrole),
      przypomnienia: flag(r.show?.przypomnienia, d.show.przypomnienia),
      zadania: flag(r.show?.zadania, d.show.zadania),
      pytania: flag(r.show?.pytania, d.show.pytania),
    },
    form: ["timeline", "drop", "toasts"].includes(r.form) ? r.form : d.form,
    side: r.side === "right" ? "right" : "left",
    hoursFrom,
    hoursTo,
    notify: ["each", "morning", "urgent"].includes(r.notify) ? r.notify : d.notify,
    quietFrom: isTime(r.quietFrom) ? r.quietFrom : d.quietFrom,
    quietTo: isTime(r.quietTo) ? r.quietTo : d.quietTo,
    actions: flag(r.actions, d.actions),
    setupShown: flag(r.setupShown, d.setupShown),
  };
}

export const loadKontrolerSettings = (): KontrolerSettings => {
  try {
    return sanitizeKontrolerSettings(JSON.parse(NodeFS.readFileSync(settingsPath(), "utf8")));
  } catch {
    return { ...DEFAULT_KONTROLER_SETTINGS };
  }
};
export const saveKontrolerSettings = (settings: KontrolerSettings) =>
  NodeFS.promises
    .writeFile(settingsPath(), JSON.stringify(settings, null, 2))
    .catch(() => undefined);

export type EntryKind = "kontrola" | "przypomnienie" | "zadanie";
export type EntryState = "overdue" | "due" | "question" | "working";

/** One mark on the day's axis. */
export interface KontrolerEntry {
  readonly id: string;
  readonly kind: EntryKind;
  readonly title: string;
  readonly detail: string;
  readonly profile: "work" | "personal";
  readonly date: string;
  /** "GG:MM", or null for things without an hour (reminders, overdue without one). */
  readonly time: string | null;
  readonly state: EntryState;
  readonly link: string;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];

/** Flattens one profile's `przeglad_dnia` answer into marks, filtered by this computer's settings. */
export function entriesFromDay(
  day: unknown,
  profile: "work" | "personal",
  settings: KontrolerSettings,
): Array<KontrolerEntry> {
  const d = (typeof day === "object" && day !== null ? day : {}) as Record<string, any>;
  const today = text(d.dzis);
  const entries: Array<KontrolerEntry> = [];
  if (settings.show.kontrole) {
    const add = (k: Record<string, unknown>, overdue: boolean) =>
      entries.push({
        id: text(k.id),
        kind: "kontrola",
        title: text(k.zmiana) || text(k.grupa) || "Kontrola",
        detail: [text(k.klient), text(k.kanal)].filter(Boolean).join(" · "),
        profile,
        date: text(k.termin) || today,
        time: overdue && text(k.termin) !== today ? null : text(k.godzina) || null,
        state: overdue ? "overdue" : "due",
        link: text(k.link),
      });
    for (const k of list(d.kontrole?.zalegle)) add(k, true);
    for (const k of list(d.kontrole?.na_dzis)) add(k, false);
  }
  if (settings.show.przypomnienia) {
    for (const p of list(d.przypomnienia?.do_zalatwienia)) {
      entries.push({
        id: text(p.id),
        kind: "przypomnienie",
        title: text(p.tytul) || "Przypomnienie",
        detail: [text(p.klient), text(p.kiedy)].filter(Boolean).join(" · "),
        profile,
        date: text(p.termin) || today,
        time: null,
        state: p.po_terminie ? "overdue" : "due",
        link: text(p.link),
      });
    }
  }
  const tasks = d.zadania ?? {};
  if (settings.show.pytania) {
    for (const z of list(tasks.czeka_na_franka)) {
      entries.push({
        id: text(z.id),
        kind: "zadanie",
        title: text(z.tytul) || "Zadanie",
        detail: [text(z.agent) || "Agent", "czeka na Ciebie"].join(" · "),
        profile,
        date: text(z.termin) || today,
        time: text(z.godzina) || null,
        state: "question",
        link: text(z.link),
      });
    }
  }
  if (settings.show.zadania) {
    for (const z of list(tasks.w_trakcie)) {
      entries.push({
        id: text(z.id),
        kind: "zadanie",
        title: text(z.tytul) || "Zadanie",
        detail: [text(z.agent), "w trakcie"].filter(Boolean).join(" · "),
        profile,
        date: text(z.termin) || today,
        time: text(z.termin) === today ? text(z.godzina) || null : null,
        state: "working",
        link: text(z.link),
      });
    }
  }
  return entries.filter((entry) => entry.id !== "");
}
