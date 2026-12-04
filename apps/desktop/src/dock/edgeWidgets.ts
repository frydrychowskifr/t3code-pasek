/**
 * Shared screen edge: each widget keeps `%LOCALAPPDATA%/EdgeWidgets/<id>.json` with the span it
 * occupies (screen DIP, refreshed every 30 s, removed on exit; readers trust 90 s of live pids).
 * "top" widgets (this dock) stay above "bottom" ones (the Kontroler desktop widget).
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - small synchronous files shared with other apps.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off - locates the per-user AppData folder.
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - joins the shared folder path.
import * as NodePath from "node:path";

interface EdgeRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface EdgeSpan {
  readonly edge: "right" | "left";
  readonly display: EdgeRect;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly anchor: "top" | "bottom";
}

interface EdgeEntry extends EdgeSpan {
  readonly id: string;
  readonly pid?: number;
  readonly updated: number;
}

const FRESH_MS = 90_000;
const REFRESH_MS = 30_000;

const directory = () =>
  NodePath.join(
    process.env.LOCALAPPDATA ?? NodePath.join(NodeOS.homedir(), "AppData", "Local"),
    "EdgeWidgets",
  );

const processAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
};

const isEntry = (value: unknown): value is EdgeEntry => {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<EdgeEntry>;
  return (
    typeof entry.id === "string" &&
    Number.isFinite(entry.top) &&
    Number.isFinite(entry.bottom) &&
    Number.isFinite(entry.updated) &&
    (entry.edge === "right" || entry.edge === "left") &&
    (entry.anchor === "top" || entry.anchor === "bottom")
  );
};

export const sameDisplay = (a: EdgeRect, b: EdgeRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export const makeEdgeWidget = (id: string) => {
  let published: EdgeSpan | null = null;
  let refresh: ReturnType<typeof setInterval> | null = null;
  const file = () => NodePath.join(directory(), `${id}.json`);
  const write = (span: EdgeSpan) => {
    try {
      NodeFS.mkdirSync(directory(), { recursive: true });
      const temp = `${file()}.${process.pid}.tmp`;
      // @effect-diagnostics-next-line globalDate:off - freshness stamp read by other apps.
      const updated = Date.now();
      NodeFS.writeFileSync(temp, JSON.stringify({ ...span, id, pid: process.pid, updated }));
      NodeFS.renameSync(temp, file());
    } catch {
      // Another app holding the file for a moment is fine; the next refresh writes again.
    }
  };
  return {
    /** Notes the span this widget occupies (writes only when it changed, refreshes every 30 s). */
    publish: (span: EdgeSpan) => {
      if (JSON.stringify(span) !== JSON.stringify(published)) {
        published = span;
        write(span);
      }
      if (refresh === null) {
        // @effect-diagnostics-next-line globalTimers:off - keeps the shared note fresh for other apps.
        refresh = setInterval(() => {
          if (published !== null) write(published);
        }, REFRESH_MS);
        refresh.unref?.();
      }
    },
    release: () => {
      published = null;
      if (refresh !== null) clearInterval(refresh);
      refresh = null;
      try {
        NodeFS.rmSync(file(), { force: true });
      } catch {
        // Nothing to remove.
      }
    },
    /** Fresh spans of other widgets. */
    others: (): ReadonlyArray<EdgeEntry> => {
      let names: string[] = [];
      try {
        names = NodeFS.readdirSync(directory()).filter(
          (name) => name.endsWith(".json") && name !== `${id}.json`,
        );
      } catch {
        return [];
      }
      // @effect-diagnostics-next-line globalDate:off - compares with the stamps other apps wrote.
      const now = Date.now();
      return names.flatMap((name) => {
        try {
          const entry: unknown = JSON.parse(
            NodeFS.readFileSync(NodePath.join(directory(), name), "utf8"),
          );
          if (!isEntry(entry) || now - entry.updated > FRESH_MS) return [];
          if (entry.pid !== undefined && !processAlive(entry.pid)) return [];
          return [entry];
        } catch {
          return [];
        }
      });
    },
  };
};
