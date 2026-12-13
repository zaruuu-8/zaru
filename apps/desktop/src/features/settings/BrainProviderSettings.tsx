import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppSettings, ProviderStatus } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

export const providerLabels: Record<AppSettings["defaultProvider"], string> = {
  claudeCode: "Claude Code (subscription)",
  ollama: "Ollama (local)",
  openai: "OpenAI API (metered)",
  local: "Local rules only",
  demo: "Demo"
};

export function brainLabel(settings: AppSettings | undefined): string {
  if (!settings) return "Loading";
  if (settings.demoMode) return "Demo mode";
  return providerLabels[settings.defaultProvider];
}

export function BrainProviderSettings(props: {
  settings: AppSettings;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
}) {
  const [statuses, setStatuses] = useState<ProviderStatus[]>();
  const [checking, setChecking] = useState(false);
  const [claudeModel, setClaudeModel] = useState(props.settings.claudeCodeModel);
  const [ollamaModel, setOllamaModel] = useState(props.settings.ollamaModel);

  async function refresh(force: boolean) {
    setChecking(true);
    try {
      setStatuses(await zaruApi.providers.status(force));
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void refresh(false);
  }, []);

  async function commitModel(key: "claudeCodeModel" | "ollamaModel", value: string) {
    const trimmed = value.trim();
    if (!trimmed || trimmed === props.settings[key]) return;
    await props.onUpdate({ [key]: trimmed });
    await refresh(true);
  }

  return (
    <>
      <label>
        Brain{" "}
        <select
          value={props.settings.defaultProvider}
          onChange={(event) =>
            void props.onUpdate({
              defaultProvider: event.target.value as AppSettings["defaultProvider"]
            })
          }
        >
          {(["claudeCode", "ollama", "openai", "local"] as const).map((id) => (
            <option key={id} value={id}>
              {providerLabels[id]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Claude model{" "}
        <input
          value={claudeModel}
          onChange={(event) => setClaudeModel(event.target.value)}
          onBlur={() => void commitModel("claudeCodeModel", claudeModel)}
          aria-label="Claude Code model alias"
        />
      </label>
      <label>
        Ollama model{" "}
        <input
          value={ollamaModel}
          onChange={(event) => setOllamaModel(event.target.value)}
          onBlur={() => void commitModel("ollamaModel", ollamaModel)}
          aria-label="Ollama model tag"
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={props.settings.quickRepliesViaOllama}
          onChange={(event) => void props.onUpdate({ quickRepliesViaOllama: event.target.checked })}
        />{" "}
        Short replies via Ollama when it is running
      </label>
      {statuses?.map((status) => (
        <p key={status.id} className="status-line">
          <span className={`signal-dot ${status.available ? "" : "warning"}`} /> {status.label}
          {status.model ? ` · ${status.model}` : ""} — {status.detail}
        </p>
      ))}
      <button disabled={checking} onClick={() => void refresh(true)}>
        <RefreshCw size={14} /> {checking ? "Checking…" : "Check providers"}
      </button>
    </>
  );
}
