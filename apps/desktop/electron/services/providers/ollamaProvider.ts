import type {
  AIProvider,
  AIStreamEvent,
  ProviderContext,
  TextGenerationRequest
} from "@zaru/ai-core";
import { ZaruError, nowIso, type ProviderStatus } from "@zaru/shared";
import { ZARU_SYSTEM_PROMPT, formatVaultContext, recentHistory } from "./prompt.js";

export const OLLAMA_INSTALL_HINT =
  "Install Ollama (brew install ollama or ollama.com), start it, then pull the model with `ollama pull <model>`.";

export interface OllamaProviderOptions {
  baseUrl?: string | undefined;
  getModel?: () => string;
}

interface OllamaChatChunk {
  message?: { content?: string };
  done?: boolean;
  error?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  total_duration?: number;
}

export class OllamaProvider implements AIProvider {
  id = "ollama";
  capabilities = {
    streamingText: true,
    realtimeVoice: false,
    imageGeneration: false,
    embeddings: false,
    webSearch: false
  };

  private readonly baseUrl: string;

  constructor(private readonly options: OllamaProviderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? process.env.OLLAMA_HOST);
  }

  get model(): string {
    return this.options.getModel?.() ?? "qwen2.5:7b";
  }

  async *streamText(
    request: TextGenerationRequest,
    context: ProviderContext
  ): AsyncIterable<AIStreamEvent> {
    yield { type: "state", state: "thinking" };
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          messages: buildOllamaMessages(request)
        }),
        ...(context.signal ? { signal: context.signal } : {})
      });
    } catch (error) {
      if (context.signal?.aborted) return;
      throw new ZaruError(
        "NETWORK_UNAVAILABLE",
        `Ollama is not reachable at ${this.baseUrl}. ${OLLAMA_INSTALL_HINT}`,
        { cause: error instanceof Error ? error.message : String(error) }
      );
    }
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");
      throw new ZaruError(
        response.status === 404 ? "PROVIDER_NOT_CONFIGURED" : "UNKNOWN",
        response.status === 404
          ? `Ollama model "${this.model}" is not installed. Run \`ollama pull ${this.model}\`.`
          : `Ollama request failed with HTTP ${response.status}. ${text}`.trim()
      );
    }

    let receivedText = false;
    let last: OllamaChatChunk | undefined;
    try {
      for await (const chunk of readJsonLines(response.body)) {
        if (chunk.error) throw new ZaruError("UNKNOWN", `Ollama: ${chunk.error}`);
        const text = chunk.message?.content;
        if (text) {
          if (!receivedText) yield { type: "state", state: "speaking" };
          receivedText = true;
          yield { type: "textDelta", text };
        }
        if (chunk.done) last = chunk;
      }
    } catch (error) {
      if (context.signal?.aborted) return;
      throw error;
    }
    if (!receivedText) throw new ZaruError("UNKNOWN", "Ollama returned an empty response.");
    const usage: Extract<AIStreamEvent, { type: "usage" }> = {
      type: "usage",
      provider: this.id,
      model: this.model,
      costUsd: 0
    };
    if (last?.prompt_eval_count !== undefined) usage.inputTokens = last.prompt_eval_count;
    if (last?.eval_count !== undefined) usage.outputTokens = last.eval_count;
    if (last?.total_duration !== undefined)
      usage.durationMs = Math.round(last.total_duration / 1e6);
    yield usage;
    yield { type: "done", summary: "Ollama response completed." };
  }

  async status(): Promise<ProviderStatus> {
    const base = { id: "ollama" as const, label: "Ollama", model: this.model };
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(2_000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const tags = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
      const names = (tags.models ?? []).map((item) => item.name ?? item.model ?? "");
      const installed = names.some((name) => modelMatches(name, this.model));
      return {
        ...base,
        available: installed,
        detail: installed
          ? `Running at ${this.baseUrl}.`
          : `Running, but "${this.model}" is not pulled. Run \`ollama pull ${this.model}\`.`,
        checkedAt: nowIso()
      };
    } catch {
      return {
        ...base,
        available: false,
        detail: `Not reachable at ${this.baseUrl}. ${OLLAMA_INSTALL_HINT}`,
        checkedAt: nowIso()
      };
    }
  }
}

export function buildOllamaMessages(request: TextGenerationRequest) {
  return [
    {
      role: "system",
      content: `${ZARU_SYSTEM_PROMPT}\n\nLocal Vault context:\n\n${formatVaultContext(request)}`
    },
    ...recentHistory(request).map((message) => ({
      role: message.role,
      content: message.content
    })),
    { role: "user", content: request.input }
  ];
}

function modelMatches(installed: string, wanted: string): boolean {
  if (installed === wanted) return true;
  // "llama3.2" means "llama3.2:latest".
  return !wanted.includes(":") && installed === `${wanted}:latest`;
}

function normalizeBaseUrl(value: string | undefined): string {
  const raw = value?.trim() || "http://127.0.0.1:11434";
  const withScheme = /^https?:\/\//.test(raw) ? raw : `http://${raw}`;
  return withScheme.replace(/\/+$/, "");
}

async function* readJsonLines(stream: ReadableStream<Uint8Array>): AsyncIterable<OllamaChatChunk> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        yield JSON.parse(line) as OllamaChatChunk;
      } catch {
        // Skip a malformed line and keep the stream going.
      }
    }
    if (done) break;
  }
  if (buffer.trim()) {
    try {
      yield JSON.parse(buffer) as OllamaChatChunk;
    } catch {
      // Ignore a trailing partial line.
    }
  }
}
