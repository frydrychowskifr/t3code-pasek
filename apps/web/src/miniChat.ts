/** Desktop dock (local addition): the dock's chat window runs this app in a compact mode. */
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesktopDockNewChat } from "@t3tools/contracts/ipc";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";

import { useComposerDraftStore } from "./composerDraftStore";

import { createNewThreadHandler } from "./hooks/useHandleNewThread";
import { createScratchProjectActions } from "./hooks/useScratchProject";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentPresentations } from "./state/presentation";
import { primaryEnvironmentIdAtom } from "./state/primaryEnvironment";

export const isMiniChatWindow = (): boolean => window.desktopBridge?.dock?.isMiniChat === true;

const MINI_CHAT_CSS = `
  html.mini-chat, html.mini-chat body { background: transparent !important; }
  html.mini-chat #root {
    position: fixed; inset: 0; overflow: hidden; transform: translateZ(0);
    background: var(--background, #000); border-radius: 20px; clip-path: inset(0 round 20px);
  }
  html.mini-chat.mini-chat-enter #root { animation: mini-chat-pour 0.34s cubic-bezier(0.2, 0.9, 0.3, 1.08); }
  @keyframes mini-chat-pour {
    from { clip-path: inset(46% 0 46% 100% round 20px); }
    to { clip-path: inset(0 round 20px); }
  }
  @media (prefers-reduced-motion: reduce) {
    html.mini-chat.mini-chat-enter #root { animation: none; }
  }
`;

/** The chat window is transparent: the app becomes a rounded panel that pours out of the dock. */
export function startMiniChatChrome(): () => void {
  const dock = window.desktopBridge?.dock;
  if (!dock) return () => {};
  const root = document.documentElement;
  root.classList.add("mini-chat");
  const style = document.createElement("style");
  style.textContent = MINI_CHAT_CSS;
  document.head.append(style);
  const stopTheme = dock.onMiniChatTheme((theme) => {
    if (theme === null) delete root.dataset.agent;
    else root.dataset.agent = theme.agent;
  });
  const stopShown = dock.onMiniChatShown(() => {
    root.classList.remove("mini-chat-enter");
    // Reading layout restarts the animation on every show.
    void root.offsetWidth;
    root.classList.add("mini-chat-enter");
  });
  return () => {
    stopTheme();
    stopShown();
    style.remove();
    root.classList.remove("mini-chat", "mini-chat-enter");
  };
}

/** Follows the dock's requests to show another thread, or a new one, in this window. */
export function startMiniChatNavigation(router: AnyRouter): () => void {
  const dock = window.desktopBridge?.dock;
  if (!dock) return () => {};
  // A new dock chat is a thread without a project, like "Start without a project".
  const scratch = createScratchProjectActions({
    environments: () =>
      [...appAtomRegistry.get(environmentPresentations.presentationsAtom)].map(
        ([environmentId, presentation]) => ({ ...presentation, environmentId }),
      ),
    primaryEnvironmentId: () => appAtomRegistry.get(primaryEnvironmentIdAtom),
    registry: appAtomRegistry,
    handleNewThread: createNewThreadHandler(router),
  });
  const handleNewThread = createNewThreadHandler(router);
  /** In the chosen project, with the chosen agent's default model; otherwise without a project. */
  const startIn = async (target: DesktopDockNewChat | null) => {
    if (target === null) {
      const environmentId = scratch.scratchEnvironmentId(null);
      if (environmentId !== null) void scratch.startScratchThread(environmentId);
      return;
    }
    const created = await handleNewThread({
      environmentId: target.environmentId as EnvironmentId,
      projectId: target.projectId as ProjectId,
    });
    if (created === null || target.instanceId === undefined) return;
    const providers =
      appAtomRegistry
        .get(environmentPresentations.providersByEnvironmentAtom)
        .get(target.environmentId as EnvironmentId) ?? [];
    const provider = providers.find((candidate) => candidate.instanceId === target.instanceId);
    const model = provider?.models.find((candidate) => candidate.isDefault) ?? provider?.models[0];
    if (provider === undefined || model === undefined) return;
    useComposerDraftStore
      .getState()
      .setModelSelection(
        created.draftId,
        { instanceId: provider.instanceId, model: model.slug } as ModelSelection,
        { explicit: true },
      );
  };
  // The dock says what to open once the window has loaded; wait for the environments first.
  let pending: { target: DesktopDockNewChat | null } | null = null;
  const flush = () => {
    if (pending === null || appAtomRegistry.get(primaryEnvironmentIdAtom) === null) return;
    const { target } = pending;
    pending = null;
    void startIn(target);
  };
  const stopReady = appAtomRegistry.subscribe(primaryEnvironmentIdAtom, flush);
  const startNew = (target: DesktopDockNewChat | null) => {
    pending = { target };
    flush();
  };
  // An older desktop host never says; a blank window still starts a chat without a project.
  let stopInitial = () => {};
  if (window.location.hash === "#/" || window.location.hash === "") {
    const timer = setTimeout(() => {
      if (pending === null) startNew(null);
    }, 4000);
    stopInitial = () => clearTimeout(timer);
  }
  const stopThread = dock.onOpenThread(({ environmentId, threadId }) => {
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: environmentId as EnvironmentId, threadId: threadId as ThreadId },
    });
  });
  const stopNew = dock.onOpenNew((target) => {
    stopInitial();
    startNew(target);
  });
  return () => {
    stopReady();
    stopInitial();
    stopThread();
    stopNew();
  };
}
