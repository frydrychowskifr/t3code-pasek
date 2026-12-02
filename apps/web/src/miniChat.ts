/** Desktop dock (local addition): the dock's chat window runs this app in a compact mode. */
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { createNewThreadHandler } from "./hooks/useHandleNewThread";
import { createScratchProjectActions } from "./hooks/useScratchProject";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentPresentations } from "./state/presentation";
import { primaryEnvironmentIdAtom } from "./state/primaryEnvironment";

export const isMiniChatWindow = (): boolean => window.desktopBridge?.dock?.isMiniChat === true;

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
  const startNew = () => {
    const environmentId = scratch.scratchEnvironmentId(null);
    if (environmentId !== null) void scratch.startScratchThread(environmentId);
  };
  // Opened for a new chat: start one as soon as the primary environment is known.
  let stopInitial = () => {};
  if (window.location.hash === "#/" || window.location.hash === "") {
    let started = false;
    stopInitial = appAtomRegistry.subscribe(
      primaryEnvironmentIdAtom,
      (environmentId) => {
        if (started || environmentId === null) return;
        started = true;
        queueMicrotask(() => {
          stopInitial();
          startNew();
        });
      },
      { immediate: true },
    );
  }
  const stopThread = dock.onOpenThread(({ environmentId, threadId }) => {
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: environmentId as EnvironmentId, threadId: threadId as ThreadId },
    });
  });
  const stopNew = dock.onOpenNew(startNew);
  return () => {
    stopInitial();
    stopThread();
    stopNew();
  };
}
