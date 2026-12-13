/**
 * Engines are the AI tools Zaru can hand work to (Claude Code, Codex, Cursor, Gemini...).
 * Each one runs through its own CLI on the user's subscription; Zaru never uses API keys here.
 * Claude stays the "brain": it plans, reviews and talks; other engines execute.
 */
export type EngineId = "claude" | "codex" | "cursor" | "gemini";

export type Capability =
  | "chat"
  | "reasoning"
  | "code"
  | "review"
  | "design"
  | "image"
  | "research"
  | "vision";

export type Tier = "fast" | "balanced" | "strong";

/** Whose quota a call spends, shown in Settings so the user knows what each route costs. */
export type Billing = "claude-sdk-credit" | "chatgpt-plan" | "cursor-plan" | "google-plan";

export interface ModelSpec {
  /** Stable id used in routing tables, e.g. "claude:opus", "codex:gpt-6.2-sol". */
  id: string;
  engine: EngineId;
  /** Model name passed to the CLI. */
  model: string;
  label: string;
  tier: Tier;
  capabilities: Capability[];
  billing: Billing;
}

export interface EngineStatus {
  id: EngineId;
  label: string;
  installed: boolean;
  signedIn: boolean;
  binary?: string;
  detail: string;
  /** How to make it available, when it is not. */
  setupHint?: string;
}

/** What the engine may touch: nothing, read the folder (and the web), or edit inside it. */
export type Access = "none" | "read" | "write";

export interface EngineJob {
  prompt: string;
  cwd: string;
  model: string;
  access: Access;
  systemPrompt?: string;
  timeoutMs: number;
  maxTurns?: number;
  /** Image jobs: the engine should save generated images into `cwd`. */
  image?: boolean;
  /** Skill library refs ("instagram-agent-skill/ig-reel") copied into `cwd` before the run. */
  skills?: string[];
}

export interface EngineResult {
  ok: boolean;
  text: string;
  error?: string;
  costUsd?: number;
  turns?: number;
  durationMs: number;
}

export interface EngineAdapter {
  id: EngineId;
  label: string;
  detect(): Promise<EngineStatus>;
  run(job: EngineJob): Promise<EngineResult>;
}
