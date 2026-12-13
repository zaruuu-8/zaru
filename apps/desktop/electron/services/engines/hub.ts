import fs from "node:fs/promises";
import path from "node:path";
import { ClaudeEngine } from "./claudeEngine.js";
import { CodexEngine } from "./codexEngine.js";
import { cursorEngine, geminiEngine } from "./cliEngines.js";
import type { SkillLibrary } from "../skills/skillLibrary.js";
import {
  DEFAULT_POLICY,
  MODEL_CATALOG,
  ROUTING_FILE,
  classifyTask,
  parseRoutingNote,
  renderRoutingNote,
  routeTask,
  type RouteDecision,
  type TaskClassification
} from "./router.js";
import type {
  EngineAdapter,
  EngineId,
  EngineJob,
  EngineResult,
  EngineStatus,
  ModelSpec
} from "./types.js";

const STATUS_TTL_MS = 60_000;

export interface RoutedResult extends EngineResult {
  model: ModelSpec;
  /** Models tried before this one that failed. */
  failed: Array<{ model: string; error: string }>;
  decision: RouteDecision;
}

/**
 * The dispatcher: knows which engines are installed and signed in, reads the routing
 * policy from the Vault, picks a model per task and falls back down the chain on failure.
 */
export class EngineHub {
  private statusCache?: { at: number; statuses: EngineStatus[] };

  constructor(
    /** Managed Vault folder holding Routing.md; undefined = built-in defaults. */
    private readonly routingRoot: () => Promise<string | undefined>,
    private readonly adapters: EngineAdapter[] = [
      new ClaudeEngine(),
      new CodexEngine(),
      cursorEngine(),
      geminiEngine()
    ],
    /** Copies a job's skills into its working folder before the run. */
    private readonly skills?: SkillLibrary
  ) {}

  get skillLibrary(): SkillLibrary | undefined {
    return this.skills;
  }

  adapter(id: EngineId): EngineAdapter | undefined {
    return this.adapters.find((adapter) => adapter.id === id);
  }

  async statuses(force = false): Promise<EngineStatus[]> {
    const cached = this.statusCache;
    if (!force && cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.statuses;
    const statuses = await Promise.all(this.adapters.map((adapter) => adapter.detect()));
    this.statusCache = { at: Date.now(), statuses };
    return statuses;
  }

  async readyEngines(): Promise<Set<EngineId>> {
    return new Set(
      (await this.statuses())
        .filter((status) => status.installed && status.signedIn)
        .map((status) => status.id)
    );
  }

  /** Policy and catalog from Routing.md (created with defaults on first use). */
  async routing(): Promise<{ policy: Record<string, string[]>; catalog: ModelSpec[]; file?: string }> {
    const root = await this.routingRoot();
    if (!root) return { policy: DEFAULT_POLICY, catalog: MODEL_CATALOG };
    const file = path.join(root, ROUTING_FILE);
    let markdown = await fs.readFile(file, "utf8").catch(() => "");
    if (!markdown) {
      markdown = renderRoutingNote();
      await fs.mkdir(root, { recursive: true });
      await fs.writeFile(file, markdown, "utf8");
    }
    return { ...parseRoutingNote(markdown), file };
  }

  async route(task: string | TaskClassification): Promise<RouteDecision | undefined> {
    const { policy, catalog } = await this.routing();
    return routeTask(task, await this.readyEngines(), policy, catalog);
  }

  /** Picks the model for `task` (or uses `forceModel`) and runs the job, falling back on failure. */
  async run(
    task: string | TaskClassification,
    job: Omit<EngineJob, "model">,
    forceModel?: string
  ): Promise<RoutedResult> {
    const { catalog } = await this.routing();
    let decision = await this.route(task);
    if (forceModel) {
      const forced = catalog.find((model) => model.id === forceModel);
      if (forced && (await this.readyEngines()).has(forced.engine)) {
        const classification = typeof task === "string" ? classifyTask(task) : task;
        decision = {
          kind: classification.kind,
          complexity: classification.complexity,
          model: forced,
          fallbacks: decision?.fallbacks.filter((model) => model.id !== forced.id) ?? [],
          skipped: [],
          reason: "chosen explicitly"
        };
      }
    }
    if (!decision) {
      throw new Error("No ready engine for this task. Check Settings → Engines.");
    }
    const failed: RoutedResult["failed"] = [];
    if (job.skills?.length && this.skills) {
      const { installed } = await this.skills.install(job.skills, job.cwd);
      job = { ...job, skills: installed };
    } else if (job.skills?.length) {
      job = { ...job, skills: [] };
    }
    for (const model of [decision.model, ...decision.fallbacks]) {
      const adapter = this.adapter(model.engine);
      if (!adapter) continue;
      const result = await adapter.run({ ...job, model: model.model });
      if (result.ok) return { ...result, model, failed, decision };
      failed.push({ model: model.id, error: result.error ?? "failed" });
      // A run that did real work and then failed (time limit, turn limit) is not retried elsewhere.
      if (result.text && result.durationMs > 60_000) return { ...result, model, failed, decision };
    }
    return {
      ok: false,
      text: "",
      error: failed.map((item) => `${item.model}: ${item.error}`).join("; "),
      durationMs: 0,
      model: decision.model,
      failed,
      decision
    };
  }
}
