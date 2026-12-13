import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Brain,
  ChevronRight,
  Command,
  Cpu,
  Image,
  LayoutDashboard,
  MessageSquare,
  Mic,
  Square,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Power,
  Settings,
  Workflow,
  Bot,
  Clapperboard,
  Sun,
  GraduationCap,
  Briefcase
} from "lucide-react";
import type {
  ActivityRecord,
  AppSettings,
  ArtifactRecord,
  CompanionState,
  Conversation,
  ConversationSummary,
  MemorySearchResult,
  Message,
  PlatformCapabilities,
  VaultConnection,
  CalendarEvent
} from "@zaru/shared";
import { zaruApi } from "./zaruApi";
import { ArtifactPanel } from "../features/artifacts/ArtifactPanel";
import { BrainView } from "../features/brain/BrainView";
import { ConversationView } from "../features/conversation/ConversationView";
import { ActivityView } from "../features/activity/ActivityView";
import { ImageStudioView } from "../features/image-studio/ImageStudioView";
import { SettingsView } from "../features/settings/SettingsView";
import { CompanionCore } from "../components/CompanionCore";
import { useVoiceCommand } from "../hooks/useVoiceCommand";
import { useWakeWord } from "../hooks/useWakeWord";
import { OperationsView } from "../features/workflows/OperationsView";
import { AgentsView } from "../features/agents/AgentsView";
import { ContentView } from "../features/content/ContentView";
import { brainLabel } from "../features/settings/BrainProviderSettings";
import { TodayView } from "../features/today/TodayView";
import { StudyView } from "../features/study/StudyView";
import { CareerView } from "../features/career/CareerView";
import {
  AgentsPanel,
  ApprovalsPanel,
  MonitorStrip,
  useMissionSnapshot
} from "../features/mission/MissionControl";

type ViewId =
  | "today"
  | "study"
  | "career"
  | "home"
  | "conversations"
  | "brain"
  | "artifacts"
  | "images"
  | "workflows"
  | "agents"
  | "content"
  | "activity"
  | "settings";

const navItems: Array<{ id: ViewId; label: string; icon: typeof LayoutDashboard }> = [
  { id: "today", label: "Сегодня", icon: Sun },
  { id: "study", label: "Учёба", icon: GraduationCap },
  { id: "career", label: "Карьера", icon: Briefcase },
  { id: "home", label: "Home", icon: LayoutDashboard },
  { id: "conversations", label: "Conversations", icon: MessageSquare },
  { id: "brain", label: "Brain", icon: Brain },
  { id: "artifacts", label: "Artifacts", icon: NotebookPen },
  { id: "images", label: "Image Studio", icon: Image },
  { id: "workflows", label: "Operations", icon: Workflow },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "content", label: "Content", icon: Clapperboard },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "settings", label: "Settings", icon: Settings }
];

/** The Electron window on macOS draws its traffic lights over the top-left corner of the page. */
const MAC_WINDOW = zaruApi.runtime?.mode === "electron" && navigator.userAgent.includes("Mac");

