import { parseFrontmatter, toFrontmatter } from "@zaru/memory";
import type { EngineId, ModelSpec } from "./types.js";

/** Every model Zaru can route to. Cursor and Gemini model names can be edited in Routing.md. */
export const MODEL_CATALOG: ModelSpec[] = [
  { id: "claude:haiku", engine: "claude", model: "haiku", label: "Claude Haiku 5.5", tier: "fast", capabilities: ["chat", "research"], billing: "claude-sdk-credit" },
  { id: "claude:sonnet", engine: "claude", model: "sonnet", label: "Claude Sonnet 5.5", tier: "balanced", capabilities: ["chat", "reasoning", "code", "review", "design", "research", "vision"], billing: "claude-sdk-credit" },
  { id: "claude:opus", engine: "claude", model: "opus", label: "Claude Opus 5.5", tier: "strong", capabilities: ["chat", "reasoning", "code", "review", "design", "research", "vision"], billing: "claude-sdk-credit" },
  { id: "claude:fable", engine: "claude", model: "fable", label: "Claude Fable 5.2", tier: "strong", capabilities: ["chat", "reasoning", "code", "review", "design", "research", "vision"], billing: "claude-sdk-credit" },
  { id: "codex:gpt-6-luna", engine: "codex", model: "gpt-6-luna", label: "GPT-6 Luna (Codex)", tier: "fast", capabilities: ["code", "chat"], billing: "chatgpt-plan" },
  { id: "codex:gpt-6.2-sol", engine: "codex", model: "gpt-6.2-sol", label: "GPT-6.2 Sol (Codex)", tier: "balanced", capabilities: ["code", "review", "chat", "image"], billing: "chatgpt-plan" },
  { id: "codex:gpt-6.2-astra", engine: "codex", model: "gpt-6.2-astra", label: "GPT-6.2 Astra (Codex)", tier: "strong", capabilities: ["code", "review", "reasoning", "image"], billing: "chatgpt-plan" },
  { id: "codex:gpt-6.1-terra", engine: "codex", model: "gpt-6.1-terra", label: "GPT-6.1 Terra (Codex)", tier: "balanced", capabilities: ["vision", "code"], billing: "chatgpt-plan" },
  { id: "cursor:grok", engine: "cursor", model: "grok", label: "Grok (Cursor)", tier: "balanced", capabilities: ["code", "chat", "reasoning"], billing: "cursor-plan" },
  { id: "gemini:pro", engine: "gemini", model: "gemini-pro", label: "Gemini Pro", tier: "strong", capabilities: ["chat", "reasoning", "research", "vision"], billing: "google-plan" }
];

export type TaskKind =
  | "quick"
  | "chat"
  | "reasoning"
  | "design"
  | "code"
  | "review"
  | "image"
  | "research";

export type Complexity = 1 | 2 | 3;

/**
 * Who does what (the user's split): Claude thinks, designs and reviews; Codex writes
 * most code and makes images; cheap models answer quick questions. Each list is a
 * fallback chain: the first model whose engine is ready wins. `<kind>.hard` is used
 * for complexity 3.
 */
export const DEFAULT_POLICY: Record<string, string[]> = {
  quick: ["claude:haiku", "claude:sonnet"],
  chat: ["claude:sonnet", "claude:haiku"],
  "chat.hard": ["claude:opus", "claude:sonnet"],
  reasoning: ["claude:opus", "claude:sonnet"],
  design: ["claude:opus", "claude:sonnet"],
  code: ["codex:gpt-6.2-sol", "cursor:grok", "claude:sonnet"],
  "code.hard": ["codex:gpt-6.2-astra", "codex:gpt-6.2-sol", "claude:opus"],
  review: ["claude:opus", "claude:sonnet"],
  image: ["codex:gpt-6.2-sol"],
  research: ["claude:sonnet", "claude:opus"]
};

export interface TaskClassification {
  kind: TaskKind;
  complexity: Complexity;
  reason: string;
}

const PATTERNS: Array<[TaskKind, RegExp, string]> = [
  ["image", /(сгенерируй|нарисуй|создай|сделай)\s+(картинк|изображени|обложк|иллюстрац|арт|фото|превью)|generate (an |a )?(image|picture|illustration)|draw (me )?a/i, "asks for an image"],
  ["review", /(проверь|отревью|ревью|посмотри)\s+(код|pr|пулл|изменени|диф|ветк)|code review|review (the |this |my )?(code|pr|diff|changes)/i, "asks to review code"],
  ["code", /(напиши|допиши|исправь|почини|реализуй|добавь|отрефактор|перепиши)\s+.*(код|функци|скрипт|тест|баг|класс|компонент|api|эндпоинт|фичу|модуль)|\b(implement|refactor|fix the bug|write (a )?(script|function|test))\b|\.(ts|tsx|js|py|swift|go|rs)\b/i, "asks to write or change code"],
  ["design", /(дизайн|макет|ui|ux|интерфейс|лендинг|вёрстк|верстк|прототип|палитр|айдентик)|\b(design|mockup|wireframe|landing page)\b/i, "asks for design"],
  ["research", /(найди|поищи|исследуй|сравни|собери информац|что пишут)|\b(research|find out|compare|look up)\b/i, "asks to research"],
  ["reasoning", /(стратеги|архитектур|спланируй|продумай|проанализируй|почему|оцени риски|бизнес-план|разбери)|\b(strategy|architecture|analy[sz]e|trade-?offs?|plan out)\b/i, "needs reasoning"]
];

