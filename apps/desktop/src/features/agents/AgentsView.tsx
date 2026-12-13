import { ArrowUp, Bot, ChevronDown, GitBranch, Loader2, Plus, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AgentRunRecord, AgentSummary } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const RUN_POLL_MS = 4_000;
/** The "new agent" thread in the sidebar: the composer then describes an agent instead of a task. */
const FACTORY = "__factory__";

/**
 * Agents as conversations: pick an agent on the left, give it a task in the composer at the
 * bottom, and its runs read as a thread (your task, then the agent's result).
 */
export function AgentsView(props: { onActivityChanged: () => Promise<void> }) {
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [runs, setRuns] = useState<AgentRunRecord[]>([]);
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const threadEnd = useRef<HTMLDivElement>(null);

  async function refresh() {
    const [nextAgents, nextRuns] = await Promise.all([zaruApi.agents.list(), zaruApi.agents.runs()]);
    setAgents(nextAgents);
    setRuns(nextRuns);
    setLoaded(true);
    setSelected((current) => current ?? nextAgents[0]?.slug ?? FACTORY);
  }

  useEffect(() => {
    void refresh().catch((caught: unknown) => {
      setLoaded(true);
      setError(caught instanceof Error ? caught.message : "Could not load agents.");
    });
  }, []);

  // While a run is going, poll for its result (runs finish in the background).
  const running = runs.some((run) => run.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void refresh(), RUN_POLL_MS);
    return () => window.clearInterval(timer);
  }, [running]);

  const factory = selected === FACTORY;
  const agent = agents.find((item) => item.slug === selected);
  const thread = runs
    .filter((run) => run.slug === selected)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  useEffect(() => {
    threadEnd.current?.scrollIntoView({ block: "end" });
  }, [thread.length, selected, running]);

  async function send() {
    const text = draft.trim();
    if (busy || text.length < (factory ? 10 : 3)) return;
    setBusy(true);
    setError(undefined);
    try {
      if (factory) {
        const created = await zaruApi.agents.create(text);
        setSelected(created.slug);
      } else if (agent) {
        await zaruApi.agents.run(agent.slug, text);
      }
      setDraft("");
      await refresh();
      await props.onActivityChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Agent action failed.");
    } finally {
      setBusy(false);
    }
  }

  const canSend = !busy && draft.trim().length >= (factory ? 10 : 3) && (factory || Boolean(agent?.enabled));

  return (
    <section className="agents-chat">
      <aside className="agents-sidebar" aria-label="Agents">
        <button
          className={`agents-new ${factory ? "selected" : ""}`}
          onClick={() => setSelected(FACTORY)}
        >
          <Plus size={15} /> New agent
        </button>
        <p className="agents-sidebar-label">Your team</p>
        <div className="agents-roster">
          {agents.map((item) => {
            const active = runs.some((run) => run.slug === item.slug && run.status === "running");
            return (
              <button
                key={item.slug}
                className={item.slug === selected ? "selected" : ""}
                onClick={() => {
                  setSelected(item.slug);
                  setShowDetails(false);
                }}
                title={item.description}
              >
                <span className="agent-avatar" aria-hidden="true">
                  {item.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="agent-name">
                  <strong>{item.name}</strong>
                  <small>{item.kind === "code" ? "Code · own branch" : "Research"}</small>
                </span>
                {active && <Loader2 size={14} className="spin" aria-label="Working" />}
              </button>
            );
          })}
          {!loaded && <p className="muted">Loading agents…</p>}
          {loaded && !agents.length && <p className="muted">No agents yet. Describe one with New agent.</p>}
        </div>
        <p className="agents-sidebar-note">Each agent is a folder with AGENT.md in Zaru AI/Agents.</p>
      </aside>

      <div className="agents-thread-pane">
        <header className="agents-thread-header">
          {factory ? (
            <div>
              <h1>New agent</h1>
              <p className="muted">Describe the job; Zaru writes the agent&apos;s AGENT.md for you.</p>
            </div>
          ) : agent ? (
            <>
              <div>
                <h1>{agent.name}</h1>
                <p className="muted">
                  {agent.kind === "code" ? "Code agent · works on its own git branch" : "Research agent"} ·{" "}
                  {agent.model}
                </p>
              </div>
              <button
                className="agents-details-toggle"
                aria-expanded={showDetails}
                onClick={() => setShowDetails((value) => !value)}
              >
                Details <ChevronDown size={14} />
              </button>
            </>
          ) : null}
        </header>

        {agent && showDetails && (
          <dl className="agents-details">
            <dt>Does</dt>
            <dd>{agent.description}</dd>
            <dt>Tools</dt>
            <dd>{agent.tools.join(", ") || "none"}</dd>
            <dt>Skills</dt>
            <dd>{agent.skills.length ? agent.skills.join(", ") : "none"} · add more in AGENT.md</dd>
            {agent.workspace && (
              <>
                <dt>Project</dt>
                <dd>{agent.workspace}</dd>
              </>
            )}
            <dt>File</dt>
            <dd className="path-value">{agent.path}</dd>
          </dl>
        )}

        <div className="agents-thread" aria-live="polite">
          {!thread.length && (
            <div className="agents-empty">
              {factory ? <Sparkles size={26} /> : <Bot size={26} />}
              <h2>{factory ? "What should the new agent do?" : agent ? `What should ${agent.name} do?` : ""}</h2>
              <p className="muted">
                {factory
                  ? "For example: reads Instagram links from my Inbox, finds what works in my niche and writes a weekly content plan in my voice."
                  : agent
                    ? agent.description
                    : ""}
              </p>
              {!factory && <p className="muted">Nothing is published or sent; results land in Agents/&lt;name&gt;/Runs.</p>}
            </div>
          )}
          {thread.map((run) => (
            <div key={run.id} className="agents-turn">
              <p className="agents-bubble user">{run.task}</p>
              <div className={`agents-reply ${run.status}`}>
                <span className="agent-avatar small" aria-hidden="true">
                  {run.agentName.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  {run.status === "running" ? (
                    <p className="agents-working">
                      <Loader2 size={14} className="spin" /> Working on it…
                    </p>
                  ) : (
                    <p className="agents-answer">{run.summary}</p>
                  )}
                  <p className="agents-meta">
                    {run.status === "failed" && <span className="failed">Failed · </span>}
                    {run.branch && (
                      <>
                        <GitBranch size={12} /> {run.branch}
                        {run.review ? ` · review: ${run.review}` : ""} ·{" "}
                      </>
                    )}
                    {run.costUsd !== undefined && `~$${run.costUsd.toFixed(3)} · ${run.turns ?? "?"} turns`}
                    {run.report && ` · ${run.report}`}
                  </p>
                </div>
              </div>
            </div>
          ))}
          <div ref={threadEnd} />
        </div>

        {error && <div className="operation-error">{error}</div>}

        <form
          className="agents-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <textarea
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // Enter sends, Shift+Enter is a new line.
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={
              factory
                ? "Describe a new agent…"
                : agent
                  ? agent.enabled
                    ? `Give ${agent.name} a task…`
                    : `${agent.name} is turned off in AGENT.md`
                  : "Pick an agent"
            }
            aria-label={factory ? "New agent description" : "Task for the agent"}
            disabled={!factory && !agent?.enabled}
          />
          <button type="submit" disabled={!canSend} aria-label={factory ? "Create agent" : "Send task"}>
            {busy ? <Loader2 size={16} className="spin" /> : <ArrowUp size={16} />}
          </button>
        </form>
      </div>
    </section>
  );
}