export function App() {
  const [view, setView] = useState<ViewId>("today");
  const [settings, setSettings] = useState<AppSettings | undefined>();
  const [capabilities, setCapabilities] = useState<PlatformCapabilities | undefined>();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversation, setActiveConversation] = useState<Conversation | undefined>();
  const [artifacts, setArtifacts] = useState<ArtifactRecord[]>([]);
  const [activeArtifactId, setActiveArtifactId] = useState<string | undefined>();
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [companionState, setCompanionState] = useState<CompanionState>("idle");
  const [memoryResults, setMemoryResults] = useState<MemorySearchResult[]>([]);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [vault, setVault] = useState<VaultConnection>();
  const [calendar, setCalendar] = useState<CalendarEvent[]>([]);
  const wakeStatus = useWakeWord(settings?.wakeWordEnabled ?? false, (command) => {
    void sendMessage(command, false, true);
  });

  // «Открыть в чате» from the quick bar.
  useEffect(
    () =>
      zaruApi.quickbar.onOpenConversation((id) => {
        void loadActiveConversation(id);
        setView("conversations");
      }),
    []
  );

  useEffect(() => {
    void refreshAll();
    return zaruApi.conversations.subscribeToEvents((event) => {
      if (event.type === "companionState") setCompanionState(event.state);
      if (event.type === "artifact") {
        setActiveArtifactId(event.artifactId);
        void loadArtifacts();
      }
      if (event.type === "message" || event.type === "messageDelta") {
        void loadActiveConversation(event.conversationId);
      }
      if (event.type === "activity") void loadActivities();
    });
    // The API bridge is stable for the app lifetime; initial load should happen once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The side panel only shows where it has something: the chat that made an artifact, or the Artifacts page.
  const conversationArtifacts = useMemo(
    () => artifacts.filter((artifact) => artifact.conversationId && artifact.conversationId === activeConversation?.id),
    [artifacts, activeConversation?.id]
  );
  const activeArtifact = useMemo(
    () => artifacts.find((artifact) => artifact.id === activeArtifactId) ?? artifacts[0],
    [activeArtifactId, artifacts]
  );
  const runtimeLabel =
    zaruApi.runtime?.mode === "electron" ? "Electron bridge" : "Browser fallback";

  async function refreshAll() {
    const [
      nextSettings,
      nextCapabilities,
      nextConversations,
      nextArtifacts,
      nextActivities,
      nextVault
    ] = await Promise.all([
      zaruApi.settings.get(),
      zaruApi.app.getCapabilities(),
      zaruApi.conversations.list(),
      zaruApi.artifacts.list(),
      zaruApi.activities.list(),
      zaruApi.vault.status()
    ]);
    setSettings(nextSettings);
    setCapabilities(nextCapabilities);
    setConversations(nextConversations);
    setArtifacts(nextArtifacts);
    setActivities(nextActivities);
    setVault(nextVault);
    void zaruApi.calendar
      .today()
      .then(setCalendar)
      .catch(() => setCalendar([]));
    if (nextArtifacts[0]) setActiveArtifactId(nextArtifacts[0].id);
    if (nextConversations[0]) await loadActiveConversation(nextConversations[0].id);
  }

  async function loadActiveConversation(id: string) {
    setActiveConversation(await zaruApi.conversations.read(id));
    setConversations(await zaruApi.conversations.list());
  }

  async function loadArtifacts() {
    setArtifacts(await zaruApi.artifacts.list());
  }

  async function loadActivities() {
    setActivities(await zaruApi.activities.list());
  }

  async function createConversation() {
    const conversation = await zaruApi.conversations.create({ title: "New conversation" });
    await loadActiveConversation(conversation.id);
    setView("conversations");
  }

  async function sendMessage(text: string, allowSensitiveContext = false, speak = false) {
    if (!activeConversation) {
      const conversation = await zaruApi.conversations.create({ title: text.slice(0, 64) });
      setActiveConversation(conversation);
      await zaruApi.conversations.sendMessage({
        conversationId: conversation.id,
        text,
        allowSensitiveContext,
        speak
      });
      return;
    }
    await zaruApi.conversations.sendMessage({
      conversationId: activeConversation.id,
      text,
      allowSensitiveContext,
      speak
    });
  }

  async function searchBrain(query: string) {
    setMemoryResults(await zaruApi.memory.search({ query, limit: 12 }));
    setView("brain");
  }

  async function updateSettings(input: Partial<AppSettings>) {
    setSettings(await zaruApi.settings.update(input));
  }

  const showArtifactPanel =
    !!settings?.artifactPanelOpen &&
    ((view === "conversations" && conversationArtifacts.length > 0) || (view === "artifacts" && artifacts.length > 0));

  return (
    <div
      className={`app-shell ${MAC_WINDOW ? "mac-window" : ""} ${showArtifactPanel ? "panel-open" : ""}`}
    >
      <aside className={`nav-rail ${railCollapsed ? "collapsed" : ""}`}>
        <button className="identity" onClick={() => setView("home")} aria-label="Open Zaru home">
          <ZaruMark />
          {!railCollapsed && (
            <span>
              <strong>ZARU</strong>
              <small>INTELLIGENCE OS</small>
            </span>
          )}
        </button>
        <nav aria-label="Primary">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={view === item.id ? "active" : ""}
                onClick={() => setView(item.id)}
                title={item.label}
              >
                <Icon size={18} />
                {!railCollapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>
        <div className="rail-status">
          <div className={`status-pill ${zaruApi.runtime?.mode === "electron" ? "ok" : "warning"}`}>
            <Cpu size={14} />
            {!railCollapsed && <span>{runtimeLabel}</span>}
          </div>
          <div className="status-pill ok">
            <Cpu size={14} />
            {!railCollapsed && <span>{brainLabel(settings)}</span>}
          </div>
          <div className="status-pill">
            <Mic size={14} />
            {!railCollapsed && <span>Push to talk</span>}
          </div>
          <button
            onClick={() => void zaruApi.app.toggleVisibility()}
            aria-label="Hide Zaru"
            title="Show again with Command-Option-Z"
          >
            <Power size={16} />
            {!railCollapsed && (
              <>
                <span>Hide Zaru</span>
                <kbd>⌘⌥Z</kbd>
              </>
            )}
          </button>
          <button
            className="rail-toggle"
            onClick={() => setRailCollapsed((value) => !value)}
            aria-label="Toggle navigation rail"
          >
            {railCollapsed ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
            {!railCollapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      <main className="main-region">
        {view === "today" && (
          <TodayView
            onAsk={(text) => {
              setView("conversations");
              void sendMessage(text);
            }}
            onOpenApprovals={() => setView("home")}
            onEnableRadar={() => void updateSettings({ deadlineRadar: true })}
            onOpenStudy={() => setView("study")}
            onOpenCareer={() => setView("career")}
            cleanupEnabled={settings?.weeklyCleanup ?? false}
            onEnableCleanup={() => void updateSettings({ weeklyCleanup: true })}
          />
        )}
        {view === "career" && <CareerView onEnableScan={() => void updateSettings({ opportunityScan: true })} />}
        {view === "study" && (
          <StudyView
            onAsk={(text) => {
              setView("conversations");
              void sendMessage(text);
            }}
          />
        )}
        {view === "home" && (
          <HomeView
            companionState={companionState}
            settings={settings}
            capabilities={capabilities}
            conversations={conversations}
            artifacts={artifacts}
            activities={activities}
            onCreateConversation={createConversation}
            onSendMessage={sendMessage}
            onSearchBrain={searchBrain}
            onNavigate={setView}
            vault={vault}
            calendar={calendar}
            wakeStatus={wakeStatus}
            exchange={lastExchange(activeConversation)}
          />
        )}
        {view === "conversations" && (
          <ConversationView
            conversation={activeConversation}
            conversations={conversations}
            companionState={companionState}
            onSelectConversation={loadActiveConversation}
            onCreateConversation={createConversation}
            onSendMessage={sendMessage}
            onCancel={() =>
              activeConversation && zaruApi.conversations.cancel(activeConversation.id)
            }
            speakAllResponses={settings?.speakAllResponses ?? false}
            voiceOptions={{
              pauseMs: settings?.voicePauseMs ?? 2_200,
              conversation: settings?.voiceConversation ?? true
            }}
            onToggleSpeakAll={(next) => void updateSettings({ speakAllResponses: next })}
          />
        )}
        {view === "brain" && <BrainView initialResults={memoryResults} onSearch={searchBrain} />}
        {view === "artifacts" && (
          <section className="content-view">
            <header>
              <p className="eyebrow">Artifact Workspace</p>
              <h1>Structured outputs</h1>
            </header>
            <div className="artifact-grid">
              {artifacts.map((artifact) => (
                <button
                  key={artifact.id}
                  className="artifact-card"
                  onClick={() => {
                    setActiveArtifactId(artifact.id);
                    // Choosing an artifact shows it, even after the panel was closed.
                    if (!settings?.artifactPanelOpen) void updateSettings({ artifactPanelOpen: true });
                  }}
                >
                  <span>{artifact.type}</span>
                  <strong>{artifact.title}</strong>
                  <small>
                    v{artifact.version} · {artifact.status}
                  </small>
                </button>
              ))}
            </div>
          </section>
        )}
        {view === "images" && <ImageStudioView />}
        {view === "workflows" && settings && (
          <OperationsView
            settings={settings}
            onUpdate={updateSettings}
            onActivityChanged={loadActivities}
          />
        )}
        {view === "agents" && <AgentsView onActivityChanged={loadActivities} />}
        {view === "content" && <ContentView onActivityChanged={loadActivities} />}
        {view === "activity" && <ActivityView activities={activities} />}
        {view === "settings" && settings && capabilities && (
          <SettingsView settings={settings} capabilities={capabilities} onUpdate={updateSettings} />
        )}
      </main>

      {showArtifactPanel && (
        <ArtifactPanel
          artifact={view === "conversations" ? (conversationArtifacts.find((item) => item.id === activeArtifactId) ?? conversationArtifacts[0]) : activeArtifact}
          artifacts={view === "conversations" ? conversationArtifacts : artifacts}
          onSelect={setActiveArtifactId}
          onClose={() => void updateSettings({ artifactPanelOpen: false })}
        />
      )}
    </div>
  );
}

function HomeView(props: {
  companionState: CompanionState;
  settings: AppSettings | undefined;
  capabilities: PlatformCapabilities | undefined;
  conversations: ConversationSummary[];
  artifacts: ArtifactRecord[];
  activities: ActivityRecord[];
  onCreateConversation: () => void;
  onSendMessage: (text: string, allowSensitiveContext?: boolean, speak?: boolean) => Promise<void>;
  onSearchBrain: (query: string) => Promise<void>;
  onNavigate: (view: ViewId) => void;
  vault: VaultConnection | undefined;
  calendar: CalendarEvent[];
  wakeStatus: string;
  exchange: Exchange | undefined;
}) {
  const [prompt, setPrompt] = useState("");
  // Home is the talking screen: the reply is spoken and shown here, the chat log fills in the background.
  const voice = useVoiceCommand(
    (command) => {
      void props.onSendMessage(command, false, true);
    },
    {
      pauseMs: props.settings?.voicePauseMs ?? 2_200,
      conversation: props.settings?.voiceConversation ?? true
    }
  );
  const now = new Date();
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "2-digit",
    month: "short"
  }).format(now);
  const timeLabel = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit"
  }).format(now);
  const mission = useMissionSnapshot(props.activities[0]?.id);
  const waiting = mission.snapshot?.approvals.length ?? 0;
  const vaultLabel =
    props.vault?.status === "ready" ? `${props.vault.indexedCount} notes` : (props.vault?.status ?? "Vault offline");

  function submitPrompt() {
    if (!prompt.trim()) return;
    void props.onSendMessage(prompt.trim());
    setPrompt("");
  }

  return (
    <section className="home-grid">
      <header className="command-bar">
        <div>
          <p className="eyebrow">Mission control / local session</p>
          <strong>
            {waiting
              ? `${waiting} item${waiting === 1 ? "" : "s"} waiting for your approval.`
              : "Zaru is standing by."}
          </strong>
        </div>
        <div className="command-clock">
          <span>{dateLabel}</span>
          <strong>{timeLabel}</strong>
        </div>
        <div className={`command-health ${waiting ? "attention" : ""}`}>
          <span className="signal-dot" />{" "}
          {mission.error ? "Snapshot failed" : waiting ? "Approval needed" : "Systems nominal"}
        </div>
      </header>

      <div className="command-deck">
        <ApprovalsPanel
          snapshot={mission.snapshot}
          onDecided={() => void mission.refresh()}
          onNavigate={props.onNavigate}
        />

        <div className="core-stage">
          <div className="stage-index">ZARU / CORE-01</div>
          <CompanionCore state={voice.isListening ? "listening" : props.companionState} />
          <div className="core-readout">
            <span>Local-first</span>
            <span>{props.vault?.status === "ready" ? "Memory linked" : "Memory offline"}</span>
            <span>{props.wakeStatus}</span>
          </div>
          <form
            className={`command-composer ${voice.isListening ? "listening" : ""}`}
            onSubmit={(event) => {
              event.preventDefault();
              submitPrompt();
            }}
          >
            <button
              type="button"
              className="voice-trigger"
              onClick={voice.conversationActive ? voice.stop : voice.toggleListening}
              aria-label={voice.conversationActive ? "End voice conversation" : "Speak a command"}
              title={voice.conversationActive ? "End conversation (Esc)" : voice.status}
            >
              {voice.conversationActive ? <Square size={18} /> : <Mic size={20} />}
            </button>
            <input
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={voice.isListening ? "Listening..." : "Issue a command to Zaru"}
              aria-label="Command"
            />
            <button type="submit" aria-label="Run command">
              <Command size={18} />
            </button>
          </form>
          <p className={`voice-status centered ${voice.isListening ? "active" : ""}`}>
            <span className="signal-dot" /> {voice.status}
            {voice.conversationActive && " · Esc or ■ to end"}
          </p>
          {props.exchange && (
            <div className="home-exchange" aria-live="polite">
              <p className="home-exchange-user">{props.exchange.user}</p>
              <p className="home-exchange-reply">
                {props.exchange.reply || (props.exchange.pending ? "…" : "")}
              </p>
              <button type="button" onClick={() => props.onNavigate("conversations")}>
                Open chat log <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>

        <AgentsPanel snapshot={mission.snapshot} onNavigate={props.onNavigate} />
      </div>

      <MonitorStrip
        snapshot={mission.snapshot}
        vaultLabel={vaultLabel}
        calendarCount={props.calendar.length}
        onNavigate={props.onNavigate}
      />
    </section>
  );
}

/**
 * Zaru's mark: an orbit ring with two breaks (the core's HUD rings) around a solid "Z".
 * Static on purpose; the companion core is where Zaru shows its state.
 */
function ZaruMark() {
  return (
    <svg viewBox="0 0 64 64" className="zaru-mark" aria-hidden="true">
      <circle className="zaru-mark-orbit" cx="32" cy="32" r="27" pathLength="100" strokeDasharray="40 10" strokeDashoffset="-42.5" />
      <circle className="zaru-mark-node" cx="51.1" cy="12.9" r="3" />
      <path className="zaru-mark-z" d="M21 21.5h22L21 42.5h22" />
    </svg>
  );
}

interface Exchange {
  user: string;
  reply: string;
  pending: boolean;
}

/** The latest question and answer, shown on Home so a voice conversation stays on one screen. */
function lastExchange(conversation: Conversation | undefined): Exchange | undefined {
  const messages = conversation?.messages ?? [];
  const lastUserIndex = messages.map((message) => message.role).lastIndexOf("user");
  if (lastUserIndex < 0) return undefined;
  const text = (message: Message | undefined) =>
    (message?.content ?? [])
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("\n")
      .trim();
  const reply = messages.slice(lastUserIndex + 1).find((message) => message.role === "assistant");
  return {
    user: text(messages[lastUserIndex]),
    reply: text(reply),
    pending: reply?.status === "streaming"
  };
}
