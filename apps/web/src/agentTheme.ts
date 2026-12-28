/** Desktop dock (local addition): a conversation wears its agent's colour from the dock strip. */
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { agentOfThread } from "./components/DockPublisher";
import { environmentShell } from "./state/shell";

const VARS = [
  "--message",
  "--message-surface",
  "--message-foreground",
  "--contrast-message-foreground",
  "--message-action",
  "--message-action-foreground",
  "--message-action-hover",
  "--primary",
  "--primary-foreground",
  "--ring",
] as const;

const foregroundFor = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const light = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return light > 150 ? "#111113" : "#ffffff";
};

const applyColor = (root: HTMLElement, color: string | null) => {
  if (color === null) {
    for (const name of VARS) root.style.removeProperty(name);
    return;
  }
  const foreground = foregroundFor(color);
  // The user's bubble reads --message-surface; the send button reads --message-action.
  root.style.setProperty("--message", color);
  root.style.setProperty("--message-surface", color);
  root.style.setProperty("--message-foreground", foreground);
  root.style.setProperty("--contrast-message-foreground", foreground);
  root.style.setProperty("--message-action", color);
  root.style.setProperty("--message-action-foreground", foreground);
  root.style.setProperty(
    "--message-action-hover",
    `color-mix(in srgb, ${color} 85%, ${foreground})`,
  );
  root.style.setProperty("--primary", color);
  root.style.setProperty("--primary-foreground", foreground);
  root.style.setProperty("--ring", color);
};

const threadOfRoute = (router: AnyRouter) => {
  for (const match of router.state.matches) {
    const params = match.params as { environmentId?: unknown; threadId?: unknown };
    if (typeof params.environmentId === "string" && typeof params.threadId === "string") {
      return { environmentId: params.environmentId as EnvironmentId, threadId: params.threadId };
    }
  }
  return null;
};

/** The chat window always wears it; the main window only while that dock setting is on. */
export function startAgentTheme(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
  chatWindow: boolean,
): () => void {
  const dock = window.desktopBridge?.dock;
  if (!dock?.onLooks) return () => {};
  const root = document.documentElement;
  let colors: Record<string, string> = {};
  let threadColors: Record<string, string> = {};
  let themeMain = true;
  let watchedEnvironment: EnvironmentId | null = null;
  let stopShell = () => {};

  const update = () => {
    const target = threadOfRoute(router);
    if (target?.environmentId !== watchedEnvironment) {
      stopShell();
      watchedEnvironment = target?.environmentId ?? null;
      stopShell =
        target === null
          ? () => {}
          : registry.subscribe(environmentShell.stateValueAtom(target.environmentId), update);
    }
    const enabled = chatWindow || themeMain;
    const agent = enabled && target !== null ? agentOfThread(registry, target) : null;
    const own =
      target === null ? undefined : threadColors[`${target.environmentId}/${target.threadId}`];
    applyColor(root, agent === null ? null : (own ?? colors[agent] ?? colors.other ?? null));
  };

  const stopLooks = dock.onLooks((looks) => {
    colors = looks.colors;
    threadColors = looks.threadColors;
    themeMain = looks.themeMain;
    update();
  });
  const stopRoute = router.subscribe("onResolved", update);
  update();
  return () => {
    stopLooks();
    stopRoute();
    stopShell();
    applyColor(root, null);
  };
}
