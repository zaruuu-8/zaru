import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot,
  Check,
  ChevronRight,
  Clapperboard,
  Cpu,
  GitMerge,
  Loader2,
  Moon,
  ShieldCheck,
  X
} from "lucide-react";
import type { AgentRunRecord, ApprovalItem, MissionSnapshot } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const REFRESH_MS = 20_000;

/** Polls the Mission Control snapshot, and refreshes at once when `signal` changes (new activity). */
export function useMissionSnapshot(signal: string | undefined) {
  const [snapshot, setSnapshot] = useState<MissionSnapshot>();
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setSnapshot(await zaruApi.mission.snapshot());
      setError(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      inFlight.current = false;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    if (signal) void refresh();
  }, [signal, refresh]);
  return { snapshot, error, refresh };
}

const KIND_LABEL: Record<ApprovalItem["kind"], string> = {
  draft: "Draft",
  agentBranch: "Code",
  codexTask: "Codex",
  computerPlan: "Mac"
};

export function ApprovalsPanel(props: {
  snapshot: MissionSnapshot | undefined;
  onDecided: () => void;
  onNavigate: (view: "content" | "agents" | "workflows") => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<{ text: string; failed: boolean }>();
  const approvals = props.snapshot?.approvals ?? [];
  const queue = (props.snapshot?.night.queue ?? []).filter((item) => item.status === "pending");

  async function decide(item: ApprovalItem, approve: boolean) {
    setBusy(`${item.id}:${approve}`);
    try {
      setNote({ text: await zaruApi.mission.decide(item.kind, item.id, approve), failed: false });
    } catch (reason) {
      setNote({ text: reason instanceof Error ? reason.message : String(reason), failed: true });
    } finally {
      setBusy(undefined);
      props.onDecided();
    }
  }

  return (
    <aside className="hud-panel mission-panel mc-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Mission control</p>
          <h2>Approvals</h2>
        </div>
        <span>{approvals.length.toString().padStart(2, "0")}</span>
      </div>

      <div className="mc-scroll">
        {approvals.map((item) => (
          <article key={`${item.kind}:${item.id}`} className={`mc-approval kind-${item.kind}`}>
            <header>
              <span className="mc-tag">{KIND_LABEL[item.kind]}</span>
              <strong title={item.title}>{item.title}</strong>
            </header>
            {item.detail && <small title={item.detail}>{item.detail}</small>}
            <div className="mc-actions">
              <button
                type="button"
                className="mc-approve"
                disabled={Boolean(busy)}
                onClick={() => void decide(item, true)}
              >
                {busy === `${item.id}:true` ? (
                  <Loader2 size={13} className="spin" />
                ) : item.kind === "agentBranch" ? (
                  <GitMerge size={13} />
                ) : (
                  <Check size={13} />
                )}
                {item.approveLabel}
              </button>
              <button
                type="button"
                className="mc-reject"
                disabled={Boolean(busy)}
                onClick={() => void decide(item, false)}
              >
                {busy === `${item.id}:false` ? <Loader2 size={13} className="spin" /> : <X size={13} />}
                {item.rejectLabel}
              </button>
            </div>
          </article>
        ))}
        {!approvals.length && (
          <p className="mc-empty">
            <ShieldCheck size={14} /> Nothing waiting for you. Drafts, agent branches and plans land here before
            anything is posted, merged or run.
          </p>
        )}
        {note && <p className={`mc-note ${note.failed ? "failed" : ""}`}>{note.text}</p>}
      </div>

      <div className="source-stack">
        <button type="button" className="mc-section-link" onClick={() => props.onNavigate("workflows")}>
          <Moon size={14} />
          <span>Tonight's queue</span>
          <strong>{queue.length}</strong>
          <ChevronRight size={13} />
        </button>
        {queue.slice(0, 3).map((item) => (
          <p key={item.text} className="mc-queue-item" title={item.text}>
            {item.text}
          </p>
        ))}
        {!queue.length && <p className="mc-queue-item muted-line">Say “поставь на ночь …” to queue work.</p>}
      </div>
    </aside>
  );
}

function runLine(run: AgentRunRecord): string {
  if (run.writer && run.reviewer) return `${run.writer} → ${run.reviewer}`;
  return run.writer ?? run.summary;
}

export function AgentsPanel(props: {
  snapshot: MissionSnapshot | undefined;
  onNavigate: (view: "agents" | "settings") => void;
}) {
  const agents = props.snapshot?.agents;
  const runs = [...(agents?.running ?? []), ...(agents?.recent ?? [])].slice(0, 6);
  const engines = props.snapshot?.engines ?? [];
  return (
    <aside className="hud-panel intelligence-panel mc-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Crew</p>
          <h2>Agents</h2>
        </div>
        <span>
          {(agents?.running.length ?? 0).toString()}/{(agents?.total ?? 0).toString()}
        </span>
      </div>
      <div className="mc-scroll">
        {runs.map((run) => (
          <button key={run.id} type="button" className="mc-run" onClick={() => props.onNavigate("agents")}>
            <span className={`mc-dot status-${run.status}`}>
              {run.status === "running" ? <Loader2 size={12} className="spin" /> : <Bot size={12} />}
            </span>
            <div>
              <strong title={run.task}>
                {run.agentName}: {run.task}
              </strong>
              <small title={run.summary}>
                {run.status === "running" ? "working…" : runLine(run)}
                {run.decision ? ` · ${run.decision}` : ""}
              </small>
            </div>
          </button>
        ))}
        {!runs.length && (
          <p className="mc-empty">
            <Bot size={14} /> No runs yet. “@builder: …” or “попроси researcher …” hands a task to an agent.
          </p>
        )}
      </div>
      <div className="source-stack">
        <p className="eyebrow">Engines</p>
        {engines.map((engine) => {
          const ready = engine.installed && engine.signedIn;
          return (
            <button
              key={engine.id}
              type="button"
              className="mc-engine"
              title={engine.detail}
              onClick={() => props.onNavigate("settings")}
            >
              <Cpu size={14} />
              <span>{engine.label}</span>
              <strong className={ready ? "ok" : engine.installed ? "warn" : "off"}>
                {ready ? "ready" : engine.installed ? "sign in" : "not installed"}
              </strong>
            </button>
          );
        })}
        {!engines.length && <p className="mc-queue-item muted-line">Checking engines…</p>}
      </div>
    </aside>
  );
}

export function MonitorStrip(props: {
  snapshot: MissionSnapshot | undefined;
  vaultLabel: string;
  calendarCount: number;
  onNavigate: (view: "workflows" | "content" | "brain" | "activity" | "agents") => void;
}) {
  const night = props.snapshot?.night;
  const content = props.snapshot?.content;
  const latest = props.snapshot?.activity[0];
  const inReview = content?.drafts.filter((draft) => draft.status === "review").length ?? 0;
  const ready = content?.drafts.filter((draft) => draft.status === "approved").length ?? 0;
  const lastNight = night?.lastRun
    ? `${night.lastRun.day}: ${night.lastRun.done} done${night.lastRun.failed ? `, ${night.lastRun.failed} failed` : ""}`
    : "no runs yet";
  const tiles = [
    {
      key: "night",
      icon: Moon,
      label: night?.running ? "Night shift · running" : "Night shift",
      detail: `${night?.queue.filter((item) => item.status === "pending").length ?? 0} queued · ${lastNight}`,
      view: "workflows" as const
    },
    {
      key: "content",
      icon: Clapperboard,
      label: content?.busy ? "Content · working" : "Content",
      detail: content?.busy
        ? content.busy
        : `${inReview} in review · ${ready} ready to post · ${content?.inboxPending ?? 0} in inbox`,
      view: "content" as const
    },
    {
      key: "agents",
      icon: Bot,
      label: "Agents",
      detail: `${props.snapshot?.agents.total ?? 0} agents · ${props.snapshot?.agents.running.length ?? 0} running`,
      view: "agents" as const
    },
    {
      key: "brain",
      icon: ShieldCheck,
      label: "Brain",
      detail: `${props.vaultLabel} · ${props.calendarCount} events today`,
      view: "brain" as const
    },
    {
      key: "activity",
      icon: ChevronRight,
      label: "Latest",
      detail: latest ? latest.summary : "No activity yet",
      view: "activity" as const
    }
  ];
  return (
    <div className="quick-actions mc-monitors">
      {tiles.map((tile) => {
        const Icon = tile.icon;
        return (
          <button key={tile.key} type="button" className="quick-action" onClick={() => props.onNavigate(tile.view)}>
            <Icon size={18} />
            <span>
              <strong>{tile.label}</strong>
              <small title={tile.detail}>{tile.detail}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        );
      })}
    </div>
  );
}
