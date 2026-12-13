import { RefreshCw, Route } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppSettings, EngineStatusInfo, RoutePreview, RoutingInfo } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const kindLabels: Record<string, string> = {
  quick: "Quick question",
  chat: "Conversation",
  "chat.hard": "Deep conversation",
  reasoning: "Strategy & analysis",
  design: "Design",
  code: "Write code",
  "code.hard": "Large code task",
  review: "Code review",
  image: "Image",
  research: "Research"
};

const billingLabels: Record<string, string> = {
  "claude-sdk-credit": "Claude credit",
  "chatgpt-plan": "ChatGPT plan",
  "cursor-plan": "Cursor plan",
  "google-plan": "Google plan"
};

/** Settings → Engines & routing: which AIs are connected and which one gets which task. */
export function EnginesSettings(props: {
  settings: AppSettings;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
}) {
  const [engines, setEngines] = useState<EngineStatusInfo[]>();
  const [routing, setRouting] = useState<RoutingInfo>();
  const [probe, setProbe] = useState("Придумай стратегию контента на месяц");
  const [preview, setPreview] = useState<RoutePreview | null>();
  const [checking, setChecking] = useState(false);

  async function refresh(force: boolean) {
    setChecking(true);
    try {
      const [nextEngines, nextRouting] = await Promise.all([
        zaruApi.engines.status(force),
        zaruApi.engines.routing()
      ]);
      setEngines(nextEngines);
      setRouting(nextRouting);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void refresh(false);
  }, []);

  const label = (id: string) => routing?.models.find((model) => model.id === id)?.label ?? id;
  const ready = new Set(
    (engines ?? []).filter((engine) => engine.installed && engine.signedIn).map((engine) => engine.id)
  );
  const engineOf = (id: string) => id.split(":")[0] ?? "";

  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={props.settings.smartRouting}
          onChange={(event) => void props.onUpdate({ smartRouting: event.target.checked })}
        />{" "}
        Smart routing: pick the model per task (Haiku for quick questions, Opus for hard ones)
      </label>
      {engines?.map((engine) => (
        <p key={engine.id} className="status-line">
          <span className={`signal-dot ${engine.installed && engine.signedIn ? "" : "warning"}`} />{" "}
          <strong>{engine.label}</strong> — {engine.detail}
          {engine.setupHint && <span className="muted"> · {engine.setupHint}</span>}
        </p>
      ))}
      <button disabled={checking} onClick={() => void refresh(true)}>
        <RefreshCw size={14} /> {checking ? "Checking…" : "Check engines"}
      </button>

      {routing && (
        <table className="routing-table">
          <tbody>
            {Object.entries(routing.policy).map(([kind, chain]) => (
              <tr key={kind}>
                <th>{kindLabels[kind] ?? kind}</th>
                <td>
                  {chain.map((id, index) => (
                    <span key={id} className={ready.has(engineOf(id)) ? "" : "muted"}>
                      {index > 0 && " → "}
                      {label(id)}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {routing?.file && (
        <p className="muted">
          Edit the chains in Obsidian: <span className="path-value">{routing.file}</span>. Greyed
          models are skipped until their engine is connected.
        </p>
      )}

      <form
        className="night-add"
        onSubmit={(event) => {
          event.preventDefault();
          if (!probe.trim()) return;
          void zaruApi.engines.preview(probe.trim()).then((result) => setPreview(result ?? null));
        }}
      >
        <input
          value={probe}
          onChange={(event) => setProbe(event.target.value)}
          aria-label="Try a task to see which model gets it"
        />
        <button type="submit">
          <Route size={14} /> Route
        </button>
      </form>
      {preview && (
        <p>
          {kindLabels[preview.kind] ?? preview.kind} (complexity {preview.complexity}) →{" "}
          <strong>{preview.model.label}</strong>
          {preview.fallbacks.length > 0 &&
            `, fallback: ${preview.fallbacks.map((model) => model.label).join(" → ")}`}
          <span className="muted">
            {" "}
            · {preview.reason}
            {routing &&
              ` · ${billingLabels[routing.models.find((model) => model.id === preview.model.id)?.billing ?? ""] ?? ""}`}
          </span>
        </p>
      )}
      {preview === null && <p className="muted">No connected engine can take this task.</p>}
    </>
  );
}