const HARD_HINTS =
  /(сложн|подробн|глубок|детальн|весь проект|архитектур|с нуля|большой|много файлов|миграц)|\b(complex|in depth|thorough|from scratch|whole (project|codebase)|large|migration)\b/i;

/** Cheap, local classification (no model call): good enough to pick a lane. */
export function classifyTask(text: string): TaskClassification {
  const trimmed = text.trim();
  for (const [kind, pattern, reason] of PATTERNS) {
    if (pattern.test(trimmed)) {
      const complexity: Complexity = HARD_HINTS.test(trimmed) || trimmed.length > 600 ? 3 : 2;
      return { kind, complexity, reason };
    }
  }
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (words <= 12 && !HARD_HINTS.test(trimmed)) {
    return { kind: "quick", complexity: 1, reason: "short question" };
  }
  const complexity: Complexity = HARD_HINTS.test(trimmed) || trimmed.length > 600 ? 3 : 2;
  return { kind: "chat", complexity, reason: complexity === 3 ? "long or deep request" : "conversation" };
}

export interface RouteDecision {
  kind: TaskKind;
  complexity: Complexity;
  model: ModelSpec;
  /** Ready models after the chosen one, in order. */
  fallbacks: ModelSpec[];
  /** Models in the chain that were skipped because their engine is not ready. */
  skipped: string[];
  reason: string;
}

export function routeTask(
  task: string | TaskClassification,
  readyEngines: Set<EngineId>,
  policy: Record<string, string[]> = DEFAULT_POLICY,
  catalog: ModelSpec[] = MODEL_CATALOG
): RouteDecision | undefined {
  const classification = typeof task === "string" ? classifyTask(task) : task;
  const key =
    classification.complexity === 3 && policy[`${classification.kind}.hard`]
      ? `${classification.kind}.hard`
      : classification.kind;
  const chain = (policy[key] ?? DEFAULT_POLICY[key] ?? DEFAULT_POLICY.chat!)
    .map((id) => catalog.find((model) => model.id === id))
    .filter((model): model is ModelSpec => Boolean(model));
  const ready = chain.filter((model) => readyEngines.has(model.engine));
  const skipped = chain.filter((model) => !readyEngines.has(model.engine)).map((model) => model.id);
  const [model, ...fallbacks] = ready;
  if (!model) return undefined;
  return {
    kind: classification.kind,
    complexity: classification.complexity,
    model,
    fallbacks,
    skipped,
    reason: `${classification.reason} → ${key}`
  };
}

// ---- Routing.md in the Vault: the editable source of truth ---------------------

export const ROUTING_FILE = "Routing.md";

export function renderRoutingNote(
  policy: Record<string, string[]> = DEFAULT_POLICY,
  catalog: ModelSpec[] = MODEL_CATALOG
): string {
  return `${toFrontmatter({
    type: "zaruRouting",
    policy,
    models: Object.fromEntries(catalog.map((model) => [model.id, model.model]))
  })}# Routing

Как Zaru выбирает модель. Для каждого типа задачи — цепочка моделей: берётся первая,
чей движок установлен и залогинен. \`.hard\` — для сложных задач.

| Тип | Когда |
| --- | --- |
| quick | короткий вопрос без размышлений |
| chat | обычный разговор |
| reasoning | стратегия, анализ, планирование |
| design | интерфейсы, макеты, визуальные решения |
| code | написать или изменить код |
| review | проверить код или изменения |
| image | сгенерировать изображение |
| research | найти и сравнить информацию |

Блок \`models\` задаёт точное имя модели для CLI: например, поменяйте \`cursor:grok\`
на точное имя модели Grok из \`cursor-agent --list-models\`.
`;
}

/** Reads policy and model-name overrides; unknown ids and empty chains are ignored. */
export function parseRoutingNote(markdown: string): {
  policy: Record<string, string[]>;
  catalog: ModelSpec[];
} {
  const { frontmatter } = parseFrontmatter(markdown);
  const known = new Set(MODEL_CATALOG.map((model) => model.id));
  const policy: Record<string, string[]> = { ...DEFAULT_POLICY };
  const rawPolicy = frontmatter.policy;
  if (rawPolicy && typeof rawPolicy === "object") {
    for (const [key, value] of Object.entries(rawPolicy as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const chain = value.filter((id): id is string => typeof id === "string" && known.has(id));
      if (chain.length) policy[key] = chain;
    }
  }
  const names =
    frontmatter.models && typeof frontmatter.models === "object"
      ? (frontmatter.models as Record<string, unknown>)
      : {};
  const catalog = MODEL_CATALOG.map((model) =>
    typeof names[model.id] === "string" && String(names[model.id]).trim()
      ? { ...model, model: String(names[model.id]).trim() }
      : model
  );
  return { policy, catalog };
}
