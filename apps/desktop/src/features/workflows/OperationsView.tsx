import { useEffect, useState } from "react";
import {
  Brain,
  CalendarDays,
  Check,
  CloudUpload,
  Eye,
  Play,
  Square,
  TerminalSquare,
  X
} from "lucide-react";
import type {
  AppSettings,
  CodexTask,
  ComputerActionPlan,
  ComputerCloudAnalysis,
  ComputerInspection,
  SkillExecutionResult
} from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";
import { NightShiftPanel } from "./NightShiftPanel";

export function OperationsView(props: {
  settings: AppSettings;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
  onActivityChanged: () => Promise<void>;
}) {
  const [result, setResult] = useState<SkillExecutionResult>();
  const [computerGoal, setComputerGoal] = useState("Open TextEdit and type Zaru systems online");
  const [computerPlan, setComputerPlan] = useState<ComputerActionPlan>();
  const [inspection, setInspection] = useState<ComputerInspection>();
  const [screenQuestion, setScreenQuestion] = useState(
    "Describe what is visible and identify the safest next action."
  );
  const [cloudAnalysis, setCloudAnalysis] = useState<ComputerCloudAnalysis>();
  const [codexPrompt, setCodexPrompt] = useState(
    "Review this project and identify the highest-impact safe improvement."
  );
  const [workspace, setWorkspace] = useState(props.settings.codexRoots[0] ?? "");
  const [codexTask, setCodexTask] = useState<CodexTask>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!workspace && props.settings.codexRoots[0]) setWorkspace(props.settings.codexRoots[0]);
  }, [props.settings.codexRoots, workspace]);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(undefined);
    try {
      await action();
      await props.onActivityChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Operation failed.");
    } finally {
      setBusy(undefined);
    }
  }

  async function runRoutine(skillId: "morning.brief" | "day.plan" | "day.close") {
    await run(skillId, async () => setResult(await zaruApi.skills.run({ skillId, input: {} })));
  }

  return (
    <section className="content-view operations-view">
      <header>
        <p className="eyebrow">Operations</p>
        <h1>Skills and controlled actions</h1>
        <p className="muted">Every run is inspectable, cancellable, and recorded in Activity.</p>
      </header>

      {error && <div className="operation-error">{error}</div>}

      <NightShiftPanel
        settings={props.settings}
        onUpdate={props.onUpdate}
        onActivityChanged={props.onActivityChanged}
      />

      <section className="operation-band">
        <div className="section-heading">
          <CalendarDays size={18} />
          <div>
            <p className="eyebrow">Daily routines</p>
            <h2>Run manually</h2>
          </div>
        </div>
        <div className="routine-actions">
          <button onClick={() => void runRoutine("morning.brief")} disabled={Boolean(busy)}>
            <Play size={15} /> Morning Brief
          </button>
          <button onClick={() => void runRoutine("day.plan")} disabled={Boolean(busy)}>
            <Play size={15} /> Plan Today
          </button>
          <button onClick={() => void runRoutine("day.close")} disabled={Boolean(busy)}>
            <Play size={15} /> Close Day
          </button>
        </div>
        {result && (
          <div className="operation-output">
            <Brain size={16} />
            <div>
              <strong>{result.run.title}</strong>
              <p>{result.text}</p>
            </div>
          </div>
        )}
      </section>

      <section className="operation-band">
        <div className="section-heading">
          <Eye size={18} />
          <div>
            <p className="eyebrow">Computer assistance</p>
            <h2>Preview before execution</h2>
          </div>
        </div>
        <textarea
          value={computerGoal}
          onChange={(event) => setComputerGoal(event.target.value)}
          aria-label="Computer action goal"
        />
        <div className="button-row">
          <button
            onClick={() =>
              void run("computer-plan", async () =>
                setComputerPlan(await zaruApi.computer.createPlan(computerGoal))
              )
            }
          >
            <Play size={15} /> Prepare plan
          </button>
          <button
            onClick={() =>
              void run("inspect", async () => setInspection(await zaruApi.computer.inspect()))
            }
          >
            <Eye size={15} /> Inspect screen locally
          </button>
        </div>
        {computerPlan && (
          <div className="plan-preview">
            <strong>{computerPlan.goal}</strong>
            {computerPlan.actions.map((action, index) => (
              <p key={`${action.type}-${index}`}>
                {index + 1}. {action.label}
              </p>
            ))}
            {computerPlan.status === "waitingForPermission" && (
              <div className="button-row">
                <button
                  className="primary-action"
                  onClick={() =>
                    void run("computer-execute", async () =>
                      setComputerPlan(await zaruApi.computer.executePlan(computerPlan.id, true))
                    )
                  }
                >
                  <Check size={15} /> Approve
                </button>
                <button
                  onClick={() =>
                    void run("computer-deny", async () =>
                      setComputerPlan(await zaruApi.computer.executePlan(computerPlan.id, false))
                    )
                  }
                >
                  <X size={15} /> Deny
                </button>
              </div>
            )}
          </div>
        )}
        {inspection && (
          <div className="inspection-preview">
            {inspection.screenshotDataUrl && (
              <img
                src={inspection.screenshotDataUrl}
                alt="Current screen preview awaiting user review"
              />
            )}
            <pre>{inspection.accessibilitySummary}</pre>
            {inspection.ocrText && <pre>{inspection.ocrText}</pre>}
            {inspection.screenshotDataUrl && (
              <div className="cloud-screen-approval">
                <textarea
                  value={screenQuestion}
                  onChange={(event) => setScreenQuestion(event.target.value)}
                  aria-label="Screen analysis question"
                />
                <button
                  disabled={Boolean(busy) || !screenQuestion.trim()}
                  onClick={() =>
                    void run("screen-cloud-analysis", async () =>
                      setCloudAnalysis(await zaruApi.computer.analyze(screenQuestion))
                    )
                  }
                >
                  <CloudUpload size={15} /> Share this preview once
                </button>
              </div>
            )}
            {cloudAnalysis && <p>{cloudAnalysis.text}</p>}
          </div>
        )}
      </section>

      <section className="operation-band">
        <div className="section-heading">
          <TerminalSquare size={18} />
          <div>
            <p className="eyebrow">Codex worker</p>
            <h2>Plan, approve, implement</h2>
          </div>
        </div>
        <select value={workspace} onChange={(event) => setWorkspace(event.target.value)}>
          <option value="">Select approved workspace</option>
          {props.settings.codexRoots.map((root) => (
            <option key={root} value={root}>
              {root}
            </option>
          ))}
        </select>
        <textarea
          value={codexPrompt}
          onChange={(event) => setCodexPrompt(event.target.value)}
          aria-label="Codex task"
        />
        <div className="button-row">
          <button
            disabled={!workspace || Boolean(busy)}
            onClick={() =>
              void run("codex-plan", async () =>
                setCodexTask(await zaruApi.codex.createTask(workspace, codexPrompt))
              )
            }
          >
            <TerminalSquare size={15} /> Create read-only plan
          </button>
          {codexTask && !["completed", "cancelled", "failed"].includes(codexTask.phase) && (
            <button onClick={() => void zaruApi.codex.cancelTask(codexTask.id)}>
              <Square size={15} /> Cancel
            </button>
          )}
        </div>
        {codexTask && (
          <div className="plan-preview">
            <strong>Codex: {codexTask.phase}</strong>
            {codexTask.plan && <pre>{codexTask.plan}</pre>}
            {codexTask.output && <pre>{codexTask.output}</pre>}
            {codexTask.phase === "waitingForApproval" && (
              <div className="button-row">
                <button
                  className="primary-action"
                  onClick={() =>
                    void run("codex-approve", async () =>
                      setCodexTask(await zaruApi.codex.approveTask(codexTask.id, true))
                    )
                  }
                >
                  <Check size={15} /> Implement approved plan
                </button>
                <button
                  onClick={() =>
                    void run("codex-deny", async () =>
                      setCodexTask(await zaruApi.codex.approveTask(codexTask.id, false))
                    )
                  }
                >
                  <X size={15} /> Deny
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </section>
  );
}
