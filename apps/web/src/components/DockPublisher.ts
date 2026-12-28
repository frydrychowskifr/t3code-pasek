/**
 * Desktop dock (local addition): keeps the floating dock strip in step with the threads at
 * work in every connected environment, and opens a thread when its dock tile is clicked.
 *
 * Status comes from the same resolver as the sidebar, so the dock never disagrees with it.
 */
import type { AnyRouter } from "@tanstack/react-router";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesktopDockItem, DesktopDockRequest } from "@t3tools/contracts/ipc";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import * as Option from "effect/Option";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { environmentPresentations, environmentSummaries } from "../state/presentation";
import { environmentProjects } from "../state/projects";
import { environmentShell } from "../state/shell";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../state/threads";

/** Statuses that keep a thread on the dock; everything else is quiet and stays off it. */
const SHOWN = new Set<DesktopDockItem["status"]>([
  "approval",
  "input",
  "request",
  "preparing",
  "working",
  "waiting",
  "failed",
  "limited",
]);

/** Needs-you first, then running, then finished. */
const ORDER: Record<DesktopDockItem["status"], number> = {
  approval: 0,
  input: 0,
  request: 0,
  failed: 1,
  limited: 1,
  working: 2,
  preparing: 2,
  waiting: 3,
  done: 4,
  idle: 5,
};

const AGENT_NAMES: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  hermes: "Hermes",
  gemini: "Gemini",
  cursor: "Cursor",
};

/** Picks the icon family from the provider instance and model names, e.g. `codex_work`. */
function classifyAgent(
  providerInstanceId: unknown,
  modelSelection: unknown,
): { agent: string; agentName: string } {
  const model =
    typeof modelSelection === "object" && modelSelection !== null
      ? String((modelSelection as { model?: unknown }).model ?? "")
      : "";
  const haystack = `${String(providerInstanceId ?? "")} ${model}`.toLowerCase();
  for (const agent of Object.keys(AGENT_NAMES)) {
    if (haystack.includes(agent)) return { agent, agentName: AGENT_NAMES[agent]! };
  }
  if (haystack.includes("gpt")) return { agent: "codex", agentName: "Codex" };
  const name = String(providerInstanceId ?? "Agent").replace(/^acpRegistry_/, "");
  return { agent: "other", agentName: name.slice(0, 40) || "Agent" };
}

/** The icon family of one thread, for colouring its conversation; null while it is unknown. */
export function agentOfThread(
  registry: AtomRegistry.AtomRegistry,
  target: { environmentId: EnvironmentId; threadId: string },
): string | null {
  const shell = registry.get(environmentShell.stateValueAtom(target.environmentId));
  if (shell.status !== "live" || Option.isNone(shell.snapshot)) return null;
  const raw = shell.snapshot.value.threads.find((thread) => thread.id === target.threadId);
  if (raw === undefined) return null;
  const thread = presentThreadShell(target.environmentId, raw, null);
  return classifyAgent(thread.providerInstanceId, thread.modelSelection).agent;
}

