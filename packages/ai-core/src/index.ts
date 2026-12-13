import { createDemoArtifacts } from "@zaru/artifact-sdk";
import { createId, type ArtifactRecord } from "@zaru/shared";

export type TaskClass =
  | "localDeterministic"
  | "simpleText"
  | "normalConversation"
  | "complexReasoning"
  | "webResearch"
  | "realtimeVoice"
  | "imageGeneration"
  | "vision";

export interface ProviderCapabilities {
  streamingText: boolean;
  realtimeVoice: boolean;
  imageGeneration: boolean;
  embeddings: boolean;
  webSearch: boolean;
}

export interface TextGenerationRequest {
  conversationId: string;
  input: string;
  taskClass: TaskClass;
  history?: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  context?: Array<{ title: string; path: string; excerpt: string }>;
  /** Per-request model chosen by Zaru's router (e.g. "haiku" for quick questions). */
  model?: string;
}

export interface ProviderContext {
  demoMode: boolean;
  signal?: AbortSignal;
}

export type AIStreamEvent =
  | { type: "state"; state: "thinking" | "working" | "speaking" }
  | { type: "textDelta"; text: string }
  | { type: "artifact"; artifact: ArtifactRecord }
  | { type: "memorySuggestion"; title: string; reason: string }
  | {
      type: "usage";
      provider: string;
      model?: string;
      inputTokens?: number;
      outputTokens?: number;
      costUsd?: number;
      durationMs?: number;
    }
  | { type: "done"; summary: string };

export interface RealtimeSessionRequest {
  voice: string;
  idleTimeoutSeconds: number;
}

export interface RealtimeSessionCredentials {
  unavailableReason?: string;
  clientSecret?: string;
  expiresAt?: string;
}

export interface ImageGenerationRequest {
  prompt: string;
  width: number;
  height: number;
}

export interface ImageGenerationResult {
  id: string;
  localFilePath?: string;
  placeholder?: string;
  provider: string;
  model?: string;
}

export interface EmbeddingRequest {
  input: string[];
}

export interface EmbeddingResult {
  vectors: number[][];
}

export interface AIProvider {
  id: string;
  capabilities: ProviderCapabilities;
  streamText(
    request: TextGenerationRequest,
    context: ProviderContext
  ): AsyncIterable<AIStreamEvent>;
  createRealtimeSession?(request: RealtimeSessionRequest): Promise<RealtimeSessionCredentials>;
  generateImage?(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
  createEmbeddings?(request: EmbeddingRequest): Promise<EmbeddingResult>;
}

export function classifyTask(input: string): TaskClass {
  const text = input.toLowerCase();
  if (/what time|current date|today|calculate|sum|convert/.test(text)) return "localDeterministic";
  if (/research|sources|cite|web/.test(text)) return "webResearch";
  if (/image|thumbnail|generate.*picture|edit.*photo/.test(text)) return "imageGeneration";
  if (/voice|speak|microphone/.test(text)) return "realtimeVoice";
  if (/architecture|strategy|complex|reason/.test(text)) return "complexReasoning";
  if (text.length < 80) return "simpleText";
  return "normalConversation";
}

export class DemoProvider implements AIProvider {
  id = "demo";
  capabilities: ProviderCapabilities = {
    streamingText: true,
    realtimeVoice: false,
    imageGeneration: true,
    embeddings: false,
    webSearch: true
  };

  async *streamText(
    request: TextGenerationRequest,
    context: ProviderContext
  ): AsyncIterable<AIStreamEvent> {
    yield { type: "state", state: "thinking" };
    const response =
      "Demo mode: I can help plan this locally. I will outline the launch, create artifacts, suggest a memory, and keep all activity visible without contacting a paid provider.";
    for (const token of response.split(" ")) {
      if (context.signal?.aborted) {
        yield { type: "done", summary: "Demo response cancelled." };
        return;
      }
      yield { type: "textDelta", text: `${token} ` };
      await new Promise((resolve) => setTimeout(resolve, 18));
    }
    yield { type: "state", state: "working" };
    for (const artifact of createDemoArtifacts(request.conversationId)) {
      yield { type: "artifact", artifact };
    }
    yield {
      type: "memorySuggestion",
      title: "AI study assistant project",
      reason: "Remember that the user is working on an AI study assistant?"
    };
    yield { type: "done", summary: "Demo plan, artifacts and memory suggestion created." };
  }

  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    return {
      id: createId("image"),
      placeholder: `Demo image placeholder for: ${request.prompt}`,
      provider: "demo",
      model: "demo-placeholder"
    };
  }
}

export class LocalDeterministicProvider implements AIProvider {
  id = "local";
  capabilities: ProviderCapabilities = {
    streamingText: true,
    realtimeVoice: false,
    imageGeneration: false,
    embeddings: false,
    webSearch: false
  };

  async *streamText(request: TextGenerationRequest): AsyncIterable<AIStreamEvent> {
    const now = new Date();
    const text =
      request.taskClass === "localDeterministic"
        ? `Local deterministic result: ${now.toLocaleString()} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`
        : "Local mode can handle deterministic actions, note search and formatting. Configure a provider for richer conversation.";
    yield { type: "textDelta", text };
    yield { type: "done", summary: "Local deterministic response completed." };
  }
}

export type TextProviderId = "demo" | "local" | "openai" | "claudeCode" | "ollama";

export interface ProviderRoutingInput {
  taskClass: TaskClass;
  demoMode: boolean;
  /** Primary provider chosen by the user in Settings. */
  defaultProvider: TextProviderId;
  /** Route short, simple messages to the local Ollama model when it is available. */
  quickRepliesViaOllama?: boolean;
  /** Known availability per provider. Missing means unknown and is treated as available. */
  available?: Partial<Record<TextProviderId, boolean>>;
}

/** Automatic fallback never switches to the metered OpenAI API; it must be chosen explicitly. */
const fallbackOrder: TextProviderId[] = ["claudeCode", "ollama"];

export function chooseProvider(input: ProviderRoutingInput): TextProviderId {
  const { taskClass, demoMode, defaultProvider, available = {} } = input;
  if (taskClass === "localDeterministic") return "local";
  if (demoMode || defaultProvider === "demo") return "demo";
  if (defaultProvider === "local") return "local";
  const isAvailable = (id: TextProviderId) => available[id] !== false;
  if (input.quickRepliesViaOllama && taskClass === "simpleText" && available.ollama === true) {
    return "ollama";
  }
  if (isAvailable(defaultProvider)) return defaultProvider;
  const fallback = fallbackOrder.find((id) => id !== defaultProvider && available[id] === true);
  // With nothing else ready, keep the primary so its own error explains the setup step.
  return fallback ?? defaultProvider;
}
