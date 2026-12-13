import type { AgentRunRecord } from "@zaru/shared";
import {
  runDefaultNightTask,
  type NightTaskInput,
  type NightTaskOutput
} from "../jarvis/nightShift.js";
import type { AgentRegistry } from "./agentRegistry.js";
import { runAgent } from "./agentRunner.js";
import type { EngineHub } from "../engines/hub.js";

export type AgentCommand =
  | { kind: "create"; description: string }
  | { kind: "list" }
  | { kind: "run"; agent: string; task: string };

/** Chat and voice phrases for agents, matched locally (no Claude call). */
export function parseAgentCommand(text: string): AgentCommand | undefined {
  const trimmed = text.trim().replace(/^(?:zaru|зару)[,\s]+/i, "");
  const create =
    trimmed.match(/^(?:создай|сделай|заведи|собери)\s+(?:мне\s+)?(?:нового\s+)?агента\s*[,:—-]?\s*(.{10,})$/isu) ??
    trimmed.match(/^(?:create|make|build)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?agent\s*[,:—-]?\s*(.{10,})$/isu);
  if (create) return { kind: "create", description: create[1]!.trim() };
  if (
    /^(?:какие|покажи|список)\s+(?:у\s+меня\s+)?(?:есть\s+)?агент/iu.test(trimmed) ||
    /^(?:list|show)\s+(?:my\s+)?agents/i.test(trimmed)
  ) {
    return { kind: "list" };
  }
  const mention = trimmed.match(/^@([\p{L}\p{N}_-]+)\s*[:,—-]?\s+(.{3,})$/su);
  if (mention) return { kind: "run", agent: mention[1]!, task: mention[2]!.trim() };
  const ask = trimmed.match(
    /^(?:попроси|поручи|скажи|пусть)\s+([\p{L}\p{N}_-]+)\s*[:,—-]?\s+(.{3,})$/isu
  );
  if (ask) return { kind: "run", agent: ask[1]!, task: ask[2]!.trim() };
  return undefined;
}

/**
 * Night tasks written as "@builder: fix the failing test" go to that agent (with its
 * own tools, memory and worktree); everything else uses the default night session.
 */
export function agentAwareNightTask(context: {
  registry: AgentRegistry;
  workRoot: string;
  approvedRoots: string[];
  hub?: EngineHub;
}): (input: NightTaskInput) => Promise<NightTaskOutput> {
  return async (input) => {
    const command = parseAgentCommand(input.task);
    const agent = command?.kind === "run" ? await context.registry.find(command.agent) : undefined;
    if (!agent || command?.kind !== "run") return runDefaultNightTask(input);
    const record: AgentRunRecord = await runAgent({
      agent,
      task: command.task,
      registry: context.registry,
      workRoot: context.workRoot,
      claudeBinary: input.claudeBinary,
      approvedRoots: context.approvedRoots,
      ...(context.hub ? { hub: context.hub } : {})
    });
    const links = [
      record.report ? `Отчёт агента: [[${record.report.replace(/\.md$/, "")}]]` : "",
      record.branch ? `Ветка на ревью: \`${record.branch}\`` : ""
    ]
      .filter(Boolean)
      .join("\n");
    return {
      ok: record.status === "done",
      text: `${record.summary}\n\n${links}`,
      ...(record.status === "failed" ? { error: record.summary } : {}),
      ...(record.costUsd !== undefined ? { costUsd: record.costUsd } : {}),
      ...(record.turns !== undefined ? { turns: record.turns } : {}),
      durationMs: record.finishedAt
        ? Date.parse(record.finishedAt) - Date.parse(record.startedAt)
        : 0
    };
  };
}