export function startDockPublisher(registry: AtomRegistry.AtomRegistry, router: AnyRouter) {
  const dock = window.desktopBridge?.dock;
  if (!dock) return () => {};

  const perEnvironment = new Map<EnvironmentId, ReadonlyArray<DesktopDockItem>>();
  const liveEnvironments = new Set<EnvironmentId>();
  // Conversations the desktop host keeps on the strip; they stay listed while idle.
  let kept = new Set<string>();
  const watched = new Map<EnvironmentId, () => void>();
  let lastSent = "";
  let scheduled = false;

  const flush = () => {
    scheduled = false;
    // A thread two environments both report is one conversation; the most urgent report wins.
    const seen = new Set<string>();
    const items = [...perEnvironment.values()]
      .flat()
      .sort((a, b) => ORDER[a.status] - ORDER[b.status])
      .filter((item) => {
        if (seen.has(item.threadId)) return false;
        seen.add(item.threadId);
        return true;
      });
    const payload = {
      items,
      liveEnvironmentIds: [...liveEnvironments],
      projects: projectList(),
      agents: agentList(),
    };
    const serialized = JSON.stringify(payload);
    if (serialized === lastSent) return;
    lastSent = serialized;
    void dock.publish(payload).catch(() => undefined);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  };

  /** Usage windows the provider reports itself (Claude, Codex), as what is still left. */
  const usageOf = (environmentId: EnvironmentId, providerInstanceId: unknown) => {
    const providers =
      registry.get(environmentPresentations.providersByEnvironmentAtom).get(environmentId) ?? [];
    const provider = providers.find((candidate) => candidate.instanceId === providerInstanceId);
    const windows = provider?.usageLimits?.windows ?? [];
    return windows
      .filter((window) => window.kind === "session" || window.kind === "weekly")
      .filter((window) => !window.modelIds || window.modelIds.length === 0)
      .map((window) => ({
        kind: window.kind,
        label: window.label,
        remaining: Math.round(100 - window.usedPercent),
        resetsAt: window.resetsAt ?? null,
      }));
  };

  /** Projects for the dock's "+" menu: pinned first, then the most recently changed. */
  const liveProjects = () =>
    registry
      .get(environmentProjects.projectsAtom)
      .filter((project) => !project.isScratch && !project.archivedAt);
  let projectTitles = new Map<string, string>();
  const refreshProjectTitles = () => {
    projectTitles = new Map(liveProjects().map((p) => [`${p.environmentId}/${p.id}`, p.title]));
  };
  const projectList = () => {
    const projects = liveProjects();
    return [...projects]
      .sort(
        (a, b) =>
          Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt)) ||
          String(b.updatedAt).localeCompare(String(a.updatedAt)),
      )
      .slice(0, 60)
      .map((p) => ({
        environmentId: p.environmentId,
        projectId: p.id,
        title: p.title,
        pinned: Boolean(p.pinnedAt),
      }));
  };
  const agentList = () =>
    [...registry.get(environmentPresentations.providersByEnvironmentAtom)].flatMap(
      ([environmentId, providers]) =>
        providers
          .filter(
            (provider) => provider.enabled && provider.installed && provider.models.length > 0,
          )
          .map((provider) => ({
            environmentId,
            instanceId: String(provider.instanceId),
            name: provider.displayName ?? String(provider.instanceId),
            agent: classifyAgent(provider.instanceId, null).agent,
          })),
    );

  // Threads waiting on the user: their full detail is read only while they wait, a few at a time,
  // and only when the desktop host allows it (on mains power by default).
  const MAX_WATCHED_REQUESTS = 3;
  let liveRequests = false;
  const requestWatch = new Map<string, () => void>();
  const requests = new Map<string, DesktopDockRequest>();
  const compactRequest = (projection: Parameters<typeof derivePendingThreadRequests>[0]) => {
    const pending = derivePendingThreadRequests(projection);
    const approval = pending.approvals[0];
    if (approval !== undefined) {
      const text =
        [approval.detail, approval.reason].filter(Boolean).join("\n\n") || approval.requestKind;
      return {
        kind: "approval",
        requestId: String(approval.requestId),
        text: String(text).slice(0, 1200),
      } as const;
    }
    const input = pending.userInputs[0];
    if (input !== undefined) {
      return {
        kind: "input",
        requestId: String(input.requestId),
        questions: input.questions.slice(0, 4).map((question) => ({
          id: String(question.id),
          question: String(question.question).slice(0, 600),
          options: question.options.slice(0, 8).map((option) => String(option.label)),
          multiSelect: question.multiSelect === true,
          allowCustom: question.allowCustomAnswer !== false,
        })),
      } as const;
    }
    return null;
  };
  const reconcileRequests = (
    waiting: ReadonlyArray<{ environmentId: EnvironmentId; threadId: string }>,
  ) => {
    const wanted = new Set(
      liveRequests
        ? waiting.slice(0, MAX_WATCHED_REQUESTS).map((t) => `${t.environmentId}/${t.threadId}`)
        : [],
    );
    for (const [key, stop] of requestWatch) {
      if (wanted.has(key)) continue;
      stop();
      requestWatch.delete(key);
      requests.delete(key);
    }
    for (const target of waiting) {
      const key = `${target.environmentId}/${target.threadId}`;
      if (!wanted.has(key) || requestWatch.has(key)) continue;
      const stop = registry.subscribe(
        environmentThreadDetails.quietThreadAtom({
          environmentId: target.environmentId,
          threadId: target.threadId as ThreadId,
        }),
        (detail) => {
          const next = detail === null ? null : compactRequest(detail.projection);
          const before = JSON.stringify(requests.get(key) ?? null);
          if (next === null) requests.delete(key);
          else requests.set(key, next);
          if (JSON.stringify(next) !== before) collect(target.environmentId);
        },
        { immediate: true },
      );
      requestWatch.set(key, stop);
    }
  };

  const collect = (environmentId: EnvironmentId) => {
    const shell = registry.get(environmentShell.stateValueAtom(environmentId));
    if (shell.status !== "live" || Option.isNone(shell.snapshot)) {
      perEnvironment.delete(environmentId);
      liveEnvironments.delete(environmentId);
      schedule();
      return;
    }
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    const subagentRequests = registry.get(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
    );
    const delegatedUnderParent = registry.get(environmentThreadShells.delegatedUnderParentAtom);
    liveEnvironments.add(environmentId);
    refreshProjectTitles();
    const items: Array<DesktopDockItem> = [];
    for (const raw of shell.snapshot.value.threads) {
      // Archived and settled threads leave the strip.
      if (raw.archivedAt != null || raw.settledOverride === "settled") continue;
      if (
        isShownUnderParent({ environmentId, threadId: raw.id }, raw.lineage, delegatedUnderParent)
      )
        continue;
      if (hidden.has(threadKey({ environmentId, threadId: raw.id }))) continue;
      const thread = presentThreadShell(environmentId, raw, subagentRequests.get(raw.id) ?? null);
      let status: DesktopDockItem["status"] | null = null;
      const listed = resolveThreadListStatus(thread);
      // Work only the user can finish asks no question, so the drop has nothing to answer.
      const resolved = listed === "action" ? "request" : listed;
      if (resolved === "ready") {
        if (thread.latestRun?.status === "failed") status = "failed";
        else if (hasUnseenCompletion(thread)) status = "done";
      } else if (resolved === "waiting" && thread.runtime?.status !== "running") {
        // An idle session is not work in progress.
        status = null;
      } else if (SHOWN.has(resolved as DesktopDockItem["status"])) {
        status = resolved as DesktopDockItem["status"];
      }
      if (status === null && kept.has(`${environmentId}/${raw.id}`)) status = "idle";
      if (status === null) continue;
      const agent = classifyAgent(thread.providerInstanceId, thread.modelSelection);
      const usage = usageOf(environmentId, thread.providerInstanceId);
      const project = projectTitles.get(`${environmentId}/${String(thread.projectId ?? "")}`);
      const request =
        status === "approval" || status === "input"
          ? requests.get(`${environmentId}/${raw.id}`)
          : undefined;
      items.push({
        environmentId,
        threadId: raw.id,
        title: thread.title,
        status,
        ...(project === undefined
          ? {}
          : { projectId: String(thread.projectId), projectTitle: project }),
        ...(request === undefined ? {} : { request }),
        ...agent,
        ...(usage.length > 0 ? { usage } : {}),
      });
    }
    perEnvironment.set(environmentId, items);
    reconcileRequests(
      [...perEnvironment.values()]
        .flat()
        .filter((item) => item.status === "approval" || item.status === "input")
        .map((item) => ({
          environmentId: item.environmentId as EnvironmentId,
          threadId: item.threadId,
        })),
    );
    schedule();
  };

  const watch = (environmentId: EnvironmentId) => {
    const again = () => collect(environmentId);
    const stops = [
      registry.subscribe(environmentShell.stateValueAtom(environmentId), again, {
        immediate: true,
      }),
      registry.subscribe(environmentThreadShells.pendingSubagentRequestsAtom(environmentId), again),
      registry.subscribe(environmentThreadShells.delegatedUnderParentAtom, again),
      registry.subscribe(environmentThreadShells.hiddenThreadKeysAtom, again),
      registry.subscribe(environmentPresentations.providersByEnvironmentAtom, again),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  };

  const sync = () => {
    const ids = new Set(registry.get(environmentSummaries.environmentIdsAtom));
    for (const [environmentId, stop] of watched) {
      if (ids.has(environmentId)) continue;
      stop();
      watched.delete(environmentId);
      perEnvironment.delete(environmentId);
    }
    for (const environmentId of ids) {
      if (!watched.has(environmentId)) watched.set(environmentId, watch(environmentId));
    }
    schedule();
  };

  const stopEnvironments = registry.subscribe(environmentSummaries.environmentIdsAtom, sync, {
    immediate: true,
  });
  // Renamed or new projects change both item labels and the "+" menu.
  const stopProjects = registry.subscribe(environmentProjects.projectsAtom, () => {
    for (const environmentId of watched.keys()) collect(environmentId);
  });
  const stopLooks =
    dock.onLooks?.((looks) => {
      if (looks.liveRequests === liveRequests) return;
      liveRequests = looks.liveRequests;
      for (const environmentId of watched.keys()) collect(environmentId);
    }) ?? (() => {});
  // Answers given in the drop go through the same commands as the chat's own buttons.
  const stopRespond = dock.onRespond((response) => {
    const environmentId = response.environmentId as EnvironmentId;
    const threadId = response.threadId as ThreadId;
    if (response.decision !== undefined) {
      void runAtomCommand(
        registry,
        threadEnvironment.respondToApproval,
        {
          environmentId,
          input: {
            threadId,
            requestId: response.requestId as never,
            decision: response.decision as ProviderApprovalDecision,
          },
        },
        { label: "dock:respond-to-approval", reportFailure: true, reportDefect: true },
      );
    } else if (response.answers !== undefined) {
      void runAtomCommand(
        registry,
        threadEnvironment.respondToUserInput,
        {
          environmentId,
          input: { threadId, requestId: response.requestId as never, answers: response.answers },
        },
        { label: "dock:respond-to-user-input", reportFailure: true, reportDefect: true },
      );
    }
  });
  const stopKept = dock.onKept((keys) => {
    kept = new Set(keys);
    for (const environmentId of watched.keys()) collect(environmentId);
  });
  const stopOpen = dock.onOpenThread(({ environmentId, threadId }) => {
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: environmentId as EnvironmentId, threadId: threadId as ThreadId },
    });
  });

  return () => {
    stopEnvironments();
    stopProjects();
    stopLooks();
    stopRespond();
    for (const stop of requestWatch.values()) stop();
    requestWatch.clear();
    stopKept();
    stopOpen();
    for (const stop of watched.values()) stop();
    watched.clear();
  };
}
