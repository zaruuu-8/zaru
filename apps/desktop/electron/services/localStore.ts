import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile, spawn } from "node:child_process";
import { createDemoArtifacts } from "@zaru/artifact-sdk";
import {
  DemoProvider,
  LocalDeterministicProvider,
  chooseProvider,
  classifyTask,
  type AIProvider,
  type TextProviderId
} from "@zaru/ai-core";
import { OPENAI_TRANSCRIPTION_MODEL, OpenAIProvider } from "@zaru/provider-openai";
import { getPlatformCapabilities } from "@zaru/computer-control";
import {
  CURRENT_SETTINGS_VERSION,
  createId,
  defaultSettings,
  nowIso,
  type ActivityRecord,
  type AppSettings,
  type ArtifactRecord,
  type Conversation,
  type ConversationEvent,
  type ConversationSummary,
  type CreateConversationInput,
  type CreateMemoryInput,
  type MemoryDocument,
  type MemorySearchInput,
  type MemorySearchResult,
  type ContextBundle,
  type MemorySource,
  type Message,
  type PermissionRecord,
  type PlatformCapabilities,
  type ProviderStatus,
  type NightStatus,
  type AgentRunRecord,
  type AgentSummary,
  type VoiceTranscribeInput,
  type VoiceTranscription,
  type VaultConnection,
  type CalendarEvent,
  type CompanionState,
  type RunSkillInput,
  type SkillDefinition,
  type SkillExecutionResult,
  type SkillRun,
  type ComputerActionPlan,
  type ComputerCloudAnalysis,
  type ComputerInspection,
  type MacPermissionStatus,
  type CodexTask,
  type LocalVoiceStatus,
  type MacPermissionKind,
  ZaruError,
  type UpdateMemoryInput,
  type UpdateSettingsInput,
  type ApprovalItem,
  type ProjectInfo,
  type VaultBackupInfo,
  type ApprovalKind,
  type MissionSnapshot,
  type TodaySnapshot,
  type StudyCardView,
  type ApplicationDetail,
  type ApplicationStatus,
  type ApplicationView,
  type CareerOverview,
  type CareerDigest,
  type NewApplicationInput,
  type StudyOverviewView,
  type StudySubjectDetail,
  type StudyTopicDetail,
  type StudyQuizQuestion,
  type BriefKind
} from "@zaru/shared";
import {
  buildMemoryMarkdown,
  defaultBrainFolders,
  parseFrontmatter,
  updateFrontmatter
} from "@zaru/memory";
import { builtinTools, toPublicTool } from "@zaru/tool-sdk";
import { assertInside, safeMarkdownName } from "../security/pathSafety.js";
import { VaultIndex, contextExcerpt } from "./vaultIndex.js";
import { listTodayCalendarEvents } from "./calendarService.js";
import { classifySkill, skillDefinitions } from "./skillRegistry.js";
import { CodexService, type CodexRuntimeEvent } from "./codexService.js";
import { ComputerService } from "./computerService.js";
import { VoiceService } from "./voiceService.js";
import { ClaudeCodeProvider } from "./providers/claudeCodeProvider.js";
import { OllamaProvider } from "./providers/ollamaProvider.js";
import { SpeechService, type SystemVoice } from "./speechService.js";
import { renderVoiceNote } from "./voiceNote.js";
import { buildGreeting } from "./greeting.js";
import { JarvisVault, dayKey, weekKey } from "./jarvis/jarvisVault.js";
import { latestNightRun, nightReportText, runNightShift, type NightRun } from "./jarvis/nightShift.js";
import { composeMorningBrief, morningDelivered } from "./jarvis/morningBrief.js";
import { composeEveningPrompt, eveningQuestion, markEveningDone } from "./jarvis/eveningReview.js";
import { composeWeeklyPrompt, markWeeklyDone, weeklyQuestion } from "./jarvis/weeklyReview.js";
import {
  EVENING_EXTRACTION_PROMPT,
  parseEveningReply,
  parseNightTaskCommand,
  parseWeeklyReply,
  WEEKLY_EXTRACTION_PROMPT
} from "./jarvis/briefs.js";
import { AgentRegistry } from "./agents/agentRegistry.js";
import { EngineHub } from "./engines/hub.js";
import { SkillLibrary } from "./skills/skillLibrary.js";
import { ContentVault, findVideoUrl } from "./content/contentVault.js";
import { MediaTools } from "./content/mediaTools.js";
import { describeMetrics, studyReference } from "./content/styleSkills.js";
import { createStyledCarousel } from "./content/styledCarousel.js";
import {
  analyzeInbox,
  createCarousel,
  weeklyPlan,
  type ContentDeps
} from "./content/contentPipeline.js";
import { classifyTask as classifyRoute, type RouteDecision } from "./engines/router.js";
import type { EngineStatus } from "./engines/types.js";
import { runAgent } from "./agents/agentRunner.js";
import { ffmpegBinary } from "./content/styleStudy.js";
import { collectApprovals, mergeAgentBranch, nightSummary, removeWorktree } from "./mission/missionControl.js";
import { AGENT_FACTORY_PROMPT, parseFactoryReply } from "./agents/agentFactory.js";
import { agentAwareNightTask, parseAgentCommand } from "./agents/agentCommands.js";
import {
  EVENING_AGENT_LABEL,
  installNightSchedule,
  MORNING_AGENT_LABEL,
  nightScheduleInstalled,
  uninstallNightSchedule,
  REMINDERS_AGENT_LABEL,
  WEEKLY_AGENT_LABEL
} from "./jarvis/nightSchedule.js";
import { syncCalendarReminders } from "./jarvis/calendarReminders.js";
import { AREAS, ProjectArchive, STATUSES } from "./projects/projectArchive.js";
import { alreadyImported, findExport, importChatgptExport, importSummary } from "./imports/chatgptImport.js";
import { importAiSessions, sessionsSummary } from "./imports/aiSessions.js";
import { importChatgptMemory, parseSaveCommand, saveText } from "./imports/saveText.js";
import {
  AUTO_ACTION_RE,
  AUTO_LIST_RE,
  applyAutoAction,
  catchUpAutoMemory,
  readReport,
  reportText,
  type AutoMemoryDeps
} from "./jarvis/autoMemory.js";
import { parseProjectCommand } from "./projects/projectCommands.js";
import {
  backupState,
  cloudCopy,
  cloudDue,
  defaultCloudDir,
  fileVersions,
  findInHistory,
  restoreFile,
  snapshot,
  snapshotDue,
  type BackupDeps
} from "./backup/vaultBackup.js";
import {
  addProject,
  connectFolder,
  projectBrief,
  projectContext,
  refreshProject,
  refreshProjects,
  type ProjectDeps
} from "./projects/projectService.js";
import { StudyLibrary, buildQuiz, gradePreview, type CardState, type Grade, type StudyCard } from "./study/studyLibrary.js";
import { cardsPrompt, cleanNotes, notesPrompt, parseCardsJson } from "./study/studyAi.js";
import {
  cleanupSummary,
  duplicateKey,
  moveToTrash,
  restoreFromTrash,
  scanVault,
  tickTask,
  untickTask,
  type CleanupItem,
  type CleanupReport
} from "./jarvis/vaultCleanup.js";

interface CleanupUndo {
  at: string;
  action: "trash" | "tick" | "pause" | "dismiss";
  item: CleanupItem;
  trashPath?: string;
}

interface CleanupResult {
  report?: CleanupReport;
  message: string;
  canUndo?: boolean;
}
import { runOpportunityScan, scanDue, SCANS_DIR } from "./jarvis/opportunityScan.js";
import { APPLICATIONS_DIR, ApplicationBook, UNKNOWN_TITLE, candidatesFromScans, careerBriefText, careerDigest, parseApplyCommand, prepareApplication, section } from "./career/applications.js";
import { DeadlineRadar, dueLabel, parseDeadlineCommand, radarWarning, type RadarItem, type RadarSource } from "./jarvis/deadlineRadar.js";
import { ReminderBook, applyReminderTap, heartbeatFile, parseReminder, repeatLabel, ringText, whenLabel, type Reminder } from "./jarvis/reminders.js";

const BRIEF_LABELS: Record<BriefKind, string> = {
  morning: MORNING_AGENT_LABEL,
  evening: EVENING_AGENT_LABEL,
  weekly: WEEKLY_AGENT_LABEL,
  reminders: REMINDERS_AGENT_LABEL
};

interface PersistedState {
  settings: AppSettings;
  conversations: Conversation[];
  artifacts: ArtifactRecord[];
  activities: ActivityRecord[];
  permissions: PermissionRecord[];
}

const demoProvider = new DemoProvider();
const localProvider = new LocalDeterministicProvider();

interface LocalStoreOptions {
  openAIApiKey?: string | undefined;
  openAIModel?: string | undefined;
  ocrBinaryPath?: string | undefined;
  claudeCodeBinary?: string | undefined;
  ollamaBaseUrl?: string | undefined;
  /** apps/desktop/native/tts/tts_server.py (or its packaged copy). */
  piperScriptPath?: string | undefined;
  /** dist-electron/night/runNight.js, started by launchd for the night shift. */
  nightRunnerPath?: string | undefined;
  /** native/media/zaru_media.swift (frames and contact sheets for reference analysis). */
  mediaSwiftPath?: string | undefined;
  /** HTML → PNG renderer from Electron main (carousel slides). */
  renderPng?: ((pages: string[]) => Promise<Buffer[]>) | undefined;
  renderPdf?: ((html: string) => Promise<Buffer>) | undefined;
}

const ANALYZE_RE = /разбери\s+(рилсы|референсы|инбокс|ссылки|видео)|analy[sz]e (the )?(reels|inbox|references)/i;
/** "Изучи референс <url> для стиля <name>" — learn a style skill from a video. */
const STUDY_RE = /(изучи|выучи|добавь)\s+(?:этот\s+)?(референс|стиль|формат)|learn (this )?(style|reference)|make (it|this) (a|into a) skill/i;
const STYLE_NAME_RE = /(?:для\s+стиля|в\s+стиль|стиль|style)\s+[«"']?([\p{L}\p{N}_-]{3,40})/iu;
const PLAN_RE = /(контент[-\s]?план|план\s+контента|план\s+постов|content plan)/i;
const CAROUSEL_RE = /^(?:zaru[,\s]+|зару[,\s]+)?(?:сделай|создай|собери|make|create)\s+(?:мне\s+)?(?:a\s+)?(?:карусел\S*|carousel)\s*(?:про|о|об|на тему|about|on)?\s*[:,—-]?\s*(.*)$/isu;

const MORNING_RE = /утренн(ий|юю|ий)\s+(бриф|сводк)|morning brief|что было за ночь|итоги ночи/i;
const EVENING_RE =
  /вечерн(ий|юю)\s+(бриф|сводк)|подвед(и|ём|ем)\s+итоги\s+дня|закр(ыть|ой|оем)\s+день|close (my )?day|evening (brief|review)/i;
const WEEKLY_RE =
  /итог(и|ов)\s+недели|подвед(и|ём|ем)\s+неделю|недельн(ый|ую)\s+(разбор|обзор|сводк)|закр(ыть|ой|оем)\s+неделю|weekly review|close (my |the )?week/i;
const REMINDER_LIST_RE = /^(?:какие|мои|покажи|список)\s+(?:у\s+меня\s+)?(?:мои\s+)?напоминани/iu;
const REMINDER_CANCEL_RE = /^(?:отмени|удали|убери|отключи|выключи)\s+(все\s+)?напоминани\S*\s*(?:про|о|об)?\s*(.*)$|^хватит\s+напоминать\s*(?:про|о|об)?\s*(.*)$/iu;
/** How often Zaru checks for reminders to ring (and refreshes its heartbeat for the launchd runner). */
const REMINDER_TICK_MS = 30_000;
/** Conversation in the app that shows what was asked through Claude Code. */
const BRIDGE_TITLE = "Claude Code ↔ Zaru";
/** Conversation that keeps what was asked in the quick bar. */
const QUICK_TITLE = "Быстрая панель";
/** Conversation that keeps what was said through Siri on the phone. */
const PHONE_TITLE = "Телефон · Siri";
const RUN_NIGHT_RE = /запусти\s+ночную\s+смену|run (the )?night shift/i;

const PROVIDER_STATUS_TTL_MS = 30_000;
/** Summoning Zaru again within this window does not repeat the spoken status. */
const GREETING_COOLDOWN_MS = 20 * 60_000;
const CALENDAR_CACHE_MS = 10 * 60_000;
const GREETING_CALENDAR_TIMEOUT_MS = 4_000;

/** "каждый день в 08:00" for a repeating reminder, "завтра в 10:00" for a one-off. */
function reminderWhen(reminder: Reminder, now: Date): string {
  return reminder.repeat ? repeatLabel(reminder.repeat) : whenLabel(new Date(reminder.at), now);
}

export class LocalStore {
  private readonly statePath: string;
  private state?: PersistedState;
  private listeners = new Set<(event: ConversationEvent) => void>();
  private abortControllers = new Map<string, AbortController>();
  private readonly openaiProvider: OpenAIProvider;
  private readonly openAIConfigured: boolean;
  private readonly openAIModel: string;
  private readonly claudeCodeProvider: ClaudeCodeProvider;
  private readonly ollamaProvider: OllamaProvider;
  private providerStatusCache?: { at: number; statuses: ProviderStatus[] } | undefined;
  private readonly speechService: SpeechService;
  private lastGreetingAt = 0;
  private calendarCache?: { at: number; events: CalendarEvent[] } | undefined;
  /** Conversations where Zaru asked the evening question and waits for the answer. */
  private readonly eveningPending = new Set<string>();
  /** Conversations where Zaru asked the weekly question and waits for the answer. */
  private readonly weeklyPending = new Set<string>();
  private nightRunning = false;
  private reminderTimer: NodeJS.Timeout | undefined;
  private autoMemoryTimer: NodeJS.Timeout | undefined;
  private autoMemoryRunning = false;
  private chatgptImporting = false;
  private backupRunning = false;
  private sessionsImporting = false;
  private backupError: string | undefined;
  private reminderTicking = false;
  private opportunityScanning = false;
  /** Reminders already said out loud this session (a failed Telegram send is retried, the voice is not). */
  private readonly spokenReminders = new Set<string>();
  /** Rings a reminder in Telegram; set while the bot runs. Resolves false when it could not send. */
  private reminderSender: ((id: string, text: string, voiceFile?: string) => Promise<boolean>) | undefined;
  /** Agent runs of this session, newest first (reports are kept in the Vault). */
  private agentRuns: AgentRunRecord[] = [];
  /** Claude, Codex, Cursor, Gemini: who is installed, and who gets which task. */
  readonly engineHub: EngineHub;
  private readonly nightRunnerPath: string | undefined;
  private readonly media: MediaTools;
  private readonly renderPng: ((pages: string[]) => Promise<Buffer[]>) | undefined;
  private readonly renderPdf: ((html: string) => Promise<Buffer>) | undefined;
  private readonly preparingApplications = new Set<string>();
  private contentBusy: string | undefined;
  private readonly ocrBinary: string;
  private vaultIndex: VaultIndex | undefined;
  private vaultStatus: VaultConnection = {
    status: "disconnected",
    managedFolder: defaultSettings.brainManagedFolder,
    isObsidianVault: false,
    noteCount: 0,
    indexedCount: 0
  };
  private skillRuns = new Map<string, SkillRun>();
  private readonly codexService = new CodexService();
  private readonly computerService: ComputerService;
  private readonly voiceService: VoiceService;

  constructor(
    private readonly userDataPath: string,
    options: LocalStoreOptions = {}
  ) {
    this.statePath = path.join(userDataPath, "database", "zaru-state.json");
    this.openaiProvider = new OpenAIProvider({
      apiKey: options.openAIApiKey,
      model: options.openAIModel
    });
    this.openAIConfigured = Boolean(options.openAIApiKey);
    this.openAIModel = options.openAIModel ?? process.env.OPENAI_MODEL ?? "gpt-5.2";
    this.claudeCodeProvider = new ClaudeCodeProvider({
      binaryPath: options.claudeCodeBinary,
      workingDirectory: path.join(userDataPath, "claude-workspace"),
      getModel: () => this.state?.settings.claudeCodeModel ?? defaultSettings.claudeCodeModel
    });
    this.nightRunnerPath = options.nightRunnerPath;
    this.renderPng = options.renderPng;
    this.renderPdf = options.renderPdf;
    this.media = new MediaTools(
      options.mediaSwiftPath ?? path.resolve(process.cwd(), "apps/desktop/native/media/zaru_media.swift"),
      path.join(userDataPath, "bin")
    );
    this.engineHub = new EngineHub(
      async () =>
        this.state
          ? path.join(await this.getBrainPath(), this.state.settings.brainManagedFolder)
          : undefined,
      undefined,
      new SkillLibrary(path.join(userDataPath, "skills", "vendor"), async () =>
        this.state
          ? [
              {
                repo: "zaru",
                dir: path.join(await this.getBrainPath(), this.state.settings.brainManagedFolder, "Skills")
              }
            ]
          : []
      )
    );
    this.speechService = new SpeechService({
      python: path.join(userDataPath, "tts-venv", "bin", "python"),
      script:
        options.piperScriptPath ?? path.resolve(process.cwd(), "apps/desktop/native/tts/tts_server.py"),
      modelsDir: path.join(userDataPath, "models", "tts"),
      kokoroDir: path.join(userDataPath, "models", "kokoro"),
      voskDir: path.join(userDataPath, "models", "vosk"),
      tempDir: path.join(userDataPath, "voice-temp")
    });
    this.ollamaProvider = new OllamaProvider({
      baseUrl: options.ollamaBaseUrl,
      getModel: () => this.state?.settings.ollamaModel ?? defaultSettings.ollamaModel
    });
    const ocrBinary =
      options.ocrBinaryPath ??
      process.env.ZARU_VISION_BINARY ??
      path.resolve(process.cwd(), "apps/desktop/native/zaru-vision");
    this.computerService = new ComputerService(userDataPath, ocrBinary);
    this.ocrBinary = ocrBinary;
    this.voiceService = new VoiceService(userDataPath);
    this.codexService.setEventListener((event) => this.recordCodexEvent(event));
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.statePath), { recursive: true });
    try {
      const raw = await fs.readFile(this.statePath, "utf8");
      const saved = JSON.parse(raw) as PersistedState;
      // Profiles from before settingsVersion: v1 already had the subscription brain fields.
      const savedVersion =
        saved.settings?.settingsVersion ?? ("claudeCodeModel" in (saved.settings ?? {}) ? 1 : 0);
      this.state = {
        ...saved,
        settings: { ...defaultSettings, ...saved.settings },
        conversations: saved.conversations ?? [],
        artifacts: saved.artifacts ?? [],
        activities: saved.activities ?? [],
        permissions: saved.permissions ?? []
      };
      await this.migrateSettings(savedVersion);
    } catch {
      this.state = this.seedState();
      await this.persist();
    }
    await this.connectDetectedVault();
    await this.ensureBrain();
    await this.startVaultIndex();
  }

  subscribe(listener: (event: ConversationEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: ConversationEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  getCapabilities(): PlatformCapabilities {
    return getPlatformCapabilities(process.platform);
  }

  async getSettings(): Promise<AppSettings> {
    return this.requireState().settings;
  }

  async updateSettings(input: UpdateSettingsInput): Promise<AppSettings> {
    const state = this.requireState();
    state.settings = mergeDefinedSettings(state.settings, input);
    if (input.launchAtLogin !== undefined) {
      const { app } = await import("electron");
      app.setLoginItemSettings({ openAtLogin: input.launchAtLogin });
    }
    await this.persist();
    for (const listener of this.settingsListeners) listener(state.settings);
    return state.settings;
  }

  private readonly settingsListeners: Array<(settings: AppSettings) => void> = [];

  /** Main-process features that follow a setting (phone access…). */
  onSettingsChanged(listener: (settings: AppSettings) => void): void {
    this.settingsListeners.push(listener);
  }

  get settings(): AppSettings {
    return this.requireState().settings;
  }

  getVaultStatus(): VaultConnection {
    return this.vaultStatus;
  }

  async connectVault(rootPath: string): Promise<VaultConnection> {
    const resolved = path.resolve(rootPath);
    const marker = path.join(resolved, ".obsidian");
    const markerStat = await fs.stat(marker).catch(() => undefined);
    if (!markerStat?.isDirectory()) {
      throw new ZaruError(
        "MEMORY_VAULT_UNAVAILABLE",
        "The selected folder is not an Obsidian Vault."
      );
    }
    this.vaultStatus = {
      status: "connecting",
      rootPath: resolved,
      managedFolder: this.requireState().settings.brainManagedFolder,
      isObsidianVault: true,
      noteCount: 0,
      indexedCount: 0
    };
    this.requireState().settings.brainVaultPath = resolved;
    await this.ensureBrain();
    await this.persist();
    await this.startVaultIndex();
    await this.log(
      "memory",
      "vault.connect",
      "completed",
      `Connected Obsidian Vault at ${resolved}.`
    );
    await this.persist();
    return this.vaultStatus;
  }

  async disconnectVault(): Promise<VaultConnection> {
    await this.vaultIndex?.close();
    this.vaultIndex = undefined;
    this.requireState().settings.brainVaultPath = undefined;
    this.vaultStatus = {
      status: "disconnected",
      managedFolder: this.requireState().settings.brainManagedFolder,
      isObsidianVault: false,
      noteCount: 0,
      indexedCount: 0
    };
    await this.persist();
    return this.vaultStatus;
  }

  async reindexVault(): Promise<VaultConnection> {
    await this.startVaultIndex();
    return this.vaultStatus;
  }

  async openMemoryInObsidian(relativePath: string): Promise<void> {
    const vault = await this.getBrainPath();
    const target = assertInside(vault, relativePath);
    const { shell } = await import("electron");
    await shell.openExternal(`obsidian://open?path=${encodeURIComponent(target)}`);
  }

  async listConversations(): Promise<ConversationSummary[]> {
    return this.requireState().conversations.map(({ messages, ...conversation }) => ({
      ...conversation,
      messageCount: messages.length
    }));
  }

  async createConversation(input: CreateConversationInput): Promise<Conversation> {
    const timestamp = nowIso();
    const conversation: Conversation = {
      id: createId("conversation"),
      title: input.title ?? "New conversation",
      createdAt: timestamp,
      updatedAt: timestamp,
      ...this.providerLabel(
        this.requireState().settings.demoMode
          ? "demo"
          : this.requireState().settings.defaultProvider
      ),
      messages: []
    };
    this.requireState().conversations.unshift(conversation);
    await this.persist();
    return conversation;
  }

  async readConversation(id: string): Promise<Conversation> {
    const conversation = this.requireState().conversations.find((item) => item.id === id);
    if (!conversation) throw new Error("Conversation not found.");
    return conversation;
  }

  async deleteConversation(id: string): Promise<void> {
    const state = this.requireState();
    state.conversations = state.conversations.filter((item) => item.id !== id);
    await this.persist();
  }

  async sendMessage(
    conversationId: string,
    text: string,
    allowSensitiveContext = false,
    speak = false
  ): Promise<void> {
    // A new request makes whatever Zaru was saying obsolete.
    this.speechService.stop();
    const conversation = await this.readConversation(conversationId);
    const timestamp = nowIso();
    const userMessage: Message = {
      id: createId("message"),
      conversationId,
      role: "user",
      content: [{ type: "text", text }],
      createdAt: timestamp,
      status: "completed"
    };
    const assistantMessage: Message = {
      id: createId("message"),
      conversationId,
      role: "assistant",
      content: [{ type: "text", text: "" }],
      createdAt: nowIso(),
      status: "streaming"
    };
    conversation.messages.push(userMessage, assistantMessage);
    conversation.title = conversation.messages.length === 2 ? autoTitle(text) : conversation.title;
    conversation.updatedAt = nowIso();
    await this.log(
      "ai",
      "conversation.sendMessage",
      "running",
      "Assistant response streaming.",
      conversationId
    );
    await this.persist();
    this.emit({ type: "message", conversationId, message: userMessage });
    this.emit({ type: "message", conversationId, message: assistantMessage });

    const controller = new AbortController();
    this.abortControllers.set(conversationId, controller);
    void this.streamResponse(
      conversation,
      assistantMessage,
      text,
      allowSensitiveContext,
      controller,
      speak
    );
  }

  cancelConversation(conversationId: string): void {
    this.speechService.stop();
    this.abortControllers.get(conversationId)?.abort();
  }

  async listArtifacts(): Promise<ArtifactRecord[]> {
    return this.requireState().artifacts;
  }

  async readArtifact(id: string): Promise<ArtifactRecord> {
    const artifact = this.requireState().artifacts.find((item) => item.id === id);
    if (!artifact) throw new Error("Artifact not found.");
    return artifact;
  }

  async exportArtifact(id: string, format: string): Promise<{ path: string; format: string }> {
    const artifact = await this.readArtifact(id);
    const exportDir = path.join(this.userDataPath, "artifacts");
    await fs.mkdir(exportDir, { recursive: true });
    const filePath = path.join(
      exportDir,
      `${safeMarkdownName(artifact.title)}.${format === "json" ? "json" : "txt"}`
    );
    await fs.writeFile(filePath, JSON.stringify(artifact, null, 2), "utf8");
    await this.log("file", "artifact.export", "completed", `Exported ${artifact.title}.`);
    return { path: filePath, format };
  }

  async listPermissions(): Promise<PermissionRecord[]> {
    return this.requireState().permissions;
  }

  async respondToPermission(
    requestId: string,
    decision: "allowOnce" | "allowForSession" | "deny"
  ): Promise<void> {
    await this.log(
      "permission",
      "permission.respond",
      "completed",
      decision === "deny" ? `Permission ${requestId} denied.` : `Permission ${requestId} approved.`
    );
  }

  async listActivities(): Promise<ActivityRecord[]> {
    return this.requireState().activities;
  }

  listSkills(): SkillDefinition[] {
    return skillDefinitions;
  }

  listSkillRuns(): SkillRun[] {
    return [...this.skillRuns.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async listCalendarEvents(): Promise<CalendarEvent[]> {
    try {
      const events = await listTodayCalendarEvents();
      this.calendarCache = { at: Date.now(), events };
      await this.log(
        "tool",
        "calendar.read",
        "completed",
        `Read ${events.length} Calendar events for today.`
      );
      await this.persist();
      return events;
    } catch (error) {
      await this.log(
        "tool",
        "calendar.read",
        "failed",
        error instanceof Error ? error.message : "Calendar read failed."
      );
      await this.persist();
      throw error;
    }
  }

  async runSkill(input: RunSkillInput): Promise<SkillExecutionResult> {
    const definition = skillDefinitions.find((skill) => skill.id === input.skillId);
    if (!definition)
      throw new ZaruError("TOOL_VALIDATION_FAILED", `Unknown skill ${input.skillId}.`);
    const run: SkillRun = {
      id: createId("skill"),
      skillId: definition.id,
      title: definition.title,
      status: "running",
      steps: [
        { label: "Validate request", status: "completed" },
        { label: "Run local sources", status: "running" },
        { label: "Produce inspectable result", status: "pending" }
      ],
      startedAt: nowIso()
    };
    this.skillRuns.set(run.id, run);
    await this.log("tool", `skill.${definition.id}`, "running", `${definition.title} started.`);
    try {
      const text = await this.executeSkill(input);
      run.steps[1] = { ...run.steps[1]!, status: "completed" };
      run.steps[2] = { ...run.steps[2]!, status: "completed" };
      run.status = "completed";
      run.summary = text;
      run.completedAt = nowIso();
      await this.log("tool", `skill.${definition.id}`, "completed", text);
      await this.persist();
      return { run, text };
    } catch (error) {
      run.status = "failed";
      run.steps[1] = { ...run.steps[1]!, status: "failed" };
      run.summary = error instanceof Error ? error.message : "Skill execution failed.";
      run.completedAt = nowIso();
      await this.log("tool", `skill.${definition.id}`, "failed", run.summary);
      await this.persist();
      throw error;
    }
  }

  cancelSkill(runId: string): void {
    const run = this.skillRuns.get(runId);
    if (!run || run.status === "completed" || run.status === "failed") return;
    run.status = "cancelled";
    run.completedAt = nowIso();
  }

  getMacPermissions(): MacPermissionStatus {
    return this.computerService.permissions();
  }

  requestMacPermission(kind: MacPermissionKind): Promise<MacPermissionStatus> {
    return this.computerService.requestPermission(kind);
  }

  async createComputerPlan(goal: string): Promise<ComputerActionPlan> {
    if (!this.requireState().settings.computerAssistanceEnabled) {
      throw new ZaruError("PERMISSION_DENIED", "Enable Computer Assistance in Settings first.");
    }
    const plan = this.computerService.createPlan(goal);
    await this.log("computer", "computer.plan", "pending", `Plan awaiting approval: ${plan.goal}`);
    await this.persist();
    return plan;
  }

  listComputerPlans(): ComputerActionPlan[] {
    return this.computerService.listPlans();
  }

  async inspectComputer(): Promise<ComputerInspection> {
    if (!this.requireState().settings.computerAssistanceEnabled) {
      throw new ZaruError("PERMISSION_DENIED", "Enable Computer Assistance in Settings first.");
    }
    const inspection = await this.computerService.inspect();
    await this.log(
      "computer",
      "computer.inspect",
      "completed",
      "Captured a local screen preview, OCR, and accessibility summary."
    );
    await this.persist();
    return inspection;
  }

  async analyzeComputerInspection(
    question: string,
    approved: boolean
  ): Promise<ComputerCloudAnalysis> {
    if (!approved) {
      throw new ZaruError(
        "PERMISSION_DENIED",
        "Screen sharing requires approval for each individual request."
      );
    }
    const inspection = this.computerService.getLastInspection();
    if (!inspection?.screenshotDataUrl) {
      throw new ZaruError(
        "TOOL_VALIDATION_FAILED",
        "Inspect the screen locally and review its preview before sharing it."
      );
    }
    const text = await this.openaiProvider.analyzeImage({
      imageDataUrl: inspection.screenshotDataUrl,
      question
    });
    const result = { text, analyzedAt: nowIso() };
    await this.log(
      "computer",
      "computer.screen.cloudAnalysis",
      "completed",
      "Shared one approved screen preview with OpenAI and received an analysis."
    );
    await this.persist();
    return result;
  }

  async executeComputerPlan(planId: string, approved: boolean): Promise<ComputerActionPlan> {
    const plan = await this.computerService.execute(planId, approved);
    await this.log(
      "computer",
      "computer.execute",
      plan.status === "completed" ? "completed" : "cancelled",
      plan.status === "completed"
        ? `Completed computer plan: ${plan.goal}`
        : `Cancelled computer plan: ${plan.goal}`
    );
    await this.persist();
    return plan;
  }

  listCodexTasks(): CodexTask[] {
    return this.codexService.list();
  }

  async createCodexTask(workspace: string, prompt: string): Promise<CodexTask> {
    await this.log("tool", "codex.plan", "running", `Codex is planning in ${workspace}.`);
    try {
      const task = await this.codexService.create(
        workspace,
        prompt,
        this.requireState().settings.codexRoots
      );
      await this.log("tool", "codex.plan", "completed", `Codex plan is ready for ${workspace}.`);
      await this.persist();
      return task;
    } catch (error) {
      await this.log(
        "tool",
        "codex.plan",
        "failed",
        error instanceof Error ? error.message : "Codex planning failed."
      );
      await this.persist();
      throw error;
    }
  }

  async approveCodexTask(taskId: string, approved: boolean): Promise<CodexTask> {
    const task = await this.codexService.approve(taskId, approved);
    await this.log(
      "tool",
      "codex.implement",
      task.phase === "completed"
        ? "completed"
        : task.phase === "cancelled"
          ? "cancelled"
          : "failed",
      task.phase === "completed" ? "Codex implementation completed." : `Codex task ${task.phase}.`
    );
    await this.persist();
    return task;
  }

  cancelCodexTask(taskId: string): CodexTask {
    return this.codexService.cancel(taskId);
  }

  async addCodexRoot(rootPath: string): Promise<AppSettings> {
    const resolved = path.resolve(rootPath);
    const settings = this.requireState().settings;
    if (!settings.codexRoots.includes(resolved))
      settings.codexRoots = [...settings.codexRoots, resolved];
    await this.persist();
    return settings;
  }

  async transcribeVoice(input: VoiceTranscribeInput): Promise<VoiceTranscription> {
    const bytes = Buffer.from(input.audioBase64, "base64");
    if (bytes.byteLength === 0 || bytes.byteLength > 8_000_000) {
      throw new ZaruError(
        "VOICE_CONNECTION_FAILED",
        "Voice recording must be between 1 byte and 8 MB."
      );
    }

    const startedAt = Date.now();
    const settings = this.requireState().settings;
    await this.log(
      "ai",
      "voice.transcribe",
      "running",
      `Transcribing a short voice command with ${settings.sttProvider}.`
    );
    try {
      if (settings.sttProvider === "local") {
        try {
          const result = await this.voiceService.transcribe(input, this.sttOptions());
          await this.log(
            "ai",
            "voice.transcribe",
            "completed",
            "Voice command transcribed locally without retaining audio."
          );
          await this.persist();
          return result;
        } catch (error) {
          if (input.localOnly || !settings.cloudVoiceFallback || !this.openAIConfigured)
            throw error;
          await this.log(
            "ai",
            "voice.fallback",
            "running",
            `Local transcription failed (${errorMessage(error)}); using approved OpenAI fallback.`
          );
        }
      }
      if (!this.openAIConfigured) {
        throw new ZaruError(
          "PROVIDER_NOT_CONFIGURED",
          "OpenAI is not configured for voice fallback."
        );
      }
      const text = await this.openaiProvider.transcribeAudio({ bytes, mimeType: input.mimeType });
      const result = {
        text,
        model: OPENAI_TRANSCRIPTION_MODEL,
        durationMs: Date.now() - startedAt
      };
      await this.log(
        "ai",
        "voice.transcribe",
        "completed",
        "Voice command transcribed by OpenAI without retaining audio."
      );
      await this.persist();
      return result;
    } catch (error) {
      await this.log(
        "ai",
        "voice.transcribe",
        "failed",
        `Voice transcription failed: ${errorMessage(error)}. No audio was retained.`
      );
      await this.persist();
      throw error;
    }
  }

  getLocalVoiceStatus(): Promise<LocalVoiceStatus> {
    return this.voiceService.status(this.sttOptions());
  }

  private sttOptions() {
    const settings = this.requireState().settings;
    return {
      model: settings.sttModel,
      vocabulary: settings.sttVocabulary,
      ...(settings.whisperModelPath ? { legacyModelPath: settings.whisperModelPath } : {})
    };
  }

  async installLocalVoiceModel(): Promise<LocalVoiceStatus> {
    const status = await this.voiceService.installModel();
    await this.log(
      "system",
      "voice.model.install",
      "completed",
      `Verified local speech model: ${status.modelName}.`
    );
    await this.persist();
    return status;
  }

  async createMemory(input: CreateMemoryInput): Promise<MemoryDocument> {
    await this.ensureBrain();
    const managedFolder = this.requireState().settings.brainManagedFolder;
    const requestedFolder = normaliseManagedFolder(input.folder);
    const document = buildMemoryMarkdown({
      ...input,
      folder: path.posix.join(managedFolder, requestedFolder)
    });
    const vault = await this.getBrainPath();
    const availablePath = await nextAvailableMemoryPath(vault, document.path);
    document.path = availablePath;
    const target = assertInside(vault, availablePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, document.markdown, "utf8");
    await this.log("memory", "memory.create", "completed", `Created memory ${document.title}.`);
    return document;
  }

  async readMemory(relativePath: string): Promise<MemoryDocument> {
    const vault = await this.getBrainPath();
    const target = assertInside(vault, relativePath);
    const markdown = await fs.readFile(target, "utf8");
    const parsed = parseFrontmatter(markdown);
    const title = String(parsed.frontmatter.title ?? path.basename(relativePath, ".md"));
    return {
      id: String(parsed.frontmatter.id ?? relativePath),
      path: relativePath,
      title,
      markdown,
      frontmatter: parsed.frontmatter,
      updatedAt: String(parsed.frontmatter.updated_at ?? nowIso())
    };
  }

  async updateMemory(input: UpdateMemoryInput): Promise<MemoryDocument> {
    this.assertManagedMemory(input.path);
    const existing = await this.readMemory(input.path);
    const parsed = parseFrontmatter(existing.markdown);
    const updatedAt = nowIso();
    const title = input.title ?? existing.title;
    const body = input.markdown ?? parsed.body;
    const markdown = updateFrontmatter(existing.markdown, {
      title,
      status: input.status ?? parsed.frontmatter.status ?? "active",
      updated_at: updatedAt
    });
    const nextMarkdown = input.markdown
      ? replaceMarkdownBody(markdown, body.startsWith("#") ? body : `# ${title}\n\n${body}`)
      : markdown;
    const vault = await this.getBrainPath();
    const target = assertInside(vault, input.path);
    await this.backupFile(input.path);
    await fs.writeFile(target, nextMarkdown, "utf8");
    await this.log("memory", "memory.update", "completed", `Updated memory ${title}.`);
    return this.readMemory(input.path);
  }

  async removeMemory(relativePath: string): Promise<void> {
    this.assertManagedMemory(relativePath);
    const vault = await this.getBrainPath();
    const target = assertInside(vault, relativePath);
    const trashDirectory = assertInside(
      vault,
      path.join(this.requireState().settings.brainManagedFolder, ".trash")
    );
    await fs.mkdir(trashDirectory, { recursive: true });
    const trashPath = path.join(trashDirectory, `${Date.now()}-${path.basename(relativePath)}`);
    await fs.rename(target, trashPath);
    await this.log(
      "memory",
      "memory.remove",
      "completed",
      `Moved memory ${relativePath} to Zaru trash.`
    );
  }

  async searchMemory(input: MemorySearchInput): Promise<MemorySearchResult[]> {
    if (!this.vaultIndex) await this.startVaultIndex();
    return this.vaultIndex?.search(input) ?? [];
  }

  listTools() {
    return builtinTools.map(toPublicTool);
  }

  private seedState(): PersistedState {
    const timestamp = nowIso();
    const conversationId = createId("conversation");
    const conversation: Conversation = {
      id: conversationId,
      title: "AI study assistant launch",
      createdAt: timestamp,
      updatedAt: timestamp,
      provider: "demo",
      model: "demo-stream",
      messages: [
        {
          id: createId("message"),
          conversationId,
          role: "user",
          content: [{ type: "text", text: "Help me plan a launch for a new AI study assistant." }],
          createdAt: timestamp,
          status: "completed"
        }
      ]
    };
    return {
      settings: { ...defaultSettings, brainVaultPath: path.join(this.userDataPath, "Zaru Brain") },
      conversations: [conversation],
      artifacts: createDemoArtifacts(conversationId),
      activities: [
        {
          id: createId("activity"),
          category: "system",
          action: "demo.seed",
          status: "completed",
          summary: "Seeded demo conversation, artifacts and local Brain.",
          startedAt: timestamp,
          completedAt: timestamp
        }
      ],
      permissions: [
        {
          id: createId("permission"),
          scope: "memory.write",
          level: "askEveryTime",
          reason: "Default memory safety preference.",
          createdAt: timestamp,
          updatedAt: timestamp
        }
      ]
    };
  }

  private async streamResponse(
    conversation: Conversation,
    assistantMessage: Message,
    text: string,
    allowSensitiveContext: boolean,
    controller: AbortController,
    speak = false
  ): Promise<void> {
    try {
      const taskClass = classifyTask(text);
      const settings = this.requireState().settings;
      const providerId = chooseProvider({
        taskClass,
        demoMode: settings.demoMode,
        defaultProvider: settings.defaultProvider,
        quickRepliesViaOllama: settings.quickRepliesViaOllama,
        available: await this.providerAvailability()
      });
      const provider = this.providerFor(providerId);
      Object.assign(conversation, this.providerLabel(providerId));
      const jarvisReply = await this.tryJarvisCommand(conversation.id, text);
      if (jarvisReply !== undefined) {
        const content = assistantMessage.content[0];
        if (content?.type === "text") content.text = jarvisReply;
        assistantMessage.status = "completed";
        conversation.updatedAt = nowIso();
        await this.persist();
        this.emit({ type: "message", conversationId: conversation.id, message: assistantMessage });
        this.emit({ type: "companionState", state: "idle" });
        this.speakReply(assistantMessage, speak);
        return;
      }
      const routedSkill = classifySkill(text);
      if (routedSkill && routedSkill !== "codex.task" && routedSkill !== "computer.assist") {
        this.emit({ type: "companionState", state: "working", label: routedSkill });
        const result = await this.runSkill({
          skillId: routedSkill,
          input:
            routedSkill === "vault.search"
              ? { query: text }
              : routedSkill === "memory.capture"
                ? { text }
                : {}
        });
        const content = assistantMessage.content[0];
        if (content?.type === "text") content.text = result.text;
        assistantMessage.status = "completed";
        assistantMessage.metadata = { skillRun: result.run };
        conversation.updatedAt = nowIso();
        await this.persist();
        this.emit({ type: "message", conversationId: conversation.id, message: assistantMessage });
        this.emit({ type: "companionState", state: "idle" });
        this.speakReply(assistantMessage, speak);
        return;
      }
      const computerResult = await this.tryComputerCommand(text, conversation.id);
      if (computerResult) {
        const content = assistantMessage.content[0];
        if (content?.type === "text") content.text = computerResult;
        assistantMessage.status = "completed";
        conversation.updatedAt = nowIso();
        await this.persist();
        this.emit({ type: "message", conversationId: conversation.id, message: assistantMessage });
        this.emit({ type: "companionState", state: "idle" });
        this.speakReply(assistantMessage, speak);
        return;
      }
      const contextBundle = await this.buildContextBundle(text, allowSensitiveContext);
      assistantMessage.metadata = {
        ...(assistantMessage.metadata ?? {}),
        memorySources: contextBundle.sources,
        omittedSensitiveCount: contextBundle.omittedSensitiveCount,
        originalQuery: text
      };
      const routedModel =
        provider.id === "claudeCode" ? await this.chatModelFor(text, conversation.id) : undefined;
      if (routedModel) conversation.model = routedModel;
      for await (const event of provider.streamText(
        {
          conversationId: conversation.id,
          input: text,
          ...(routedModel ? { model: routedModel } : {}),
          taskClass,
          history: toProviderHistory(conversation.messages.slice(0, -2)),
          context: contextBundle.sources.map((source) => ({
            title: source.title,
            path: source.path,
            excerpt: source.excerpt
          }))
        },
        { demoMode: this.requireState().settings.demoMode, signal: controller.signal }
      )) {
        if (event.type === "state") this.emit({ type: "companionState", state: event.state });
        if (event.type === "textDelta") {
          const content = assistantMessage.content[0];
          if (content?.type === "text") content.text += event.text;
          this.emit({
            type: "messageDelta",
            conversationId: conversation.id,
            messageId: assistantMessage.id,
            text: event.text
          });
        }
        if (event.type === "artifact") {
          this.requireState().artifacts.unshift(event.artifact);
          this.emit({
            type: "artifact",
            conversationId: conversation.id,
            artifactId: event.artifact.id
          });
        }
        if (event.type === "usage") {
          assistantMessage.metadata = { ...(assistantMessage.metadata ?? {}), usage: event };
          await this.log(
            "ai",
            "provider.usage",
            "completed",
            formatUsage(event),
            conversation.id
          );
        }
        if (event.type === "memorySuggestion") {
          this.emit({ type: "companionState", state: "waitingForPermission", label: event.reason });
        }
      }
      assistantMessage.status = controller.signal.aborted ? "cancelled" : "completed";
      conversation.updatedAt = nowIso();
      await this.log(
        "ai",
        "conversation.stream",
        "completed",
        `${provider.id} stream finished.`,
        conversation.id
      );
      await this.persist();
      this.emit({ type: "message", conversationId: conversation.id, message: assistantMessage });
      this.emit({ type: "companionState", state: "idle" });
      if (assistantMessage.status === "completed") this.speakReply(assistantMessage, speak);
    } catch (error) {
      assistantMessage.status = "failed";
      const message = error instanceof Error ? error.message : "Unknown stream failure.";
      // Setup problems should be re-checked on the next message, not cached as "ready".
      this.providerStatusCache = undefined;
      const content = assistantMessage.content[0];
      if (content?.type === "text") {
        content.text =
          conversation.provider === "openai" &&
          (message.includes("quota") || message.includes("billing"))
            ? "OpenAI is connected, but this project has no available quota or billing is not active. Switch the brain to Claude Code or Ollama in Settings, or add billing in the OpenAI dashboard."
            : `I could not complete the provider request: ${message}`;
      }
      await this.log("ai", "conversation.stream", "failed", message);
      this.emit({
        type: "error",
        conversationId: conversation.id,
        code: "UNKNOWN",
        message: "The assistant stream failed."
      });
      this.emit({ type: "message", conversationId: conversation.id, message: assistantMessage });
      await this.persist();
      if (speak) void this.speak("Не получилось выполнить запрос. Подробности в чате.");
    } finally {
      this.abortControllers.delete(conversation.id);
    }
  }

  private async tryComputerCommand(
    text: string,
    conversationId: string
  ): Promise<string | undefined> {
    const match = text.match(/(?:open|launch|start|открой|запусти)\s+([a-zа-я0-9 ._-]{2,40})/i);
    if (!match) return undefined;
    const appName = normaliseAppName(match[1]);
    if (!appName) return undefined;
    if (!this.requireState().settings.computerAssistanceEnabled) {
      await this.log(
        "permission",
        "computer.assistance.blocked",
        "pending",
        `Computer assistance is disabled for ${appName}.`,
        conversationId
      );
      return `I can open ${appName}, but Computer Assistance is turned off. Enable it in Settings, then ask again.`;
    }
    if (process.platform !== "darwin") {
      return "Computer Assistance app launching is currently implemented for macOS.";
    }
    await openMacApp(appName);
    await this.log("tool", "computer.openApp", "completed", `Opened ${appName}.`, conversationId);
    return `Opened ${appName}. I logged the action in Activity.`;
  }

  private async executeSkill(input: RunSkillInput): Promise<string> {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
    switch (input.skillId) {
      case "vault.search": {
        const query = stringInput(input.input, "query", "today");
        const results = await this.searchMemory({ query, limit: 6 });
        return results.length
          ? results.map((result) => `${result.title} (${result.path})`).join("\n")
          : `No Vault notes matched “${query}”.`;
      }
      case "memory.capture": {
        const text = stringInput(input.input, "text", "Captured from Zaru.");
        const title = stringInput(
          input.input,
          "title",
          `Captured ${new Date().toLocaleTimeString()}`
        );
        const note = await this.createMemory({
          title,
          type: "generalKnowledge",
          markdown: text,
          folder: "Memories",
          status: "active",
          sources: [{ type: "manual", id: "skill.memory.capture", label: "Zaru skill" }]
        });
        return `Saved ${note.path}.`;
      }
      case "morning.brief": {
        return this.deliverMorningBrief();
      }
      case "day.plan": {
        const events = await this.listCalendarEvents().catch(() => []);
        const priorities = arrayInput(input.input, "priorities").slice(0, 3);
        const fallback = events.slice(0, 3).map((event) => event.title);
        const topThree = priorities.length
          ? priorities
          : fallback.length
            ? fallback
            : ["Choose the day's main outcome"];
        // One note per day: sections are updated in place instead of creating "Plan 2", "Plan 3"...
        const file = await (await this.jarvis()).upsertDailySection(
          dayKey(new Date()),
          "План",
          `### Top 3\n\n${topThree.map((item) => `- [ ] ${item}`).join("\n")}\n\n### Calendar\n\n${events.map((event) => `- ${formatLocalTime(event.startAt)} ${event.title}`).join("\n") || "- No events"}`
        );
        return `Plan for ${today} saved in ${file}.`;
      }
      case "day.close": {
        const reflection = stringInput(
          input.input,
          "reflection",
          "Add wins, lessons, and tomorrow's first action."
        );
        const file = await (await this.jarvis()).upsertDailySection(
          dayKey(new Date()),
          "Вечер",
          `${reflection}\n\n**Завтра:**\n- [ ] Choose the first focused action`
        );
        return `Day review for ${today} saved in ${file}. Say “вечерний бриф” to review the day by voice and queue night tasks.`;
      }
      case "system.openApp": {
        const appName = normaliseAppName(stringInput(input.input, "appName", ""));
        if (!appName)
          throw new ZaruError("TOOL_VALIDATION_FAILED", "Choose an allowlisted application.");
        if (!this.requireState().settings.computerAssistanceEnabled) {
          throw new ZaruError("PERMISSION_DENIED", "Computer Assistance is disabled.");
        }
        await openMacApp(appName);
        return `Opened ${appName}.`;
      }
      case "computer.assist":
        return "Computer plan prepared. Review and approve its individual actions in Computer Assistance.";
      case "codex.task":
        return "Codex task prepared. Select an approved workspace and review the read-only plan before implementation.";
    }
  }

  private async buildContextBundle(
    query: string,
    allowSensitiveContext: boolean
  ): Promise<ContextBundle> {
    const candidates = await this.searchMemory({ query, limit: 18 });
    const policy = this.requireState().settings.sensitiveContextPolicy;
    const sources: MemorySource[] = [];
    let omittedSensitiveCount = 0;
    let totalCharacters = 0;
    const vault = await this.getBrainPath();
    // A project named in the message: its card comes first, whole, instead of scattered excerpts.
    // Questions about "my projects" get the map (one line per project).
    const archive = await this.projectArchive().catch(() => undefined);
    const projectSources: MemorySource[] = [];
    if (archive) {
      for (const card of (await archive.mentioned(query).catch(() => [])).slice(0, 2)) {
        const excerpt = await projectContext(archive, card);
        projectSources.push({
          documentId: `project:${card.slug}`,
          path: archive.relPath(card),
          title: `Проект: ${card.name}`,
          excerpt,
          score: 100,
          sensitive: false,
          obsidianUri: `obsidian://open?path=${encodeURIComponent(path.join(vault, archive.relPath(card)))}`
        });
        totalCharacters += excerpt.length;
      }
      if (/проект|над чем я|мои дела|приоритет|сайд|стартап|учёб|учеб|работ[аеу]/iu.test(query)) {
        const map = (await archive.mapText().catch(() => "")).slice(0, 3_000);
        if (map && !map.includes("Пока пусто")) {
          projectSources.push({
            documentId: "project:map",
            path: path.posix.join(this.requireState().settings.brainManagedFolder, "Projects", "_Карта проектов.md"),
            title: "Карта проектов",
            excerpt: map,
            score: 90,
            sensitive: false,
            obsidianUri: `obsidian://open?path=${encodeURIComponent(path.join(vault, this.requireState().settings.brainManagedFolder, "Projects", "_Карта проектов.md"))}`
          });
          totalCharacters += map.length;
        }
      }
    }
    sources.push(...projectSources);
    const taken = new Set(projectSources.map((source) => source.path));
    for (const candidate of candidates) {
      const sensitive = Boolean(candidate.sensitive);
      if (!mayShareSensitiveContext(sensitive, policy, allowSensitiveContext)) {
        omittedSensitiveCount += 1;
        continue;
      }
      if (taken.has(candidate.path)) continue;
      const document = await this.readMemory(candidate.path);
      const excerpt = contextExcerpt(query, document.markdown);
      if (sources.length >= 6 || totalCharacters + excerpt.length > 12_000) break;
      sources.push({
        documentId: candidate.documentId,
        path: candidate.path,
        title: candidate.title,
        excerpt,
        score: candidate.score,
        sensitive,
        obsidianUri: `obsidian://open?path=${encodeURIComponent(assertInside(vault, candidate.path))}`
      });
      totalCharacters += excerpt.length;
    }
    return { query, sources, omittedSensitiveCount, totalCharacters };
  }

  private async connectDetectedVault(): Promise<void> {
    const settings = this.requireState().settings;
    const defaultPath = path.join(this.userDataPath, "Zaru Brain");
    if (settings.brainVaultPath && path.resolve(settings.brainVaultPath) !== defaultPath) return;
    const configPath = path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "obsidian",
      "obsidian.json"
    );
    try {
      const config = JSON.parse(await fs.readFile(configPath, "utf8")) as {
        vaults?: Record<string, { path?: string; open?: boolean; ts?: number }>;
      };
      const candidates = Object.values(config.vaults ?? {}).filter((vault) => vault.path);
      const active =
        candidates.find((vault) => vault.open) ??
        candidates.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))[0];
      if (active?.path) settings.brainVaultPath = active.path;
    } catch {
      // The local Brain remains available when Obsidian is not installed or configured.
    }
  }

  private async startVaultIndex(): Promise<void> {
    const vault = await this.getBrainPath();
    await fs.mkdir(path.join(this.userDataPath, "database"), { recursive: true });
    await this.vaultIndex?.close();
    this.vaultIndex = new VaultIndex(
      path.join(this.userDataPath, "database", "vault-index.sqlite3")
    );
    this.vaultStatus = {
      status: "indexing",
      rootPath: vault,
      managedFolder: this.requireState().settings.brainManagedFolder,
      isObsidianVault: await directoryExists(path.join(vault, ".obsidian")),
      noteCount: 0,
      indexedCount: 0
    };
    try {
      const count = await this.vaultIndex.rebuild(vault);
      const lastIndexedAt = nowIso();
      this.vaultStatus = {
        ...this.vaultStatus,
        status: "ready",
        noteCount: count,
        indexedCount: count,
        lastIndexedAt
      };
      await this.vaultIndex.watch(vault, (indexedCount) => {
        this.vaultStatus = {
          ...this.vaultStatus,
          indexedCount,
          noteCount: indexedCount,
          lastIndexedAt: nowIso()
        };
      });
    } catch (error) {
      this.vaultStatus = {
        ...this.vaultStatus,
        status: "error",
        message: error instanceof Error ? error.message : "Vault indexing failed."
      };
      throw error;
    }
  }

  private async ensureBrain(): Promise<void> {
    const vault = await this.getBrainPath();
    const managedRoot = path.join(vault, this.requireState().settings.brainManagedFolder);
    for (const folder of defaultBrainFolders) {
      await fs.mkdir(path.join(managedRoot, folder), { recursive: true });
    }
    const settingsPath = path.join(managedRoot, ".zaru.json");
    try {
      await fs.access(settingsPath);
    } catch {
      await fs.writeFile(
        settingsPath,
        JSON.stringify({ createdAt: nowIso(), app: "Zaru AI" }, null, 2),
        "utf8"
      );
    }
  }

  private async getBrainPath(): Promise<string> {
    return (
      this.requireState().settings.brainVaultPath ?? path.join(this.userDataPath, "Zaru Brain")
    );
  }

  private assertManagedMemory(relativePath: string): void {
    const managed = `${this.requireState().settings.brainManagedFolder}${path.sep}`;
    if (
      !relativePath.startsWith(managed) &&
      relativePath !== this.requireState().settings.brainManagedFolder
    ) {
      throw new ZaruError(
        "PERMISSION_DENIED",
        "Existing Vault notes require a separate confirmed edit flow."
      );
    }
  }

  private async backupFile(relativePath: string): Promise<void> {
    const vault = await this.getBrainPath();
    const source = assertInside(vault, relativePath);
    const backupRoot = path.join(
      this.userDataPath,
      "backups",
      new Date().toISOString().slice(0, 10)
    );
    const target = assertInside(backupRoot, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
  }

  private requireState(): PersistedState {
    if (!this.state) throw new Error("Local store has not been initialised.");
    return this.state;
  }

  private async migrateSettings(fromVersion: number): Promise<void> {
    if (fromVersion >= CURRENT_SETTINGS_VERSION) return;
    if (fromVersion < 1) await this.migrateToSubscriptionBrain();
    const state = this.requireState();
    if (fromVersion < 2 && state.settings.cloudVoiceFallback) {
      state.settings = { ...state.settings, cloudVoiceFallback: false };
      await this.log(
        "system",
        "voice.fallback.disabled",
        "completed",
        "OpenAI voice fallback turned off: voice now stays on local Whisper. It can be re-enabled in Settings."
      );
    }
    if (fromVersion < 3 && state.settings.piperVoiceEn === "jarvis-medium") {
      // The Kokoro British voice replaced the Piper JARVIS voice as the English default.
      state.settings = { ...state.settings, piperVoiceEn: defaultSettings.piperVoiceEn };
    }
    state.settings = { ...state.settings, settingsVersion: CURRENT_SETTINGS_VERSION };
    await this.persist();
  }

  /**
   * One-time move from the metered OpenAI default to the subscription brain.
   * OpenAI stays selectable in Settings.
   */
  private async migrateToSubscriptionBrain(): Promise<void> {
    const state = this.requireState();
    const previous = state.settings.defaultProvider;
    if (previous !== "openai" && previous !== "demo") return;
    state.settings = { ...state.settings, defaultProvider: "claudeCode" };
    await this.log(
      "system",
      "provider.migrated",
      "completed",
      `Default brain switched from ${previous} to Claude Code (subscription). OpenAI remains optional in Settings.`
    );
    await this.persist();
  }

  currentSettings(): AppSettings {
    return this.requireState().settings;
  }

  /** Renderer-side states (microphone listening, transcribing) shared with the status capsule. */
  reportCompanionState(state: CompanionState, label?: string): void {
    // The user is talking: never record Zaru's own voice, and get the recognizer ready.
    if (state === "listening") {
      this.speechService.stop();
      void this.voiceService.warmUp(this.sttOptions());
    }
    this.emit({ type: "companionState", state, ...(label ? { label } : {}) });
  }

  async listVoices(): Promise<{
    system: SystemVoice[];
    piper: string[];
    piperInstalled: boolean;
  }> {
    return {
      system: await this.speechService.voices(),
      piper: this.speechService.piperVoices(),
      piperInstalled: this.speechService.piperInstalled()
    };
  }

  async speak(text: string): Promise<void> {
    const settings = this.requireState().settings;
    this.emit({ type: "companionState", state: "speaking" });
    this.emit({ type: "speech", phase: "start" });
    const completed = await this.speechService.speak(text, {
      engine: settings.ttsEngine,
      systemVoice: settings.ttsVoice,
      piperVoiceRu: settings.piperVoiceRu,
      piperVoiceEn: settings.piperVoiceEn,
      rate: settings.speechRate
    });
    this.emit({ type: "speech", phase: "end", completed });
    // An interrupted utterance hands the state to whatever interrupted it.
    if (completed) this.emit({ type: "companionState", state: "idle" });
  }

  shutdown(): void {
    if (this.reminderTimer) clearInterval(this.reminderTimer);
    this.reminderTimer = undefined;
    if (this.autoMemoryTimer) clearInterval(this.autoMemoryTimer);
    this.autoMemoryTimer = undefined;
    this.speechService.shutdown();
    this.voiceService.shutdown();
  }

  private speakReply(message: Message, requested: boolean): void {
    if (!requested && !this.requireState().settings.speakAllResponses) return;
    const text = message.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("\n")
      .trim();
    if (text) void this.speak(text);
  }

  stopSpeaking(): void {
    this.speechService.stop();
  }

  /**
   * Spoken greeting with a short status. Automatic calls (app start, hotkey)
   * respect the setting and a cooldown; `force` is for an explicit request.
   */
  async greet(force = false): Promise<string | undefined> {
    const settings = this.requireState().settings;
    if (!force && (!settings.greetingEnabled || settings.demoMode)) return undefined;
    if (!force && Date.now() - this.lastGreetingAt < GREETING_COOLDOWN_MS) return undefined;
    this.lastGreetingAt = Date.now();
    // Zaru was just summoned, so a voice command is likely next: load the recognizer now.
    void this.voiceService.warmUp(this.sttOptions());
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12 && !(await this.morningDelivered(dayKey(new Date())))) {
      const brief = await this.deliverMorningBrief();
      void this.speak(brief);
      return brief;
    }
    const [events, statuses] = await Promise.all([
      this.calendarForGreeting(),
      this.getProviderStatuses().catch(() => [] as ProviderStatus[])
    ]);
    const brain = statuses.find((status) => status.id === settings.defaultProvider);
    const tasks = this.codexService.list();
    const text = buildGreeting({
      now: new Date(),
      events,
      brainReady: brain?.available ?? true,
      brainLabel: brain?.label ?? settings.defaultProvider,
      codexWaitingForApproval: tasks.filter((task) => task.phase === "waitingForApproval").length,
      codexRunning: tasks.filter((task) => task.phase === "planning" || task.phase === "implementing")
        .length
    });
    await this.log("system", "companion.greeting", "completed", text);
    await this.persist();
    void this.speak(text);
    return text;
  }

  private async calendarForGreeting(): Promise<CalendarEvent[] | undefined> {
    const cached = this.calendarCache;
    if (cached && Date.now() - cached.at < CALENDAR_CACHE_MS) return cached.events;
    // Calendar via JXA can be slow; the greeting should not wait for it.
    const timeout = new Promise<undefined>((resolve) =>
      setTimeout(() => resolve(undefined), GREETING_CALENDAR_TIMEOUT_MS).unref()
    );
    const read = listTodayCalendarEvents()
      .then((events) => {
        this.calendarCache = { at: Date.now(), events };
        return events;
      })
      .catch(() => undefined);
    return Promise.race([read, timeout]);
  }

  // ---- Jarvis: night queue, night shift, briefs --------------------------------

  private async jarvis(): Promise<JarvisVault> {
    const settings = this.requireState().settings;
    return new JarvisVault(path.join(await this.getBrainPath(), settings.brainManagedFolder));
  }

  private nightWorkRoot(): string {
    return path.join(this.userDataPath, "night");
  }

  /** Night-queue and brief commands handled locally (no chat call); undefined = not one. */
  private async tryJarvisCommand(
    conversationId: string,
    text: string
  ): Promise<string | undefined> {
    const reminderReply = await this.tryReminderCommand(text);
    if (reminderReply !== undefined) return reminderReply;
    const deadlineReply = await this.tryDeadlineCommand(text);
    if (deadlineReply !== undefined) return deadlineReply;
    if (/^(?:(?:найди|поищи|запусти|сделай|проверь)\s+(?:мне\s+)?(?:поиск\s+|скан\s+)?(?:новые\s+)?(?:возможност\S*|вакансии|стажировк\S*)|(?:скан|поиск)\s+возможностей)\s*[.!?]?$/i.test(text.trim())) {
      return this.startOpportunityScan("chat");
    }
    if (/^(?:сделай\s+|начни\s+|давай\s+)?(?:уборк[ау]|почисти\s+(?:хранилище|заметки|vault))\s*[.!]?$/i.test(text.trim())) {
      const report = await this.runCleanupScan();
      return `${cleanupSummary(report)}${report.items.length ? " Разобрать можно на экране «Сегодня» → Уборка: ничего не удаляю без твоего клика." : ""}`;
    }
    const backupReply = await this.tryBackupCommand(text);
    if (backupReply !== undefined) return backupReply;
    const autoReply = await this.tryAutoMemoryCommand(text);
    if (autoReply !== undefined) return autoReply;
    const saveReply = await this.trySaveCommand(text);
    if (saveReply !== undefined) return saveReply;
    const applyReply = await this.tryApplyCommand(conversationId, text);
    if (applyReply !== undefined) return applyReply;
    const projectReply = await this.tryProjectCommand(text);
    if (projectReply !== undefined) return projectReply;
    if (this.eveningPending.delete(conversationId)) return this.handleEveningReply(text);
    if (this.weeklyPending.delete(conversationId)) return this.handleWeeklyReply(text);
    // A scheduled question went to Telegram: the next message there is the answer.
    if (conversationId === this.requireState().settings.telegramConversationId) {
      const now = new Date();
      const [evening, weekly] = await Promise.all([
        eveningQuestion(this.nightWorkRoot(), now),
        weeklyQuestion(this.nightWorkRoot(), now)
      ]);
      // Both open on a Sunday: the later question is the one being answered.
      if (weekly && (!evening || weekly.at >= evening.at)) return this.handleWeeklyReply(text, weekly.key);
      if (evening) return this.handleEveningReply(text, evening.key);
    }
    const agentReply = await this.tryAgentCommand(text, conversationId);
    if (agentReply !== undefined) return agentReply;
    const contentReply = await this.tryContentCommand(text, conversationId);
    if (contentReply !== undefined) return contentReply;
    if (this.requireState().settings.smartRouting && classifyRoute(text).kind === "image") {
      const decision = await this.engineHub.route(classifyRoute(text));
      if (decision) {
        void this.generateImage(text, conversationId);
        return `Рисую через ${decision.model.label}. Пришлю сюда, когда будет готово — обычно минута-две.`;
      }
    }
    const nightTask = parseNightTaskCommand(text);
    if (nightTask) {
      const vault = await this.jarvis();
      await vault.addNightTasks([nightTask]);
      const pending = await vault.pendingNightTasks();
      await this.log("tool", "night.queue.add", "completed", nightTask, conversationId);
      return `Поставил на ночь: ${nightTask}. В очереди ${pending.length}.`;
    }
    if (RUN_NIGHT_RE.test(text)) {
      const pending = await (await this.jarvis()).pendingNightTasks();
      if (!pending.length) return "Ночная очередь пуста — сначала поставьте задачи на ночь.";
      void this.runNightShiftNow();
      return `Запускаю ночную смену: ${pending.length} в очереди. Отчёты появятся в папке Reports.`;
    }
    if (WEEKLY_RE.test(text)) {
      const { text: answer } = await composeWeeklyPrompt({
        vault: await this.jarvis(),
        workRoot: this.nightWorkRoot(),
        now: new Date()
      });
      await this.log("system", "brief.weekly", "completed", answer, conversationId);
      this.weeklyPending.add(conversationId);
      return answer;
    }
    if (EVENING_RE.test(text)) {
      const answer = await this.eveningBriefText();
      this.eveningPending.add(conversationId);
      return answer;
    }
    if (MORNING_RE.test(text)) return this.deliverMorningBrief();
    return undefined;
  }

  async getNightStatus(): Promise<NightStatus> {
    const vault = await this.jarvis();
    const lastRun = await latestNightRun(this.nightWorkRoot(), "0000-00-00");
    return {
      queue: await vault.readNightQueue(),
      ...(lastRun ? { lastRun } : {}),
      scheduled: await nightScheduleInstalled(),
      hour: this.requireState().settings.nightShiftHour,
      running: this.nightRunning
    };
  }

  async addNightTasks(tasks: string[]): Promise<NightStatus> {
    const added = await (await this.jarvis()).addNightTasks(tasks);
    if (added.length) {
      await this.log("tool", "night.queue.add", "completed", added.join("; "));
      await this.persist();
    }
    return this.getNightStatus();
  }

  async runNightShiftNow(): Promise<NightRun | undefined> {
    if (this.nightRunning) return undefined;
    const binary = this.claudeCodeProvider.resolveBinary();
    if (!binary) throw new ZaruError("PROVIDER_NOT_CONFIGURED", "Claude Code CLI is not installed.");
    const settings = this.requireState().settings;
    this.nightRunning = true;
    this.emit({ type: "companionState", state: "working", label: "Ночная смена" });
    await this.log("ai", "night.shift", "running", "Night shift started.");
    try {
      const run = await runNightShift({
        vault: await this.jarvis(),
        workRoot: this.nightWorkRoot(),
        claudeBinary: binary,
        model: settings.claudeCodeModel,
        runTask: agentAwareNightTask({
          registry: await this.agents(),
          workRoot: this.agentsWorkRoot(),
          approvedRoots: settings.codexRoots,
          hub: this.engineHub
        }),
        limits: {
          maxTasks: settings.nightMaxTasks,
          maxTurns: settings.nightMaxTurns,
          taskTimeoutMs: settings.nightTaskTimeoutMin * 60_000
        }
      });
      const done = run.results.filter((result) => result.status === "done").length;
      await this.log(
        "ai",
        "night.shift",
        "completed",
        `Night shift: ${done}/${run.results.length} done, ${run.skipped} left, ~$${run.totalCostUsd.toFixed(3)} credit.`
      );
      const report = nightReportText(run);
      if (report) this.notify(report);
      return run;
    } catch (error) {
      await this.log("ai", "night.shift", "failed", errorMessage(error));
      throw error;
    } finally {
      this.nightRunning = false;
      await this.persist();
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  /** Installs or removes the launchd agent that runs the night shift while Zaru may be closed. */
  async setNightSchedule(enabled: boolean): Promise<NightStatus> {
    if (enabled) {
      if (!this.nightRunnerPath) {
        throw new ZaruError("TOOL_EXECUTION_FAILED", "Night runner script is not available.");
      }
      await installNightSchedule({
        hour: this.requireState().settings.nightShiftHour,
        electronBinary: process.execPath,
        runnerScript: this.nightRunnerPath,
        userData: this.userDataPath
      });
    } else {
      await uninstallNightSchedule();
    }
    await this.log(
      "system",
      "night.schedule",
      "completed",
      enabled
        ? `Night shift scheduled daily at ${this.requireState().settings.nightShiftHour}:00 (launchd).`
        : "Night shift schedule removed."
    );
    await this.persist();
    return this.getNightStatus();
  }

  /** Installs or removes the launchd agent that sends the morning brief, evening or weekly question to Telegram. */
  async setBriefSchedule(kind: BriefKind, enabled: boolean): Promise<void> {
    const settings = this.requireState().settings;
    const label = BRIEF_LABELS[kind];
    if (kind === "reminders") {
      if (enabled) {
        if (!this.nightRunnerPath) throw new ZaruError("TOOL_EXECUTION_FAILED", "Night runner script is not available.");
        await installNightSchedule({
          label,
          hour: 0,
          intervalSec: 60,
          electronBinary: process.execPath,
          runnerScript: this.nightRunnerPath,
          userData: this.userDataPath,
          extraArgs: ["--reminders"]
        });
      } else {
        await uninstallNightSchedule(label);
      }
      await this.log(
        "system",
        "brief.schedule",
        "completed",
        enabled ? "Reminders ring in Telegram even with Zaru closed (launchd, every minute)." : "Reminders with Zaru closed turned off."
      );
      await this.persist();
      return;
    }
    const { hour, minute, weekday } =
      kind === "morning"
        ? { hour: settings.morningBriefHour, minute: settings.morningBriefMinute, weekday: undefined }
        : kind === "evening"
          ? { hour: settings.eveningReviewHour, minute: settings.eveningReviewMinute, weekday: undefined }
          : { hour: settings.weeklyReviewHour, minute: settings.weeklyReviewMinute, weekday: settings.weeklyReviewWeekday };
    if (enabled) {
      if (!this.nightRunnerPath) {
        throw new ZaruError("TOOL_EXECUTION_FAILED", "Night runner script is not available.");
      }
      await installNightSchedule({
        label,
        hour,
        minute,
        ...(weekday === undefined ? {} : { weekday }),
        electronBinary: process.execPath,
        runnerScript: this.nightRunnerPath,
        userData: this.userDataPath,
        extraArgs: [`--${kind}`]
      });
    } else {
      await uninstallNightSchedule(label);
    }
    const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    const what = { morning: "Morning brief", evening: "Evening review", weekly: "Weekly review" }[kind];
    const when = weekday === undefined ? "daily" : `weekly (day ${weekday}, 0 = Sunday)`;
    await this.log(
      "system",
      "brief.schedule",
      "completed",
      enabled ? `${what} to Telegram scheduled ${when} at ${time} (launchd).` : `${what} schedule removed.`
    );
    await this.persist();
  }

  briefScheduled(kind: BriefKind): Promise<boolean> {
    return nightScheduleInstalled(BRIEF_LABELS[kind]);
  }

  private async morningDelivered(day: string): Promise<boolean> {
    return morningDelivered(this.nightWorkRoot(), day);
  }

  /** Builds the morning brief, writes it to today's daily note and marks it delivered. */
  private async deliverMorningBrief(): Promise<string> {
    const text = await composeMorningBrief({
      vault: await this.jarvis(),
      workRoot: this.nightWorkRoot(),
      now: new Date(),
      events: await this.calendarForGreeting(),
      extra: await this.careerToday().then((digest) => (digest ? careerBriefText(digest) : ""), () => "")
    });
    await this.log("system", "brief.morning", "completed", text);
    this.notify(`☀️ ${text}`);
    await this.persist();
    return text;
  }

  private async eveningBriefText(): Promise<string> {
    const text = await composeEveningPrompt({
      vault: await this.jarvis(),
      workRoot: this.nightWorkRoot(),
      now: new Date()
    });
    await this.log("system", "brief.evening", "completed", text);
    return text;
  }

  /** The user's answer to the evening question → night tasks + the evening section of the daily note. */
  private async handleEveningReply(text: string, day = dayKey(new Date())): Promise<string> {
    const { text: json, costUsd } = await this.claudeCodeProvider.complete(
      text,
      EVENING_EXTRACTION_PROMPT
    );
    const reply = parseEveningReply(json);
    const vault = await this.jarvis();
    const added = await vault.addNightTasks(reply.nightTasks);
    const today = day;
    const body = [
      reply.note ? `**Как прошёл день:** ${reply.note}` : "",
      reply.doneToday.length
        ? `**Сделано:**\n${reply.doneToday.map((item) => `- [x] ${item}`).join("\n")}`
        : "",
      added.length ? `**На ночь:**\n${added.map((item) => `- ${item}`).join("\n")}` : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    await vault.upsertDailySection(today, "Вечер", body || "_Без заметок._");
    await markEveningDone(this.nightWorkRoot(), today);
    await this.log(
      "ai",
      "brief.evening.saved",
      "completed",
      `Evening review saved; ${added.length} night task(s) queued${costUsd !== undefined ? `, ~$${costUsd.toFixed(4)} credit` : ""}.`
    );
    if (!added.length) return "Записал итоги дня. Задач на ночь нет. Хорошего вечера.";
    return `Записал итоги дня. На ночь: ${added.map((task, index) => `${index + 1}) ${task}`).join("; ")}. Спокойной ночи.`;
  }

  /** The answer to the weekly question → goals in the weekly note + night tasks. */
  private async handleWeeklyReply(text: string, week = weekKey(new Date())): Promise<string> {
    const { text: json, costUsd } = await this.claudeCodeProvider.complete(text, WEEKLY_EXTRACTION_PROMPT);
    const reply = parseWeeklyReply(json);
    const vault = await this.jarvis();
    const added = await vault.addNightTasks(reply.nightTasks);
    const body = [
      reply.note ? `**Главное за неделю:** ${reply.note}` : "",
      reply.goals.length
        ? `**Цели на следующую неделю:**\n${reply.goals.map((goal) => `- [ ] ${goal}`).join("\n")}`
        : "",
      added.length ? `**На ночь:**\n${added.map((item) => `- ${item}`).join("\n")}` : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    await vault.upsertWeeklySection(week, "План", body || "_Без заметок._");
    await markWeeklyDone(this.nightWorkRoot(), week);
    await this.log(
      "ai",
      "brief.weekly.saved",
      "completed",
      `Weekly review saved: ${reply.goals.length} goal(s), ${added.length} night task(s)${costUsd !== undefined ? `, ~$${costUsd.toFixed(4)} credit` : ""}.`
    );
    const parts = ["Записал итоги недели."];
    if (reply.goals.length) parts.push(`Цели: ${reply.goals.map((goal, index) => `${index + 1}) ${goal}`).join("; ")}.`);
    if (added.length) parts.push(`На ночь: ${added.map((task, index) => `${index + 1}) ${task}`).join("; ")}.`);
    parts.push("Хорошей недели.");
    return parts.join(" ");
  }

  // ---- Content pipeline: Strategist and Creator ------------------------------

  private async contentVault(): Promise<ContentVault> {
    const settings = this.requireState().settings;
    const vault = new ContentVault(path.join(await this.getBrainPath(), settings.brainManagedFolder));
    await vault.ensureSetup();
    return vault;
  }

  private async contentDeps(): Promise<ContentDeps> {
    return {
      vault: await this.contentVault(),
      hub: this.engineHub,
      media: this.media,
      workRoot: path.join(this.userDataPath, "content"),
      transcribe: async (wavFile) => {
        const audioBase64 = (await fs.readFile(wavFile)).toString("base64");
        try {
          return (
            await this.voiceService.transcribe({ audioBase64, mimeType: "audio/wav" }, this.sttOptions())
          ).text;
        } catch {
          return "";
        }
      },
      ...(this.renderPng ? { renderPng: this.renderPng } : {})
    };
  }

  async getContentStatus(): Promise<{
    channels: Array<{ slug: string; name: string; kind: string; niche: string }>;
    inbox: Array<{ source: string; note: string; status: string }>;
    review: string[];
    busy?: string;
    downloader: boolean;
    styles?: string[];
  }> {
    const vault = await this.contentVault();
    return {
      channels: (await vault.channels()).map((channel) => ({
        slug: channel.slug,
        name: channel.name,
        kind: channel.kind,
        niche: channel.niche
      })),
      inbox: (await vault.inbox()).slice(-20).reverse(),
      review: await vault.reviewItems(),
      ...(this.contentBusy ? { busy: this.contentBusy } : {}),
      downloader: Boolean(await this.media.ytDlp()),
      // Carousel style skills the Creator can follow.
      styles: ((await this.engineHub.skillLibrary?.list()) ?? [])
        .filter((skill) => skill.repo === "zaru" && skill.name.includes("carousel"))
        .map((skill) => skill.name)
    };
  }

  async addContentLink(source: string, note = ""): Promise<boolean> {
    const added = await (await this.contentVault()).addToInbox(source, note);
    if (added) await this.log("tool", "content.inbox.add", "completed", source);
    return added;
  }

  /** Runs one content job in the background, reporting into the conversation and by voice. */
  startContentJob(
    kind: "analyze" | "plan" | "carousel" | "study",
    input: {
      idea?: string;
      channel?: string;
      url?: string;
      style?: string;
      conversationId?: string;
      /** A draft this carousel is a new version of: marked "revised" once the new one is ready. */
      replaces?: string;
    } = {}
  ): string {
    if (this.contentBusy) return `Стратег ещё занят: ${this.contentBusy}.`;
    const labels = {
      analyze: "разбор референсов",
      plan: "контент-план",
      carousel: "карусель",
      study: "изучение стиля"
    };
    this.contentBusy = labels[kind];
    this.emit({ type: "companionState", state: "working", label: labels[kind] });
    void (async () => {
      let text: string;
      try {
        const deps = await this.contentDeps();
        if (kind === "analyze") {
          const results = await analyzeInbox(deps);
          const ok = results.filter((result) => result.ok);
          text = results.length
            ? `Разобрал ${ok.length} из ${results.length}:\n${results
                .map((result) =>
                  result.ok
                    ? `- [[${result.reference!.replace(/\.md$/, "")}|${result.title}]]`
                    : `- ⚠️ ${result.source}: ${result.error}`
                )
                .join("\n")}`
            : "В инбоксе нет новых ссылок. Пришлите ссылку на рилс или положите видео в Content/Inbox.";
        } else if (kind === "plan") {
          const plan = await weeklyPlan(deps);
          text = `Контент-план на ${plan.week} готов (${plan.items.length} постов, ${plan.model}): [[${plan.plan.replace(/\.md$/, "")}]]`;
        } else if (kind === "study") {
          const study = await studyReference(input.url ?? "", input.style ?? "faceless-style", {
            hub: deps.hub,
            media: deps.media,
            skillsRoot: path.join(deps.vault.contentRoot, "..", "Skills"),
            workRoot: path.join(deps.workRoot, "style-refs"),
            transcribe: deps.transcribe,
            ocr: (image) =>
              new Promise((resolve) =>
                execFile(this.ocrBinary, [image], { timeout: 60_000 }, (error, stdout) =>
                  resolve(error ? "" : stdout)
                )
              )
          }, {
            ...(input.idea ? { note: input.idea } : {}),
            knowledge: /знани|учит|совет|info|advice|teach/i.test(input.idea ?? "")
          });
          this.engineHub.skillLibrary?.invalidate();
          text = `Изучил «${study.title}» (${describeMetrics(study.metrics)}). Скилл стиля zaru/${study.style} ${study.skillUpdated ? "обновлён" : "создан"}: [[Skills/${study.style}/SKILL]] · разбор: [[${study.reference.replace(/\.md$/, "")}]]${study.knowledge ? ` · знания: [[${study.knowledge.replace(/\.md$/, "")}]]` : ""}`;
        } else {
          if (input.style) {
            // A carousel in one of the user's style skills (copy, photos and layout follow SKILL.md).
            const styled = await createStyledCarousel(
              input.idea ?? "",
              input.style,
              { ...deps, sheet: (out, columns, width, files) => this.media.sheet(out, columns, width, files) },
              input.channel
            );
            text = `Карусель «${styled.title}» в стиле ${input.style} готова: ${styled.slides} слайдов, фото: ${styled.photos.length} с открытой лицензией${styled.generated ? ` + ${styled.generated} ИИ (отметить в Instagram)` : ""}. Черновик в [[${styled.folder}/post|${styled.folder}]] — проверьте и публикуйте сами.`;
          } else {
            const carousel = await createCarousel(input.idea ?? "", deps, input.channel);
            text = `Карусель «${carousel.title}» готова: ${carousel.slides} слайдов (${carousel.model}). Черновик в [[${carousel.folder}/post|${carousel.folder}]] — проверьте и публикуйте сами.`;
          }
          if (input.replaces) await deps.vault.setDraftStatus(input.replaces, "revised");
        }
        await this.log("ai", `content.${kind}`, "completed", text, input.conversationId);
        void this.speak(text.split(/[:\n]/)[0] ?? text);
      } catch (error) {
        text = `Не получилось (${labels[kind]}): ${errorMessage(error)}`;
        // A revision asked from Telegram: the new version would have arrived there, so does the failure.
        if (input.replaces) this.notifier?.(`⚠️ ${text}`);
        await this.log("ai", `content.${kind}`, "failed", text, input.conversationId);
        void this.speak("Контент-задача не получилась, подробности в чате.");
      } finally {
        this.contentBusy = undefined;
        this.emit({ type: "companionState", state: "idle" });
      }
      if (input.conversationId) await this.postAssistantMessage(input.conversationId, text);
      await this.persist();
    })();
    return {
      analyze: "Стратег разбирает новые референсы: скачивание, расшифровка, кадры, анализ. Сообщу, когда закончу.",
      plan: "Стратег составляет контент-план на неделю по вашим каналам и референсам. Сообщу, когда будет готово.",
      carousel: "Креатор собирает карусель. Пришлю ссылку на черновик.",
      study:
        "Изучаю референс: скачиваю, считаю темп и склейки, раскадровка, разбор на Opus, потом обновлю скилл стиля. Это несколько минут."
    }[kind];
  }

  private async tryContentCommand(text: string, conversationId: string): Promise<string | undefined> {
    // "Поставь на ночь: разбери рилсы" belongs to the night queue, not an immediate run.
    if (parseNightTaskCommand(text)) return undefined;
    const url = findVideoUrl(text);
    if (url && STUDY_RE.test(text)) {
      const named = text.replace(url, "").match(STYLE_NAME_RE)?.[1];
      const style = named ?? (/shorts|reel|tiktok/i.test(url) ? "faceless-short" : "faceless-long");
      // Whatever else the user wrote becomes the note about this reference.
      const note = text.replace(url, "").replace(STUDY_RE, "").replace(STYLE_NAME_RE, "").replace(/\s+/g, " ").trim();
      return this.startContentJob("study", { url, style, conversationId, ...(note ? { idea: note } : {}) });
    }
    if (url) {
      const note = text.replace(url, "").replace(/\s+/g, " ").trim();
      const added = await this.addContentLink(url, note);
      return added
        ? "Сохранил в контент-инбокс. Скажите «разбери рилсы», когда соберёте несколько."
        : "Эта ссылка уже есть в инбоксе.";
    }
    if (ANALYZE_RE.test(text)) return this.startContentJob("analyze", { conversationId });
    if (PLAN_RE.test(text)) return this.startContentJob("plan", { conversationId });
    const carousel = text.match(CAROUSEL_RE);
    if (carousel) {
      let idea = carousel[1]?.trim() ?? "";
      // "…в стиле carousel-edu-blog-alt…" picks one of the user's style skills.
      const style = idea.match(/в\s+стиле\s+([\w-]{3,40})|in (?:the )?style\s+([\w-]{3,40})/i);
      const styleName = style?.[1] ?? style?.[2];
      if (style) idea = idea.replace(style[0], "").replace(/\s+/g, " ").trim();
      if (idea.length < 5) return "О чём карусель? Например: «сделай карусель в стиле carousel-edu-blog-alt про то, как найти себя до университета».";
      return this.startContentJob("carousel", { idea, conversationId, ...(styleName ? { style: styleName } : {}) });
    }
    return undefined;
  }

  // ---- Engines and routing ---------------------------------------------------

  async getEngineStatuses(force = false): Promise<EngineStatus[]> {
    return this.engineHub.statuses(force);
  }

  async getRouting(): Promise<{
    policy: Record<string, string[]>;
    models: Array<{ id: string; label: string; engine: string; tier: string; billing: string }>;
    file?: string;
  }> {
    const { policy, catalog, file } = await this.engineHub.routing();
    const managed = this.requireState().settings.brainManagedFolder;
    return {
      policy,
      models: catalog.map((model) => ({
        id: model.id,
        label: model.label,
        engine: model.engine,
        tier: model.tier,
        billing: model.billing
      })),
      ...(file ? { file: path.posix.join(managed, path.basename(file)) } : {})
    };
  }

  async previewRoute(text: string): Promise<RouteDecision | undefined> {
    return this.engineHub.route(text);
  }

  /** Claude model for a chat reply: the first Claude model in the task's routing chain. */
  private async chatModelFor(text: string, conversationId: string): Promise<string | undefined> {
    if (!this.requireState().settings.smartRouting) return undefined;
    const classification = classifyRoute(text);
    // Delegated kinds (code, image) still get a conversational answer in chat.
    const kind =
      classification.kind === "code" || classification.kind === "image" ? "chat" : classification.kind;
    const { policy, catalog } = await this.engineHub.routing();
    const key =
      classification.complexity === 3 && policy[`${kind}.hard`] ? `${kind}.hard` : kind;
    const model = (policy[key] ?? [])
      .map((id) => catalog.find((item) => item.id === id))
      .find((item) => item?.engine === "claude");
    if (!model) return undefined;
    await this.log(
      "ai",
      "route.chat",
      "completed",
      `${key} → ${model.label} (${classification.reason})`,
      conversationId
    );
    return model.model;
  }

  /** Image generation is delegated (Codex on the ChatGPT plan); files land in Images/ in the Vault. */
  async generateImage(prompt: string, conversationId?: string): Promise<string[]> {
    const id = createId("image");
    const workDir = path.join(this.userDataPath, "images", id);
    this.emit({ type: "companionState", state: "working", label: "Image" });
    try {
      const result = await this.engineHub.run(
        { kind: "image", complexity: 2, reason: "image request" },
        { prompt, cwd: workDir, access: "write", image: true, timeoutMs: 6 * 60_000 }
      );
      const images = (await fs.readdir(workDir).catch(() => [] as string[])).filter((file) =>
        /\.(png|jpe?g|webp)$/i.test(file)
      );
      const day = dayKey(new Date());
      const managed = this.requireState().settings.brainManagedFolder;
      const vaultDir = path.join(await this.getBrainPath(), managed, "Images", day);
      await fs.mkdir(vaultDir, { recursive: true });
      const saved: string[] = [];
      for (const file of images) {
        const target = path.join(vaultDir, `${id.slice(-6)}-${file}`);
        await fs.copyFile(path.join(workDir, file), target);
        saved.push(path.posix.join(managed, "Images", day, path.basename(target)));
      }
      const text = saved.length
        ? `Готово (${result.model.label}):\n${saved.map((file) => `- [[${file}]]`).join("\n")}`
        : `Не получилось сгенерировать изображение: ${result.error ?? result.text.slice(0, 300)}`;
      await this.log("image", "image.generate", saved.length ? "completed" : "failed", text, conversationId);
      if (conversationId) await this.postAssistantMessage(conversationId, text);
      void this.speak(saved.length ? "Картинка готова." : "Картинку сделать не получилось.");
      return saved;
    } finally {
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  // ---- Channels (Telegram) ---------------------------------------------------

  private notifier: ((text: string) => void) | undefined;
  private fileSender: ((files: string[], caption: string) => Promise<void>) | undefined;

  setFileSender(sender: ((files: string[], caption: string) => Promise<void>) | undefined): void {
    this.fileSender = sender;
  }

  /** Telegram (or another channel) receives pushes: agents, night shift, morning brief. */
  setNotifier(notifier: ((text: string) => void) | undefined): void {
    this.notifier = notifier;
  }

  private notify(text: string): void {
    try {
      this.notifier?.(text);
    } catch {
      // A channel problem never breaks the job that reported.
    }
  }

  private async telegramConversation(): Promise<Conversation> {
    const state = this.requireState();
    const id = state.settings.telegramConversationId;
    const existing = id ? state.conversations.find((item) => item.id === id) : undefined;
    if (existing) return existing;
    const conversation = await this.createConversation({ title: "Telegram" });
    state.settings = { ...state.settings, telegramConversationId: conversation.id };
    await this.persist();
    return conversation;
  }

  async newTelegramConversation(): Promise<void> {
    const conversation = await this.createConversation({ title: "Telegram" });
    const state = this.requireState();
    state.settings = { ...state.settings, telegramConversationId: conversation.id };
    await this.persist();
  }

  /**
   * Sends a message from a channel through the normal chat path and waits for the reply,
   * so commands, skills, agents and the brain behave exactly like in the app.
   */
  async askFromChannel(
    text: string,
    timeoutMs = 15 * 60_000,
    channel: "telegram" | "claude-code" | "quick" | "phone" = "telegram"
  ): Promise<string> {
    const conversation =
      channel === "telegram"
        ? await this.telegramConversation()
        : channel === "quick"
          ? await this.titledConversation(QUICK_TITLE)
          : channel === "phone"
            ? await this.titledConversation(PHONE_TITLE)
            : await this.bridgeConversation();
    return new Promise<string>((resolve, reject) => {
      let assistantId: string | undefined;
      const finish = (fn: () => void) => {
        clearTimeout(timer);
        unsubscribe();
        fn();
      };
      const timer = setTimeout(
        () => finish(() => reject(new Error("Zaru did not answer in time; the reply will be in the app."))),
        timeoutMs
      );
      const unsubscribe = this.subscribe((event) => {
        if (event.type !== "message" || event.conversationId !== conversation.id) return;
        const message = event.message;
        if (message.role !== "assistant") return;
        if (!assistantId && message.status === "streaming") assistantId = message.id;
        if (message.id !== assistantId || message.status === "streaming") return;
        const reply = message.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("\n")
          .trim();
        finish(() => resolve(reply || "(пустой ответ)"));
      });
      this.sendMessage(conversation.id, text).catch((error: unknown) =>
        finish(() => reject(error instanceof Error ? error : new Error(String(error))))
      );
    });
  }

  // ---- Claude Code bridge (MCP): the same Zaru, reached from a Claude Code chat --------------

  /** One conversation in the app shows everything asked through Claude Code. */
  private async bridgeConversation(): Promise<Conversation> {
    return this.titledConversation(BRIDGE_TITLE);
  }

  private async titledConversation(title: string): Promise<Conversation> {
    const existing = this.requireState().conversations.find((item) => item.title === title);
    return existing ?? this.createConversation({ title });
  }

  /** The conversation that keeps what was asked in the quick bar (⌥Space). */
  async quickConversationId(): Promise<string> {
    return (await this.titledConversation(QUICK_TITLE)).id;
  }

  /** Tools the Claude Code MCP server calls. Returns plain text for the model. */
  async bridgeCall(tool: string, args: Record<string, unknown>): Promise<string> {
    const text = (key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
    switch (tool) {
      case "ask": {
        const message = text("message");
        if (!message) throw new Error("message is empty");
        await this.log("ai", "bridge.ask", "completed", message.slice(0, 120));
        return this.askFromChannel(message, 10 * 60_000, "claude-code");
      }
      case "search": {
        const query = text("query");
        if (!query) throw new Error("query is empty");
        const limit = Math.min(Math.max(Number(args.limit) || 8, 1), 20);
        const results = await this.searchMemory({ query, limit: limit + 10 });
        // Journal, CRM and finance stay private unless the user allows them in the app.
        const allowSensitive = this.requireState().settings.sensitiveContextPolicy === "always";
        const shown = results.filter((result) => allowSensitive || !result.sensitive).slice(0, limit);
        const hidden = results.length - results.filter((result) => allowSensitive || !result.sensitive).length;
        if (!shown.length) return hidden ? `Нашлось только в личных разделах (${hidden}); они скрыты настройкой приватности.` : "Ничего не нашёл в Second Brain.";
        return [
          ...shown.map((result, i) => `${i + 1}. ${result.title} — ${result.path}\n${result.excerpt.replace(/\s+/g, " ").slice(0, 400)}`),
          ...(hidden ? [`(ещё ${hidden} в личных разделах скрыто)`] : [])
        ].join("\n\n");
      }
      case "read_note": {
        const rel = text("path").replace(/^\/+/, "");
        const vault = await this.getBrainPath();
        const file = path.resolve(vault, rel);
        if (!file.startsWith(`${path.resolve(vault)}${path.sep}`)) throw new Error("path must be inside the Vault");
        if (/^(journal|CRM|finance)(\/|$)/i.test(rel) && this.requireState().settings.sensitiveContextPolicy !== "always") {
          return "Эта папка личная (journal, CRM, finance) и закрыта настройкой приватности Zaru.";
        }
        const body = await fs.readFile(file, "utf8");
        return body.length > 40_000 ? `${body.slice(0, 40_000)}\n\n…(обрезано)` : body;
      }
      case "save": {
        const body = text("text");
        if (!body) throw new Error("text is empty");
        const project = text("project");
        const saved = await saveText({ text: body, ...(project ? { project } : {}) }, await this.importDeps());
        await this.log("memory", "bridge.save", "completed", saved.rel);
        await this.reindexQuietly();
        return `Сохранил «${saved.title}» → ${saved.project ? `проект «${saved.project}» и ` : ""}${saved.rel}`;
      }
      case "projects": {
        const projects = await this.listProjects();
        if (!projects.length) return "Карточек проектов пока нет.";
        return projects
          .filter((project) => !project.archived)
          .map((project) => `• ${project.name} — ${project.areaLabel}, ${project.statusLabel}${project.summary ? `: ${project.summary}` : ""}`)
          .join("\n");
      }
      case "project": {
        const name = text("name");
        const archive = await this.projectArchive();
        const card = name ? await archive.find(name) : undefined;
        if (!card) return `Не нашёл проект «${name}». Список: инструмент projects.`;
        return projectContext(archive, card);
      }
      default:
        throw new Error(`unknown tool: ${tool}`);
    }
  }

  /** Transcribes a voice note file (any format ffmpeg reads) with the local recognizer. */
  async transcribeFile(file: string): Promise<string> {
    const wav = `${file}.wav`;
    try {
      await new Promise<void>((resolve, reject) =>
        execFile(
          ffmpegBinary(),
          ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-ac", "1", "-ar", "16000", wav],
          { timeout: 60_000 },
          (error) => (error ? reject(new Error(`ffmpeg could not read the voice note: ${error.message}`)) : resolve())
        )
      );
      const audio = await fs.readFile(wav);
      const result = await this.transcribeVoice({
        audioBase64: audio.toString("base64"),
        mimeType: "audio/wav",
        localOnly: true
      });
      return result.text;
    } finally {
      await fs.rm(wav, { force: true });
    }
  }

  // ---- Projects: one card per project in the Vault, a map of all of them -------------------

  async projectArchive(): Promise<ProjectArchive> {
    const settings = this.requireState().settings;
    return new ProjectArchive(path.join(await this.getBrainPath(), settings.brainManagedFolder));
  }

  async projectDeps(): Promise<ProjectDeps> {
    return { archive: await this.projectArchive(), hub: this.engineHub, workRoot: path.join(this.userDataPath, "content") };
  }

  /** Project commands; undefined = not one (a "запомни" without a project goes to Memories as before). */
  private async tryProjectCommand(text: string): Promise<string | undefined> {
    const command = parseProjectCommand(text);
    if (!command) return undefined;
    const deps = await this.projectDeps();
    const { archive } = deps;
    const missing = (name: string) => `Не нашёл проект «${name}». «Мои проекты» покажет все.`;
    switch (command.kind) {
      case "connect": {
        this.emit({ type: "companionState", state: "working", label: "изучаю папку" });
        try {
          const { card, created, model } = await connectFolder(command.folder, deps, {
            ...(command.name ? { name: command.name } : {}),
            ...(command.area ? { area: command.area } : {})
          });
          await this.log("tool", "project.connect", "completed", `${card.name}: ${command.folder} (${model})`);
          await this.reindexQuietly();
          return `${created ? "Завёл проект" : "Обновил проект"} «${card.name}» (${AREAS[card.area]}, ${STATUSES[card.status]}): ${card.summary}\nКарточка: [[${archive.relPath(card).replace(/\.md$/, "")}]]. Каждую ночь допишу, что изменилось в папке.`;
        } finally {
          this.emit({ type: "companionState", state: "idle" });
        }
      }
      case "add": {
        const card = await addProject(deps, { name: command.name, ...(command.area ? { area: command.area } : {}) });
        await this.log("tool", "project.add", "completed", card.name);
        return `Проект «${card.name}» в карте (${AREAS[card.area]}). Подключи его папку («подключи папку ~/… как проект ${card.name}»), ссылку («добавь в проект ${card.name} ссылку …») или просто расскажи: «запомни по проекту ${card.name}: …».`;
      }
      case "list":
        return archive.mapText();
      case "about": {
        const card = await archive.find(command.name);
        return card ? projectBrief(archive, card) : missing(command.name);
      }
      case "status": {
        const card = await archive.find(command.name);
        if (!card) return missing(command.name);
        await archive.setStatus(card.slug, command.status);
        await archive.addLine(card.slug, "Что нового", `статус: ${STATUSES[command.status]}`);
        return `«${card.name}»: ${STATUSES[command.status]}${command.status === "done" || command.status === "dropped" ? ", перенёс в архив" : ""}.`;
      }
      case "area": {
        const card = await archive.find(command.name);
        if (!card) return missing(command.name);
        await archive.save({ ...card, area: command.area });
        return `«${card.name}» теперь в сфере «${AREAS[command.area]}».`;
      }
      case "link": {
        const card = await archive.find(command.name);
        if (!card) return missing(command.name);
        await archive.save({ ...card, links: [...new Set([...card.links, command.link])] });
        return `Добавил ссылку в «${card.name}».`;
      }
      case "refresh": {
        if (command.name) {
          const card = await archive.find(command.name);
          if (!card) return missing(command.name);
          const news = await refreshProject(card, deps);
          return news ? `«${card.name}»: ${news}` : `В папках «${card.name}» нового нет.`;
        }
        const updates = await refreshProjects(deps);
        return updates.length ? updates.map((item) => `- ${item.name}: ${item.news}`).join("\n") : "В папках проектов нового нет.";
      }
      case "note": {
        const [card, ...others] = await archive.mentioned(command.text);
        if (!card) return undefined;
        if (others.length) return `Это про какой проект: ${[card, ...others].map((item) => `«${item.name}»`).join(" или ")}? Скажи «запомни по проекту …: …».`;
        const note = command.text.replace(/^(?:по|про|для)\s+проект\S*\s+/iu, "").trim();
        const decision = /(?:^|[\s,:;])(решил[аи]?|решено|договорил\S*|выбрал[аи]?|будем|делаем)(?=[\s,.:;!?]|$)/iu.test(note);
        await archive.addLine(card.slug, decision ? "Решения" : "Заметки", note);
        await this.log("memory", "project.note", "completed", `${card.name}: ${note}`);
        return `Записал в «${card.name}» → ${decision ? "Решения" : "Заметки"}.`;
      }
    }
  }

  async listProjects(): Promise<ProjectInfo[]> {
    const archive = await this.projectArchive();
    return (await archive.list()).map((card) => ({
      slug: card.slug,
      name: card.name,
      area: card.area,
      areaLabel: AREAS[card.area],
      status: card.status,
      statusLabel: STATUSES[card.status],
      summary: card.summary,
      folders: card.folders,
      links: card.links,
      updated: card.updated,
      archived: card.archived,
      path: archive.relPath(card)
    }));
  }

  async connectProjectFolder(folder: string): Promise<{ projects: ProjectInfo[]; message?: string }> {
    const message = await this.tryProjectCommand(`подключи папку ${folder}`).catch((error: unknown) => `Не получилось: ${errorMessage(error)}`);
    return { projects: await this.listProjects(), ...(message ? { message } : {}) };
  }

  async refreshAllProjects(): Promise<{ projects: ProjectInfo[]; message?: string }> {
    const message = await this.tryProjectCommand("обнови проекты").catch((error: unknown) => `Не получилось: ${errorMessage(error)}`);
    return { projects: await this.listProjects(), ...(message ? { message } : {}) };
  }

  private async reindexQuietly(): Promise<void> {
    await this.reindexVault().catch(() => undefined);
  }

  private deadlineRadar(): DeadlineRadar {
    return new DeadlineRadar(this.nightWorkRoot());
  }

  /** Active project cards and notes changed in the last 45 days (never journal / CRM / finance or imported chats). */
  private async radarSource(): Promise<RadarSource> {
    const root = await this.getBrainPath();
    const managed = this.requireState().settings.brainManagedFolder;
    const archive = await this.projectArchive();
    const skipTop = new Set([".obsidian", ".trash", ".git"]);
    const skipManaged = new Set(["Claude Code", "Codex", "Conversations", "ChatGPT", "Claude", "Projects", "Agents", "Artifacts", "Memories"]);
    return {
      cards: async () => {
        const out = [];
        for (const card of await archive.list()) {
          if (card.archived || card.status === "done" || card.status === "dropped") continue;
          const read = await archive.read(card.slug);
          if (read) out.push({ name: card.name, path: archive.relPath(card), updated: card.updated, sections: read.sections });
        }
        return out;
      },
      notes: async () => {
        const out: Array<{ path: string; text: string }> = [];
        const since = Date.now() - 45 * 86_400_000;
        const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
          if (depth > 6 || out.length >= 400) return;
          const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
          for (const entry of entries) {
            const name = entry.name;
            const relPath = rel ? `${rel}/${name}` : name;
            if (name.startsWith(".") || (!rel && skipTop.has(name))) continue;
            if (/^(journal|crm|finance)$/i.test(name)) continue;
            if (rel === managed && skipManaged.has(name)) continue;
            if (entry.isDirectory()) await walk(path.join(dir, name), relPath, depth + 1);
            else if (name.endsWith(".md")) {
              const stat = await fs.stat(path.join(dir, name)).catch(() => undefined);
              if (!stat || stat.mtimeMs < since || stat.size > 300_000) continue;
              // Scans list finds nobody chose yet; in an application only the checklist holds real deadlines
              // (research and letters quote every date on the page).
              if (relPath.startsWith(`${managed}/${SCANS_DIR}/`)) continue;
              const text = await fs.readFile(path.join(dir, name), "utf8");
              if (relPath.startsWith(`${managed}/${APPLICATIONS_DIR}/`)) {
                if (name === "Отклик.md") out.push({ path: relPath, text: section(text, "Чек-лист") });
                continue;
              }
              out.push({ path: relPath, text });
            }
          }
        };
        await walk(root, "", 0);
        return out;
      }
    };
  }

  async radarItems(now = new Date(), toDays = 30): Promise<RadarItem[]> {
    return this.deadlineRadar().scan(await this.radarSource(), now, -3, toDays);
  }

  /** «дедлайн X 20 декабря», «какие дедлайны», «убери дедлайн X». */
  private async tryDeadlineCommand(text: string): Promise<string | undefined> {
    const trimmed = text.trim();
    const now = new Date();
    if (/^(?:какие|покажи|мои)?\s*(?:дедлайны|сроки|радар(?: дедлайнов)?)\s*\??$/i.test(trimmed)) {
      const items = await this.radarItems(now, 30);
      if (!items.length) return "В ближайшие 30 дней дедлайнов не нашёл — ни в карточках проектов, ни в свежих заметках.";
      return `Дедлайны на 30 дней:\n${items.map((item) => `- ${dueLabel(item)}: ${item.text}${item.manual ? "" : ` [${item.from}]`}${item.quietDays ? ` — тишина ${item.quietDays} дн.` : ""}`).join("\n")}`;
    }
    const remove = /^(?:убери|удали|отмени|закрой)\s+(?:дедлайн|срок)\s+(?:про\s+)?(.+)$|^(?:дедлайн|срок)\s+(.+?)\s+(?:готов|сделан|закрыт|выполнен)\.?$/i.exec(trimmed);
    if (remove) {
      const about = (remove[1] ?? remove[2] ?? "").replace(/[.!]+$/, "").trim();
      const gone = await this.deadlineRadar().remove(about);
      if (gone.length) return gone.length === 1 ? `Убрал дедлайн: ${gone[0]!.text}.` : `Убрал ${gone.length} дедлайна.`;
      return "Такого дедлайна, добавленного вручную, нет. Найденные в заметках уйдут сами, когда отметишь задачу [x] или поменяешь строку.";
    }
    const parsed = parseDeadlineCommand(trimmed, now);
    if (!parsed) return undefined;
    const item = await this.deadlineRadar().add(parsed.text, parsed.due);
    await this.log("tool", "deadline.add", "completed", `${item.due}: ${item.text}`);
    const days = Math.round((new Date(`${item.due}T00:00:00`).getTime() - new Date(dayKey(now) + "T00:00:00").getTime()) / 86_400_000);
    const radar = this.requireState().settings.deadlineRadar ? "" : " Чтобы я сам предупреждал по утрам, включи «Радар дедлайнов» в настройках.";
    return `Записал дедлайн ${dueLabel({ due: item.due, days })}: ${item.text}.${radar}`;
  }

  /** Once a day after 9:00: one reminder with what is close (rings like any reminder: voice + Telegram). */
  private async checkDeadlineRadar(now: Date): Promise<void> {
    if (!this.requireState().settings.deadlineRadar || now.getHours() < 9) return;
    const stateFile = path.join(this.nightWorkRoot(), "radar-state.json");
    const today = dayKey(now);
    const last = await fs.readFile(stateFile, "utf8").then((raw) => (JSON.parse(raw) as { day?: string }).day).catch(() => undefined);
    if (last === today) return;
    await fs.mkdir(path.dirname(stateFile), { recursive: true });
    await fs.writeFile(stateFile, JSON.stringify({ day: today }), "utf8");
    const warning = radarWarning(await this.radarItems(now, 7));
    if (!warning) return;
    await this.reminderBook().add(warning, now, now, { source: `radar:${today}` });
    await this.log("tool", "deadline.radar", "completed", warning.split("\n").length - 1 + " deadline(s) close.");
  }

  // ---- Opportunity scan ------------------------------------------------------------------

  private opportunityStateFile(): string {
    return path.join(this.nightWorkRoot(), "opportunity-scan.json");
  }

  /** Mondays from 9:00, once a week, when «Поиск возможностей» is on. Runs in the background. */
  private async checkOpportunityScan(now: Date): Promise<void> {
    if (!this.requireState().settings.opportunityScan || this.opportunityScanning) return;
    const last = await fs.readFile(this.opportunityStateFile(), "utf8").then((raw) => (JSON.parse(raw) as { day?: string }).day).catch(() => undefined);
    if (!scanDue(now, last)) return;
    void this.startOpportunityScan("schedule");
  }

  /** Starts the scan without waiting (it takes 10–40 minutes); the result rings as a reminder. */
  async startOpportunityScan(trigger: "chat" | "schedule"): Promise<string> {
    if (this.opportunityScanning) return "Поиск возможностей уже идёт — пришлю итог, когда закончу.";
    this.opportunityScanning = true;
    const started = new Date();
    await fs.mkdir(this.nightWorkRoot(), { recursive: true });
    await fs.writeFile(this.opportunityStateFile(), JSON.stringify({ day: dayKey(started), at: started.toISOString() }), "utf8");
    void (async () => {
      const managed = this.requireState().settings.brainManagedFolder;
      try {
        const result = await runOpportunityScan({
          managedRoot: path.join(await this.getBrainPath(), managed),
          workDir: path.join(this.userDataPath, "content", "opportunities"),
          now: started,
          run: (prompt, cwd) =>
            this.engineHub.run(
              { kind: "research", complexity: 3, reason: "weekly opportunity scan" },
              { prompt, cwd, access: "read", timeoutMs: 40 * 60_000, maxTurns: 150 },
              // Once a week and a lot of reading: the strongest model, when it is ready.
              "claude:opus"
            )
        });
        const head = result.fresh ? `Поиск возможностей: ${result.fresh} новых.` : "Поиск возможностей: сильных новых нет.";
        await this.reminderBook().add(`${head} ${result.summary} Заметка: ${managed}/${result.rel}`.trim(), new Date(), new Date(), { source: `opportunities:${dayKey(started)}` });
        await this.log("tool", "opportunity.scan", "completed", `${result.fresh} new → ${result.rel} (${trigger})`);
        await this.reindexQuietly();
      } catch (error) {
        await this.log("tool", "opportunity.scan", "failed", errorMessage(error));
        if (trigger === "chat") {
          await this.reminderBook().add(`Поиск возможностей не получился: ${errorMessage(error)}`, new Date(), new Date(), { source: `opportunities:${dayKey(started)}` });
        }
      } finally {
        this.opportunityScanning = false;
      }
    })();
    const auto = this.requireState().settings.opportunityScan ? "" : " Чтобы искал сам каждый понедельник, включи «Поиск возможностей» в настройках.";
    return `Запустил поиск возможностей по заметке «Карьера/Критерии поиска». Это 10–40 минут; итог пришлю напоминанием, а находки будут в «Карьера/Сканы».${auto}`;
  }

  // ---- Career: applications ---------------------------------------------------------------

  private async applicationBook(): Promise<ApplicationBook> {
    return new ApplicationBook(path.join(await this.getBrainPath(), this.requireState().settings.brainManagedFolder));
  }

  async careerOverview(): Promise<CareerOverview> {
    const book = await this.applicationBook();
    const applications = await book.list(this.preparingApplications);
    const candidates = await candidatesFromScans(book.managedRoot, applications);
    const scans = (await fs.readdir(path.join(book.managedRoot, SCANS_DIR)).catch(() => [] as string[])).filter((name) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(name)).sort();
    const last = scans.at(-1)?.slice(0, 10);
    return {
      applications,
      candidates,
      scanning: this.opportunityScanning,
      ...(last ? { lastScan: last } : {}),
      scanEnabled: this.requireState().settings.opportunityScan
    };
  }

  /** What needs the user in career today; undefined when there are no applications and no finds. */
  async careerToday(now = new Date()): Promise<CareerDigest | undefined> {
    const book = await this.applicationBook();
    const applications = await book.list(this.preparingApplications);
    const finds = (await candidatesFromScans(book.managedRoot, applications)).length;
    if (!applications.length && !finds) return undefined;
    return careerDigest(applications, finds, now);
  }

  async careerDetail(id: string): Promise<ApplicationDetail> {
    return (await this.applicationBook()).detail(id, this.preparingApplications.has(id));
  }

  async careerCreate(input: NewApplicationInput): Promise<ApplicationDetail> {
    const book = await this.applicationBook();
    const id = await book.create(input);
    await this.log("tool", "career.add", "completed", id);
    return book.detail(id);
  }

  /** A find from a scan becomes an application, and preparation starts right away. */
  async careerFromCandidate(key: string): Promise<ApplicationDetail> {
    const book = await this.applicationBook();
    const candidate = (await candidatesFromScans(book.managedRoot, await book.list())).find((item) => item.key === key);
    if (!candidate) throw new Error("Эта находка уже в откликах или скан изменился — обнови экран.");
    const notes = [candidate.why ? `Почему подходит (из скана): ${candidate.why}` : "", candidate.deadline ? `Срок из скана: ${candidate.deadline}` : "", `Источник: [[${this.requireState().settings.brainManagedFolder}/${candidate.from.replace(/\.md$/, "")}]]`]
      .filter(Boolean)
      .join("\n");
    const id = await book.create({ title: candidate.title, org: candidate.org, track: candidate.track, notes, ...(candidate.url ? { url: candidate.url } : {}) });
    await this.careerPrepare(id);
    return book.detail(id, true);
  }

  /** Research, tailored CV, letters and checklist; runs in the background, ends with a reminder. */
  /** «подготовь отклик <ссылка или текст>» from the chat, Telegram or voice. */
  private async tryApplyCommand(conversationId: string, text: string): Promise<string | undefined> {
    const command = parseApplyCommand(text);
    if (command === undefined) return undefined;
    if (command === null) return "Пришли ссылку на вакансию или текст объявления: «подготовь отклик https://…» или «подготовь отклик: <текст>».";
    const book = await this.applicationBook();
    const id = await book.create({ title: command.title, org: command.org, track: command.track, notes: command.notes, ...(command.url ? { url: command.url } : {}) });
    await this.log("tool", "career.add", "completed", `${id} (из чата)`);
    const fromTelegram = conversationId === this.requireState().settings.telegramConversationId;
    await this.careerPrepare(id, { sendFiles: fromTelegram });
    const what = command.title === UNKNOWN_TITLE ? (command.org ? `вакансию на ${command.org}` : "вакансию") : command.org ? `${command.title} — ${command.org}` : command.title;
    return `Готовлю отклик на ${what}: исследую, подстраиваю CV, пишу письмо и чек-лист. Обычно 2–5 минут. ${fromTelegram ? "CV.pdf и письмо пришлю сюда." : "Напомню, когда будет готово."} Отправляешь всегда сам.`;
  }

  async careerPrepare(id: string, options: { sendFiles?: boolean } = {}): Promise<ApplicationView> {
    const book = await this.applicationBook();
    const current = await book.view(id);
    if (this.preparingApplications.has(id)) return { ...current, preparing: true, status: "preparing" };
    this.preparingApplications.add(id);
    void (async () => {
      try {
        const result = await prepareApplication({
          book,
          id,
          now: new Date(),
          workDir: path.join(this.userDataPath, "content", "applications"),
          renderPdf: this.renderPdf,
          run: ({ prompt, cwd, web }) =>
            this.engineHub.run(
              { kind: web ? "research" : "chat", complexity: 3, reason: web ? "application research" : "application package" },
              web
                ? { prompt, cwd, access: "read", timeoutMs: 25 * 60_000, maxTurns: 80 }
                : { prompt, cwd, access: "none", timeoutMs: 10 * 60_000, maxTurns: 1 },
              "claude:opus"
            )
        });
        await this.log("tool", "career.prepare", "completed", `${id}${result.deadline ? ` (срок ${result.deadline})` : ""}`);
        const done = await book.view(id);
        const name = done.org ? `${done.title} — ${done.org}` : done.title;
        const sender = this.fileSender;
        if (options.sendFiles && sender) {
          const folder = path.dirname(book.absolute(id, "Отклик.md"));
          const files = [result.pdf ? "CV.pdf" : "CV.md", "Письмо.md"].map((file) => path.join(folder, file));
          await sender(files, `Отклик готов: ${name}${result.deadline ? ` (подать до ${result.deadline})` : ""}. Проверь и отправь сам, потом отметь «Отправлено» в Zaru → Карьера.`).catch(() => undefined);
        } else {
          await this.reminderBook().add(`Отклик готов: ${name}. Проверь CV и письмо в Zaru → Карьера, отправляешь сам.`, new Date(), new Date(), { source: `career:${id}` });
        }
        await this.reindexQuietly();
      } catch (error) {
        await book.patch(id, { status: current.status === "preparing" ? "found" : current.status, error: errorMessage(error) }).catch(() => undefined);
        if (options.sendFiles) this.notify(`Не получилось подготовить отклик (${current.title}): ${errorMessage(error)}`);
        await this.log("tool", "career.prepare", "failed", `${id}: ${errorMessage(error)}`);
      } finally {
        this.preparingApplications.delete(id);
      }
    })();
    return { ...current, preparing: true, status: "preparing" };
  }

  async careerSetStatus(id: string, status: ApplicationStatus): Promise<ApplicationDetail> {
    const book = await this.applicationBook();
    await book.setStatus(id, status);
    await this.log("tool", "career.status", "completed", `${id}: ${status}`);
    return book.detail(id, this.preparingApplications.has(id));
  }

  async careerToggleTask(id: string, index: number): Promise<ApplicationDetail> {
    const book = await this.applicationBook();
    await book.toggleTask(id, index);
    return book.detail(id, this.preparingApplications.has(id));
  }

  async careerAddTask(id: string, text: string): Promise<ApplicationDetail> {
    const book = await this.applicationBook();
    await book.addTask(id, text);
    return book.detail(id, this.preparingApplications.has(id));
  }

  /** Absolute path of a file in an application folder (or the folder itself), for opening. */
  async careerPath(id: string, file?: string): Promise<string> {
    const book = await this.applicationBook();
    return file ? book.absolute(id, file) : path.dirname(book.absolute(id));
  }

  // ---- Study ---------------------------------------------------------------------------

  private async studyLibrary(): Promise<StudyLibrary> {
    return new StudyLibrary(await this.getBrainPath(), this.requireState().settings.studyFolder, path.join(this.userDataPath, "study", "srs.json"));
  }

  private studyCardView(card: StudyCard & { topic: string; path: string }, subject: string, state: CardState | undefined, now: Date): StudyCardView {
    const preview = gradePreview(state, now);
    let status = "новая";
    if (state) {
      const days = Math.round((new Date(state.due).getTime() - now.getTime()) / 86_400_000);
      status = new Date(state.due) <= now ? "повторить" : days <= 0 ? "сегодня" : days === 1 ? "завтра" : `через ${days} дн.`;
    }
    return { id: card.id, question: card.question, answer: card.answer, source: card.source, topic: card.topic, path: card.path, subject, status, preview: [preview[0], preview[1], preview[2], preview[3]] };
  }

  async studyOverview(): Promise<StudyOverviewView> {
    const library = await this.studyLibrary();
    const exists = await fs.stat(library.root).then((stat) => stat.isDirectory(), () => false);
    const subjects = exists ? await library.overview() : [];
    return {
      folder: library.folder,
      exists,
      subjects,
      due: subjects.reduce((sum, item) => sum + item.due, 0),
      fresh: subjects.reduce((sum, item) => sum + item.fresh, 0)
    };
  }

  async studySubject(name: string): Promise<StudySubjectDetail> {
    const now = new Date();
    const data = await (await this.studyLibrary()).subject(name, now);
    return {
      name,
      overview: data.overview,
      requirements: data.requirements,
      topics: data.topics,
      cards: data.cards.map((card) => this.studyCardView(card, name, data.states[card.id], now))
    };
  }

  async studyTopic(rel: string): Promise<StudyTopicDetail> {
    const now = new Date();
    const library = await this.studyLibrary();
    const states = await library.states();
    const read = await library.readTopic(library.abs(rel), states, now);
    return {
      topic: read.topic,
      markdown: read.markdown,
      cards: read.cards.map((card) => this.studyCardView({ ...card, topic: read.topic.title, path: read.topic.path }, read.topic.subject, states[card.id], now))
    };
  }

  async studyReview(subject?: string): Promise<StudyCardView[]> {
    const now = new Date();
    const queue = await (await this.studyLibrary()).reviewQueue(subject || undefined, now);
    return queue.map((card) => this.studyCardView(card, card.subject, card.state, now));
  }

  async studyGrade(cardId: string, grade: number): Promise<void> {
    if (![0, 1, 2, 3].includes(grade)) throw new Error("Оценка 0–3.");
    await (await this.studyLibrary()).grade(cardId, grade as Grade);
  }

  async studyQuiz(subject: string, count = 10): Promise<StudyQuizQuestion[]> {
    const data = await (await this.studyLibrary()).subject(subject);
    return buildQuiz(data.cards, Math.max(3, Math.min(30, count)));
  }

  private async studyAsk(prompt: string, reason: string): Promise<string> {
    const scratch = path.join(this.userDataPath, "content", "study");
    await fs.mkdir(scratch, { recursive: true });
    const result = await this.engineHub.run({ kind: "chat", complexity: 2, reason }, { prompt, cwd: scratch, access: "none", timeoutMs: 6 * 60_000, maxTurns: 1 });
    if (!result.ok) throw new Error(result.error ?? "Модель не ответила.");
    return result.text;
  }

  /** Cards made from the topic's notes, written into the note under «## Карточки». */
  async studyGenerateCards(rel: string): Promise<{ added: number; detail: StudyTopicDetail }> {
    const library = await this.studyLibrary();
    const read = await library.readTopic(library.abs(rel), {}, new Date());
    if (read.topic.words < 25) throw new Error("В конспекте почти ничего нет — сначала добавь текст лекции.");
    this.emit({ type: "companionState", state: "working", label: "делаю карточки" });
    try {
      const count = Math.max(6, Math.min(20, Math.round(read.topic.words / 60)));
      const cards = parseCardsJson(await this.studyAsk(cardsPrompt(read.topic.title, read.topic.subject, read.markdown, count), "study cards"));
      const added = await library.appendCards(rel, cards);
      await this.log("tool", "study.cards", "completed", `${added} cards → ${rel}`);
      return { added, detail: await this.studyTopic(rel) };
    } finally {
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  /** A lecture / slides / transcript turned into notes in the topic. */
  async studyAddNotes(rel: string, raw: string): Promise<StudyTopicDetail> {
    const library = await this.studyLibrary();
    const read = await library.readTopic(library.abs(rel), {}, new Date());
    if (raw.trim().length < 40) throw new Error("Вставь текст лекции подлиннее.");
    this.emit({ type: "companionState", state: "working", label: "пишу конспект" });
    try {
      const notes = cleanNotes(await this.studyAsk(notesPrompt(read.topic.title, read.topic.subject, raw), "study notes"));
      if (!notes) throw new Error("Конспект не получился.");
      await library.appendNotes(rel, notes);
      await this.log("tool", "study.notes", "completed", rel);
      await this.reindexQuietly();
      return this.studyTopic(rel);
    } finally {
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  async studyCreateSubject(name: string): Promise<StudyOverviewView> {
    await (await this.studyLibrary()).createSubject(name);
    return this.studyOverview();
  }

  async studyCreateTopic(subject: string, title: string): Promise<string> {
    return (await this.studyLibrary()).createTopic(subject, title);
  }

  async studyAbsolutePath(rel: string): Promise<string> {
    return (await this.studyLibrary()).abs(rel);
  }

  private cleanupFile(): string {
    return path.join(this.nightWorkRoot(), "cleanup.json");
  }

  /** The last cleanup list, without what the user already handled or dismissed. */
  async getCleanup(): Promise<CleanupReport | undefined> {
    return fs
      .readFile(this.cleanupFile(), "utf8")
      .then((raw) => JSON.parse(raw) as CleanupReport)
      .catch(() => undefined);
  }

  async runCleanupScan(now = new Date()): Promise<CleanupReport> {
    const archive = await this.projectArchive();
    const report = await scanVault({
      root: await this.getBrainPath(),
      managedFolder: this.requireState().settings.brainManagedFolder,
      cards: (await archive.list()).map((card) => ({
        slug: card.slug,
        name: card.name,
        status: card.status,
        updated: card.updated,
        path: archive.relPath(card),
        archived: card.archived
      })),
      now
    });
    // What was dismissed before stays dismissed.
    const dismissed = new Set(
      await fs.readFile(this.cleanupFile() + ".dismissed", "utf8").then((raw) => JSON.parse(raw) as string[]).catch(() => [] as string[])
    );
    report.items = report.items.filter((item) => !dismissed.has(item.id));
    await fs.mkdir(this.nightWorkRoot(), { recursive: true });
    await fs.writeFile(this.cleanupFile(), JSON.stringify(report, null, 2), "utf8");
    await this.log("tool", "cleanup.scan", "completed", cleanupSummary(report));
    return report;
  }

  private cleanupUndoFile(): string {
    return path.join(this.nightWorkRoot(), "cleanup-undo.json");
  }

  private async cleanupUndoLog(): Promise<CleanupUndo[]> {
    return fs
      .readFile(this.cleanupUndoFile(), "utf8")
      .then((raw) => JSON.parse(raw) as CleanupUndo[])
      .catch(() => []);
  }

  private async saveCleanup(report: CleanupReport): Promise<void> {
    await fs.mkdir(this.nightWorkRoot(), { recursive: true });
    await fs.writeFile(this.cleanupFile(), JSON.stringify(report, null, 2), "utf8");
  }

  /** Both notes of a duplicate pair, to compare before anything moves. */
  async cleanupPreview(id: string): Promise<{ path: string; text: string; keep?: string; keepText?: string; same: boolean }> {
    const item = (await this.getCleanup())?.items.find((entry) => entry.id === id);
    if (!item) throw new Error("Этого пункта уже нет.");
    const root = path.resolve(await this.getBrainPath());
    const read = async (rel: string) => {
      const file = path.resolve(root, rel);
      if (!file.startsWith(root + path.sep)) throw new Error("Не тот путь.");
      return fs.readFile(file, "utf8").catch(() => "");
    };
    const text = await read(item.path);
    const keepText = item.keep ? await read(item.keep) : undefined;
    return {
      path: item.path,
      text: text.slice(0, 40_000),
      ...(item.keep ? { keep: item.keep, keepText: (keepText ?? "").slice(0, 40_000) } : {}),
      same: keepText !== undefined && duplicateKey(text) === duplicateKey(keepText)
    };
  }

  /**
   * One click on a cleanup item. Before anything goes to the trash the vault is snapshotted into the
   * local history (even when automatic backups are off), a duplicate is re-checked against its
   * original, and every change can be undone with cleanupUndo().
   */
  async cleanupAction(id: string, action: "trash" | "tick" | "pause" | "dismiss"): Promise<CleanupResult> {
    const report = await this.getCleanup();
    const item = report?.items.find((entry) => entry.id === id);
    if (!report || !item) return { ...(report ? { report } : {}), message: "Этого пункта уже нет." };
    const root = await this.getBrainPath();
    let message: string;
    let undo: CleanupUndo | undefined;
    if (action === "trash" && (item.kind === "duplicate" || item.kind === "empty")) {
      if (item.kind === "duplicate") {
        const preview = await this.cleanupPreview(id);
        if (!preview.same) return { report, message: "Заметки уже различаются — ничего не трогаю. Нажми «Проверить снова»." };
      } else {
        const text = await fs.readFile(path.resolve(root, item.path), "utf8").catch(() => "");
        if (text.replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/^#.*$/gm, "").replace(/[\s—\-*_>]+/g, "").length >= 20) {
          return { report, message: "В заметке появился текст — не трогаю. Нажми «Проверить снова»." };
        }
      }
      // A copy in the local history first; no snapshot, no trash.
      try {
        await snapshot(await this.backupDeps());
      } catch (error) {
        return { report, message: `Не получилось сделать снимок перед удалением (${errorMessage(error)}) — ничего не трогаю.` };
      }
      const moved = await moveToTrash(root, item.path);
      undo = { at: nowIso(), action, item, trashPath: moved };
      message = `«${item.title}» — в корзине хранилища, снимок сделан.`;
      await this.log("tool", "cleanup.trash", "completed", `${item.path} → ${moved}`);
    } else if (action === "tick" && item.kind === "task" && item.line) {
      if (!(await tickTask(root, item.path, item.line))) return { report, message: "Задача в заметке уже изменилась." };
      undo = { at: nowIso(), action, item };
      message = `Отметил выполненной: ${item.title}`;
    } else if (action === "pause" && item.kind === "stale" && item.slug) {
      await (await this.projectArchive()).setStatus(item.slug, "paused");
      undo = { at: nowIso(), action, item };
      message = `«${item.title}» — на паузе.`;
    } else {
      const file = this.cleanupFile() + ".dismissed";
      const ids = await fs.readFile(file, "utf8").then((raw) => JSON.parse(raw) as string[]).catch(() => [] as string[]);
      await fs.writeFile(file, JSON.stringify([...new Set([...ids, id])]), "utf8");
      undo = { at: nowIso(), action: "dismiss", item };
      message = "Оставил как есть — больше не покажу.";
    }
    report.items = report.items.filter((entry) => entry.id !== id);
    await this.saveCleanup(report);
    const log = [undo, ...(await this.cleanupUndoLog())].slice(0, 50);
    await fs.writeFile(this.cleanupUndoFile(), JSON.stringify(log, null, 2), "utf8");
    return { report, message, canUndo: true };
  }

  /** Reverts the most recent cleanup click and puts the item back in the list. */
  async cleanupUndo(): Promise<CleanupResult> {
    const [last, ...rest] = await this.cleanupUndoLog();
    const report = (await this.getCleanup()) ?? { generatedAt: nowIso(), items: [], scanned: 0 };
    if (!last) return { report, message: "Отменять нечего." };
    const root = await this.getBrainPath();
    const item = last.item;
    let message: string;
    if (last.action === "trash" && last.trashPath) {
      await restoreFromTrash(root, last.trashPath, item.path);
      message = `Вернул «${item.title}» на место.`;
    } else if (last.action === "tick" && item.line) {
      message = (await untickTask(root, item.path, item.line)) ? `Снова не выполнена: ${item.title}` : "Строку уже меняли — верни вручную.";
    } else if (last.action === "pause" && item.slug) {
      await (await this.projectArchive()).setStatus(item.slug, "active");
      message = `«${item.title}» — снова в работе.`;
    } else {
      const file = this.cleanupFile() + ".dismissed";
      const ids = await fs.readFile(file, "utf8").then((raw) => JSON.parse(raw) as string[]).catch(() => [] as string[]);
      await fs.writeFile(file, JSON.stringify(ids.filter((value) => value !== item.id)), "utf8");
      message = "Пункт снова в списке.";
    }
    if (!report.items.some((entry) => entry.id === item.id)) report.items = [item, ...report.items];
    await this.saveCleanup(report);
    await fs.writeFile(this.cleanupUndoFile(), JSON.stringify(rest, null, 2), "utf8");
    await this.log("tool", "cleanup.undo", "completed", `${last.action} ${item.path}`);
    return { report, message, canUndo: rest.length > 0 };
  }

  /** Sundays after 10:00, once a week: scan and ring one reminder if there is something to clean. */
  private async checkWeeklyCleanup(now: Date): Promise<void> {
    if (!this.requireState().settings.weeklyCleanup || now.getDay() !== 0 || now.getHours() < 10) return;
    const last = await this.getCleanup();
    if (last && now.getTime() - new Date(last.generatedAt).getTime() < 5 * 86_400_000) return;
    const report = await this.runCleanupScan(now);
    if (report.items.length) {
      await this.reminderBook().add(`${cleanupSummary(report)} Открой Zaru → «Сегодня» → Уборка.`, now, now, { source: `cleanup:${dayKey(now)}` });
    }
  }

  /** Everything for the «Сегодня» screen. */
  async getToday(): Promise<TodaySnapshot> {
    const now = new Date();
    const quiet = <T,>(promise: Promise<T>, fallback: T) => promise.catch(() => fallback);
    const cached = this.calendarCache && Date.now() - this.calendarCache.at < 5 * 60_000 ? this.calendarCache.events : undefined;
    let calendarError: string | undefined;
    const [events, reminders, deadlines, night, projects, drafts, career] = await Promise.all([
      cached
        ? Promise.resolve(cached)
        : listTodayCalendarEvents()
            .then((list) => {
              this.calendarCache = { at: Date.now(), events: list };
              return list;
            })
            .catch((error: unknown) => {
              calendarError = errorMessage(error);
              return [] as CalendarEvent[];
            }),
      quiet(this.reminderBook().active(), []),
      quiet(this.radarItems(now, 14), []),
      quiet(this.getNightStatus(), undefined),
      quiet(this.listProjects(), []),
      quiet(this.contentVault().then((vault) => vault.reviewDrafts(12)), []),
      quiet(this.careerToday(now), undefined)
    ]);
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const weekAgo = dayKey(new Date(now.getTime() - 7 * 86_400_000));
    const nightInfo = night ? nightSummary(night) : undefined;
    return {
      generatedAt: now.toISOString(),
      dateLabel: now.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" }),
      events,
      ...(calendarError ? { calendarError } : {}),
      reminders: reminders
        .filter((item) => item.status === "ringing" || new Date(item.at).getTime() < endOfDay)
        .map((item) => ({ id: item.id, text: item.text, at: item.at, when: reminderWhen(item, now), ringing: item.status === "ringing" })),
      deadlines: deadlines.map((item) => ({
        id: item.id,
        due: item.due,
        days: item.days,
        label: dueLabel(item),
        text: item.text,
        from: item.from,
        ...(item.path ? { path: item.path } : {}),
        ...(item.manual ? { manual: true } : {}),
        ...(item.quietDays ? { quietDays: item.quietDays } : {})
      })),
      night: {
        queued: nightInfo?.queue.filter((item) => item.status === "pending").length ?? 0,
        items: nightInfo?.queue.filter((item) => item.status === "pending").map((item) => item.text).slice(0, 5) ?? [],
        ...(nightInfo?.lastRun ? { lastRun: { day: nightInfo.lastRun.day, done: nightInfo.lastRun.done, failed: nightInfo.lastRun.failed } } : {})
      },
      approvals: collectApprovals({ drafts, runs: this.agentRuns, codexTasks: this.codexService.list(), computerPlans: this.computerService.listPlans() }).length,
      projects: projects
        .filter((item) => !item.archived && item.updated >= weekAgo)
        .sort((a, b) => b.updated.localeCompare(a.updated))
        .slice(0, 6)
        .map((item) => ({ slug: item.slug, name: item.name, statusLabel: item.statusLabel, summary: item.summary, updated: item.updated, path: item.path })),
      radarEnabled: this.requireState().settings.deadlineRadar,
      ...(career ? { career } : {})
    };
  }

  private reminderBook(): ReminderBook {
    return new ReminderBook(this.nightWorkRoot());
  }

  /** "напомни …", "какие напоминания", "отмени напоминание про …"; undefined = not a reminder command. */
  private async tryReminderCommand(text: string): Promise<string | undefined> {
    const now = new Date();
    const book = this.reminderBook();
    const parsed = parseReminder(text, now);
    if (parsed) {
      const reminder = await book.add(parsed.text, parsed.at, now, parsed.repeat ? { repeat: parsed.repeat } : {});
      const when = reminderWhen(reminder, now);
      await this.log("tool", "reminder.add", "completed", `${when}: ${reminder.text}`);
      const settings = this.requireState().settings;
      const where = !settings.telegramChatId
        ? " Telegram не привязан, поэтому скажу вслух, если Zaru будет открыт."
        : (await this.briefScheduled("reminders"))
          ? ""
          : " Если Zaru будет закрыт, включи «Напоминания при закрытом Zaru» в настройках Telegram.";
      const first = parsed.repeat ? ` Первый раз — ${whenLabel(parsed.at, now)}.` : "";
      return `Напомню ${when}: ${reminder.text}.${first}${where}`;
    }
    const trimmed = text.trim();
    if (REMINDER_LIST_RE.test(trimmed)) {
      const active = await book.active();
      if (!active.length) return "Напоминаний нет.";
      return `Напоминания:\n${active.map((item) => `- ${reminderWhen(item, now)}: ${item.text}`).join("\n")}`;
    }
    const cancel = REMINDER_CANCEL_RE.exec(trimmed);
    if (cancel) {
      const active = await book.active();
      const about = (cancel[2] ?? cancel[3] ?? "").replace(/[.!]+$/, "").trim().toLowerCase();
      const targets = cancel[1]
        ? active
        : about
          ? active.filter((item) => item.text.toLowerCase().includes(about))
          : active.length === 1
            ? active
            : [];
      if (!targets.length) {
        return active.length ? "Какое отменить? Скажи «отмени напоминание про …» или «отмени все напоминания»." : "Напоминаний нет.";
      }
      for (const item of targets) await book.done(item.id);
      await this.log("tool", "reminder.cancel", "completed", targets.map((item) => item.text).join("; "));
      return targets.length === 1 ? `Отменил: ${targets[0]!.text}.` : `Отменил ${targets.length} напоминания.`;
    }
    return undefined;
  }

  setReminderSender(sender: ((id: string, text: string, voiceFile?: string) => Promise<boolean>) | undefined): void {
    this.reminderSender = sender;
  }

  /** «Принял» / «+10 мин» from Telegram. */
  async reminderAction(id: string, action: "done" | "snooze", callbackId: string): Promise<string> {
    const answer = await applyReminderTap(this.reminderBook(), { callbackId, reminderId: id, action }, new Date());
    if (answer.startsWith("Принято")) await this.log("tool", "reminder.done", "completed", id);
    return answer;
  }

  /** Checks reminders every 30 s while Zaru runs; the heartbeat tells the launchd runner to stand aside. */
  startReminderClock(): void {
    if (this.reminderTimer) return;
    const tick = () => void this.ringDueReminders().catch((error: unknown) => void this.log("system", "reminder.ring", "failed", errorMessage(error)));
    this.reminderTimer = setInterval(tick, REMINDER_TICK_MS);
    tick();
    // Auto-memory catches up on finished days a couple of minutes after start, then every 3 hours.
    if (!this.autoMemoryTimer) {
      setTimeout(() => void this.runAutoMemory(), 2 * 60_000);
      this.autoMemoryTimer = setInterval(() => {
        void this.runAutoMemory();
        void this.watchChatgptExport();
        void this.runVaultBackup();
        if (this.requireState().settings.aiSessionsSync) void this.importAiSessionsNow();
      }, 3 * 60 * 60_000);
      setTimeout(() => void this.watchChatgptExport(), 3 * 60_000);
      setTimeout(() => void this.runVaultBackup(), 4 * 60_000);
    }
  }

  private async autoMemoryDeps(): Promise<AutoMemoryDeps> {
    const archive = await this.projectArchive();
    const settings = this.requireState().settings;
    return {
      conversations: async () => this.requireState().conversations,
      hub: this.engineHub,
      archive,
      managedRoot: path.join(await this.getBrainPath(), settings.brainManagedFolder),
      workRoot: path.join(this.userDataPath, "night"),
      scratch: path.join(this.userDataPath, "content", "automemory")
    };
  }

  /** Remembers finished days not yet done (the night runner does the same; markers keep it once). */
  async runAutoMemory(): Promise<void> {
    if (!this.requireState().settings.autoMemory || this.autoMemoryRunning) return;
    this.autoMemoryRunning = true;
    try {
      const reports = await catchUpAutoMemory(await this.autoMemoryDeps());
      const saved = reports.reduce((sum, report) => sum + report.saved.length, 0);
      if (reports.length) {
        await this.log("memory", "memory.auto", "completed", `${reports.map((report) => report.day).join(", ")}: ${saved} saved`);
        if (saved) await this.reindexQuietly();
      }
    } catch (error) {
      await this.log("memory", "memory.auto", "failed", errorMessage(error));
    } finally {
      this.autoMemoryRunning = false;
    }
  }

  // ---- Vault backup: local history + daily zip in iCloud Drive ---------------------------

  private async backupDeps(): Promise<BackupDeps> {
    return {
      vault: await this.getBrainPath(),
      gitDir: path.join(this.userDataPath, "backups", "vault.git"),
      cloudDir: defaultCloudDir(),
      tmpDir: path.join(this.userDataPath, "backups", "tmp")
    };
  }

  async vaultBackupInfo(): Promise<VaultBackupInfo> {
    const state = await backupState(await this.backupDeps());
    return {
      ...state,
      enabled: this.requireState().settings.vaultBackup,
      ...(this.backupError ? { lastError: this.backupError } : {})
    };
  }

  /**
   * Scheduled (setting on): a snapshot when the last one is 6 h old, a cloud zip once a day.
   * Manual: both now. Returns the reply for the user.
   */
  async runVaultBackup(options: { manual?: boolean } = {}): Promise<string> {
    if (!options.manual && !this.requireState().settings.vaultBackup) return "";
    if (this.backupRunning) return "Бэкап уже идёт.";
    this.backupRunning = true;
    const deps = await this.backupDeps();
    const parts: string[] = [];
    try {
      if (options.manual || (await snapshotDue(deps, 6))) {
        const snap = await snapshot(deps);
        parts.push(snap.changed ? `снимок: ${snap.changed} изменённых файлов` : "снимок: изменений нет");
      }
      if (options.manual || cloudDue(await backupState(deps))) {
        const cloud = await cloudCopy(deps);
        if (cloud.file) parts.push(`копия в iCloud: ${path.basename(cloud.file)}`);
        if (cloud.removed.length) parts.push(`старых копий убрано: ${cloud.removed.length}`);
      }
      this.backupError = undefined;
      if (parts.length) await this.log("memory", "vault.backup", "completed", parts.join("; "));
      return parts.length ? `Бэкап готов — ${parts.join("; ")}.` : "";
    } catch (error) {
      this.backupError = errorMessage(error);
      await this.log("memory", "vault.backup", "failed", this.backupError);
      if (!options.manual) this.notifier?.(`⚠️ Бэкап хранилища не получился: ${this.backupError}`);
      return `Бэкап не получился: ${this.backupError}`;
    } finally {
      this.backupRunning = false;
    }
  }

  /** «сделай бэкап», «верни заметку X из бэкапа», «версии заметки X». */
  private async tryBackupCommand(text: string): Promise<string | undefined> {
    const trimmed = text.trim();
    if (/^(?:сделай|сохрани|запусти)\s+(?:бэкап|бекап|резервную\s+копию|копию\s+хранилища)/iu.test(trimmed)) {
      return this.runVaultBackup({ manual: true });
    }
    const restore = /^(?:верни|восстанови)\s+(?:заметку|файл)?\s*[«"]?(.+?)[»"]?(?:\s+из\s+(?:бэкапа|бекапа|истории|копии))\s*(?:от\s+(\S+))?$/iu.exec(trimmed);
    const versions = /^(?:версии|история)\s+(?:заметки|файла)\s+[«"]?(.+?)[»"]?$/iu.exec(trimmed);
    if (!restore && !versions) return undefined;
    const deps = await this.backupDeps();
    const query = (restore ?? versions)![1]!.trim();
    const found = await findInHistory(deps, query);
    if (!found.length) return `В истории хранилища нет файла, похожего на «${query}».`;
    const exact = found.find((rel) => path.basename(rel, ".md").toLowerCase() === query.toLowerCase());
    if (!exact && found.length > 1) {
      return `Нашёл несколько файлов, уточни:\n${found.map((rel) => `• ${rel}`).join("\n")}`;
    }
    const rel = exact ?? found[0]!;
    if (versions) {
      const list = await fileVersions(deps, rel);
      return `Версии «${rel}»:\n${list.map((v) => `• ${v.commit} — ${new Date(v.date).toLocaleString("ru-RU")}`).join("\n")}\nЧтобы вернуть: «верни заметку ${path.basename(rel, ".md")} из бэкапа от <код>».`;
    }
    const result = await restoreFile(deps, rel, restore![2]);
    await this.log("memory", "vault.restore", "completed", `${rel} @ ${result.commit}`);
    await this.reindexQuietly();
    return `Вернул «${rel}» из снимка ${result.commit}. Текущая версия перед этим сохранена в истории, так что можно откатить обратно.`;
  }

  // ---- ChatGPT: export import, saved texts, its memories ---------------------------------

  /** A screenshot taken with the hotkey: text read on this Mac, then filed like «сохрани». */
  async saveScreenshot(image: string): Promise<string> {
    const text = await new Promise<string>((resolve) =>
      execFile(this.ocrBinary, [image], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve(error ? "" : String(stdout).trim()))
    );
    const deps = await this.importDeps();
    this.emit({ type: "companionState", state: "working", label: "сохраняю скриншот" });
    try {
      const body = text.length >= 12 ? text : "(На снимке почти нет текста — сохранил картинку.)";
      const saved = await saveText({ text: body, image }, deps);
      await this.log("memory", "screenshot.save", "completed", saved.rel);
      await this.reindexQuietly();
      return `«${saved.title}»${saved.project ? ` → проект «${saved.project}»` : ""}`;
    } finally {
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  private async importDeps() {
    const settings = this.requireState().settings;
    return {
      hub: this.engineHub,
      archive: await this.projectArchive(),
      managedRoot: path.join(await this.getBrainPath(), settings.brainManagedFolder),
      stateRoot: path.join(this.userDataPath, "imports"),
      scratch: path.join(this.userDataPath, "content", "imports")
    };
  }

  /** Imports a ChatGPT data export zip; returns the reply for the user. */
  async importChatgptZip(zip: string): Promise<string> {
    if (this.chatgptImporting) return "Импорт ChatGPT уже идёт.";
    this.chatgptImporting = true;
    this.emit({ type: "companionState", state: "working", label: "импортирую ChatGPT" });
    try {
      if (this.requireState().settings.vaultBackup) await snapshot(await this.backupDeps()).catch(() => undefined);
      const result = await importChatgptExport(zip, await this.importDeps());
      const reply = importSummary(result);
      await this.log("memory", "chatgpt.import", "completed", reply);
      await this.reindexQuietly();
      return reply;
    } catch (error) {
      await this.log("memory", "chatgpt.import", "failed", errorMessage(error));
      return `Не получилось импортировать: ${errorMessage(error)}`;
    } finally {
      this.chatgptImporting = false;
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  /**
   * Claude Code sessions, Codex threads and both assistants' memories into the Vault.
   * The first run reads every session with the model; later ones only what changed recently.
   */
  async importAiSessionsNow(): Promise<string> {
    if (this.sessionsImporting) return "Перенос сессий Claude и Codex уже идёт.";
    this.sessionsImporting = true;
    this.emit({ type: "companionState", state: "working", label: "переношу Claude и Codex" });
    try {
      const deps = await this.importDeps();
      const first = !(await fs.stat(path.join(deps.stateRoot, "codex-index.json")).catch(() => undefined));
      if (this.requireState().settings.vaultBackup) await snapshot(await this.backupDeps()).catch(() => undefined);
      const reply = sessionsSummary(await importAiSessions(deps, { first }));
      await this.log("memory", "sessions.import", "completed", reply);
      await this.reindexQuietly();
      return reply;
    } catch (error) {
      await this.log("memory", "sessions.import", "failed", errorMessage(error));
      return `Не получилось перенести сессии: ${errorMessage(error)}`;
    } finally {
      this.sessionsImporting = false;
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  /** With the setting on: a fresh export in Downloads is imported once, and the user is told. */
  async watchChatgptExport(): Promise<void> {
    if (!this.requireState().settings.chatgptWatchDownloads || this.chatgptImporting) return;
    const zip = await findExport(path.join(os.homedir(), "Downloads")).catch(() => undefined);
    if (!zip || (await alreadyImported(zip, path.join(this.userDataPath, "imports")))) return;
    const reply = await this.importChatgptZip(zip);
    this.notifier?.(`📥 ${reply}`);
  }

  private async trySaveCommand(text: string): Promise<string | undefined> {
    if (/^(?:перенеси|импортируй|подтяни|загрузи)\s+(?:мои\s+|все\s+)?(?:чаты|сессии|историю|треды|память)?\s*(?:из\s+)?(?:claude|клод|codex|кодекс)/iu.test(text.trim())) {
      return this.importAiSessionsNow();
    }
    if (/^(?:импортируй|импорт|загрузи|подтяни)\s+(?:мою\s+)?(?:выгрузк\S*|экспорт\S*|архив\S*|чаты|историю)?\s*(?:из\s+)?(?:chatgpt|чатгпт|чат\s*gpt)/iu.test(text.trim())) {
      const zip = await findExport(path.join(os.homedir(), "Downloads"), 30);
      if (!zip) {
        return "Не нашёл выгрузку ChatGPT в «Загрузках». В ChatGPT: Настройки → Data controls → Export data, потом скачай архив из письма, и скажи ещё раз.";
      }
      return this.importChatgptZip(zip);
    }
    const command = parseSaveCommand(text);
    if (!command) return undefined;
    const deps = await this.importDeps();
    this.emit({ type: "companionState", state: "working", label: "сохраняю" });
    try {
      if (command.kind === "chatgptMemory") {
        const result = await importChatgptMemory(command.text, deps);
        await this.log("memory", "chatgpt.memory", "completed", `${result.facts} facts`);
        await this.reindexQuietly();
        return `Перенёс память ChatGPT: ${result.facts} фактов в [[${result.rel.replace(/\.md$/, "")}]]${result.projectLines ? `, ${result.projectLines} — в карточки проектов` : ""}.`;
      }
      const saved = await saveText(
        { text: command.text, ...(command.project ? { project: command.project } : {}), ...(command.forwarded ? { forwarded: true } : {}) },
        deps
      );
      await this.log("memory", "memory.save", "completed", saved.rel);
      await this.reindexQuietly();
      return `Сохранил «${saved.title}» → ${saved.project ? `проект «${saved.project}» и ` : ""}[[${saved.rel.replace(/\.md$/, "")}]] (${AREAS[saved.area]}).`;
    } finally {
      this.emit({ type: "companionState", state: "idle" });
    }
  }

  /** «что ты запомнил», «забудь из автопамяти 2», «сохрани из автопамяти 5». */
  private async tryAutoMemoryCommand(text: string): Promise<string | undefined> {
    const trimmed = text.trim();
    const deps = await this.autoMemoryDeps();
    if (AUTO_LIST_RE.test(trimmed)) {
      const report = await readReport(deps.workRoot);
      if (report) return reportText(report) || `За ${report.day} ничего стоящего не нашёл.`;
      return this.requireState().settings.autoMemory
        ? "Автопамять ещё не запускалась: она разбирает законченные дни."
        : "Автопамять выключена: включи её в настройках, раздел Brain.";
    }
    const action = AUTO_ACTION_RE.exec(trimmed);
    if (!action) return undefined;
    const numbers = [...action[2]!.matchAll(/\d+/g)].map((match) => Number(match[0]));
    const verb = /^(забудь|удали)/iu.test(action[1]!) ? "forget" : "save";
    const reply = await applyAutoAction(verb, numbers, deps);
    await this.log("memory", `memory.auto.${verb}`, "completed", reply);
    await this.reindexQuietly();
    return reply;
  }

  private async ringDueReminders(now = new Date()): Promise<void> {
    if (this.reminderTicking) return;
    this.reminderTicking = true;
    try {
      const beat = heartbeatFile(this.nightWorkRoot());
      await fs.mkdir(path.dirname(beat), { recursive: true });
      await fs.writeFile(beat, now.toISOString(), "utf8");
      const book = this.reminderBook();
      const settings = this.requireState().settings;
      const added = await syncCalendarReminders({
        book,
        workRoot: this.nightWorkRoot(),
        enabled: settings.calendarReminders,
        minutes: settings.calendarReminderMinutes,
        now,
        read: async () => {
          const events = await listTodayCalendarEvents();
          this.calendarCache = { at: Date.now(), events };
          return events;
        }
      });
      if (added) await this.log("tool", "reminder.calendar", "completed", `${added} calendar reminder(s) added.`);
      await this.checkWeeklyCleanup(now).catch((error: unknown) => void this.log("system", "cleanup.scan", "failed", errorMessage(error)));
      await this.checkDeadlineRadar(now).catch((error: unknown) => void this.log("system", "deadline.radar", "failed", errorMessage(error)));
      await this.checkOpportunityScan(now).catch((error: unknown) => void this.log("system", "opportunity.scan", "failed", errorMessage(error)));
      for (const reminder of await book.due(now)) {
        const text = ringText(reminder, now);
        const spoken = text.replace(/^⏰\s*/, "");
        // Out loud on the Mac the first time; Telegram rings until «Принял».
        if (reminder.rings === 0 && !this.spokenReminders.has(`${reminder.id}@${reminder.at}`)) {
          this.spokenReminders.add(`${reminder.id}@${reminder.at}`);
          void this.speak(spoken);
        }
        if (this.reminderSender && settings.telegramChatId) {
          const voice = await this.renderVoiceNote(spoken).catch(() => undefined);
          const sent = await this.reminderSender(reminder.id, text, voice);
          if (voice) await fs.rm(voice, { force: true });
          if (!sent) continue; // try again on the next tick
          await book.rang(reminder.id, now);
        } else {
          // Nobody can press «Принял»: saying it once is all there is.
          await book.done(reminder.id);
        }
        if (reminder.rings === 0) await this.log("tool", "reminder.ring", "completed", reminder.text);
      }
    } finally {
      this.reminderTicking = false;
    }
  }

  /** Renders a reply as an OGG/Opus voice note with Zaru's voice; the caller deletes the file. */
  renderVoiceNote(text: string): Promise<string | undefined> {
    return renderVoiceNote(this.speechService, this.requireState().settings, text);
  }

  /** Short status for /status in Telegram. */
  async statusText(): Promise<string> {
    const snapshot = await this.getMissionControl();
    const pending = snapshot.night.queue.filter((item) => item.status === "pending").length;
    const lines = [
      `Ждут решения: ${snapshot.approvals.length}`,
      `Агенты: ${snapshot.agents.running.length} работают из ${snapshot.agents.total}`,
      `Ночная смена: ${pending} в очереди${snapshot.night.running ? ", идёт сейчас" : ""}`,
      snapshot.content.busy ? `Контент: ${snapshot.content.busy}` : `Контент: ${snapshot.content.drafts.filter((d) => d.status === "review").length} черновиков на проверке`
    ];
    const latest = snapshot.activity[0];
    if (latest) lines.push(`Последнее: ${latest.summary}`);
    return lines.join("\n");
  }

  async setTelegramPairing(chat: { id: number; name: string } | undefined): Promise<void> {
    const state = this.requireState();
    const { telegramChatId: _id, telegramChatName: _name, ...rest } = state.settings;
    state.settings = chat ? { ...rest, telegramChatId: chat.id, telegramChatName: chat.name } : rest;
    await this.persist();
  }

  async logChannel(summary: string, failed = false): Promise<void> {
    await this.log("system", "telegram", failed ? "failed" : "completed", summary);
    await this.persist();
  }

  /** Adds a follow-up assistant message (e.g. a finished background job) to a conversation. */
  private async postAssistantMessage(conversationId: string, text: string): Promise<void> {
    const conversation = this.requireState().conversations.find((item) => item.id === conversationId);
    if (!conversation) return;
    const message: Message = {
      id: createId("message"),
      conversationId,
      role: "assistant",
      content: [{ type: "text", text }],
      createdAt: nowIso(),
      status: "completed"
    };
    conversation.messages.push(message);
    conversation.updatedAt = nowIso();
    await this.persist();
    this.emit({ type: "message", conversationId, message });    if (conversationId === this.requireState().settings.telegramConversationId) this.notify(text);
  }

  // ---- Agents: registry, factory, runs ---------------------------------------

  private async agents(): Promise<AgentRegistry> {
    const settings = this.requireState().settings;
    const registry = new AgentRegistry(
      path.join(await this.getBrainPath(), settings.brainManagedFolder)
    );
    await registry.ensureStarters(settings.codexRoots[0]);
    return registry;
  }

  private agentsWorkRoot(): string {
    return path.join(this.userDataPath, "agents");
  }

  async listAgents(): Promise<AgentSummary[]> {
    const managed = this.requireState().settings.brainManagedFolder;
    return (await (await this.agents()).list()).map((agent) => ({
      slug: agent.slug,
      name: agent.name,
      description: agent.description,
      kind: agent.kind,
      model: agent.model,
      tools: agent.tools,
      ...(agent.workspace ? { workspace: agent.workspace } : {}),
      enabled: agent.enabled,
      skills: agent.skills,
      path: path.posix.join(managed, "Agents", agent.slug, "AGENT.md")
    }));
  }

  listAgentRuns(): AgentRunRecord[] {
    return this.agentRuns.slice(0, 30);
  }

  /** Mission Control: approvals, agents, engines, night queue and content in one snapshot. */
  async getMissionControl(): Promise<MissionSnapshot> {
    const quiet = <T,>(promise: Promise<T>, fallback: T) => promise.catch(() => fallback);
    const vault = await quiet(this.contentVault(), undefined);
    const [drafts, inbox, channels, engines, night, agents] = await Promise.all([
      vault ? quiet(vault.reviewDrafts(12), []) : Promise.resolve([]),
      vault ? quiet(vault.inbox(), []) : Promise.resolve([]),
      vault ? quiet(vault.channels(), []) : Promise.resolve([]),
      quiet(this.getEngineStatuses(), []),
      quiet(this.getNightStatus(), undefined),
      quiet(this.listAgents(), [])
    ]);
    const runs = this.agentRuns;
    return {
      generatedAt: nowIso(),
      approvals: collectApprovals({
        drafts,
        runs,
        codexTasks: this.codexService.list(),
        computerPlans: this.computerService.listPlans()
      }),
      agents: {
        total: agents.length,
        running: runs.filter((run) => run.status === "running"),
        recent: runs.filter((run) => run.status !== "running").slice(0, 6)
      },
      engines: engines.map((engine) => ({
        id: engine.id,
        label: engine.label,
        installed: engine.installed,
        signedIn: engine.signedIn,
        detail: engine.detail
      })),
      night: night
        ? nightSummary(night)
        : { queue: [], running: false, scheduled: false, hour: this.requireState().settings.nightShiftHour },
      content: {
        ...(this.contentBusy ? { busy: this.contentBusy } : {}),
        inboxPending: inbox.filter((item) => item.status === "pending").length,
        channels: channels.length,
        drafts
      },
      activity: this.requireState().activities.slice(0, 8)
    };
  }

  /** Pictures to show with an approval in Telegram: a draft's slides or cover. */
  async approvalImages(item: ApprovalItem): Promise<string[]> {
    if (item.kind !== "draft") return [];
    return (await this.contentVault()).draftImages(item.id);
  }

  /**
   * «Поправить» on a draft: makes a new version with the user's notes (same idea, style and channel).
   * The old draft stays in review until the new one is ready, then it is marked "revised".
   */
  async reviseDraft(rel: string, notes: string, now = new Date()): Promise<string> {
    const clean = notes.trim();
    if (clean.length < 3) return "Напиши, что именно поправить.";
    const source = await (await this.contentVault()).draftSource(rel);
    const stamp = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    // The notes lead the idea: styled carousels cache their plan by the idea's first words.
    const idea = [
      `Правка ${stamp}: ${clean}`,
      `Это новая версия черновика «${source.title}». Исходная идея: ${source.idea}`,
      source.previous ? `Прошлая версия (сохрани то, что правки не трогают):\n${source.previous}` : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    if (this.contentBusy) return `Креатор сейчас занят: ${this.contentBusy}. Нажми «Поправить» ещё раз чуть позже.`;
    this.startContentJob("carousel", {
      idea,
      replaces: rel,
      ...(source.style ? { style: source.style } : {}),
      ...(source.channel ? { channel: source.channel } : {})
    });
    await this.log("tool", "mission.draft.revise", "completed", `${rel}: ${clean}`);
    return `✏️ Переделываю «${source.title}» с правками. Новая версия придёт сюда на согласование, обычно за несколько минут.`;
  }

  /** The user's yes/no from Mission Control, routed to the owner of each kind of item. */
  async decideApproval(kind: ApprovalKind, id: string, approve: boolean): Promise<string> {
    if (kind === "draft") {
      await (await this.contentVault()).setDraftStatus(id, approve ? "approved" : "rejected");
      const text = approve ? `Draft marked ready to post: ${id}. Publishing is yours.` : `Draft rejected: ${id}.`;
      await this.log("tool", "mission.draft", "completed", text);
      await this.persist();
      return text;
    }
    if (kind === "agentBranch") {
      const run = this.agentRuns.find((item) => item.id === id);
      if (!run) throw new ZaruError("TOOL_VALIDATION_FAILED", "That agent run is no longer in memory.");
      let text: string;
      if (approve) {
        const target = await mergeAgentBranch(run);
        text = `Merged ${run.branch} into ${target} in ${path.basename(run.repo ?? "")}.`;
      } else {
        await removeWorktree(run);
        text = `Discarded ${run.agentName}'s result; branch ${run.branch} is kept for reference.`;
      }
      run.decision = approve ? "approved" : "rejected";
      await this.log("tool", "mission.branch", "completed", text);
      await this.persist();
      return text;
    }
    if (kind === "codexTask") {
      if (!approve) {
        this.cancelCodexTask(id);
        return "Codex task cancelled.";
      }
      // Implementation can take minutes; its progress shows in Activity.
      void this.approveCodexTask(id, true).catch(() => undefined);
      return "Codex is implementing the approved plan.";
    }
    const plan = await this.executeComputerPlan(id, approve);
    return approve ? `Computer plan ${plan.status}: ${plan.goal}` : `Computer plan cancelled: ${plan.goal}`;
  }

  /** The factory: a one-call Claude design of a new agent from the user's description. */
  async createAgent(description: string): Promise<AgentSummary> {
    const settings = this.requireState().settings;
    const library = this.engineHub.skillLibrary;
    const catalog = library
      ? (await library.list()).map((skill) => `- ${skill.id}: ${skill.description.slice(0, 110)}`).join("\n")
      : "";
    const { text, costUsd } = await this.claudeCodeProvider.complete(
      description,
      `${AGENT_FACTORY_PROMPT}\n\nSkill catalog:\n${catalog || "— empty —"}`
    );
    const definition = parseFactoryReply(text, {
      model: settings.claudeCodeModel,
      ...(settings.codexRoots[0] ? { projectRoot: settings.codexRoots[0] } : {})
    });
    // Keep only skills that really exist in the library.
    if (library) definition.skills = (await library.resolve(definition.skills)).skills.map((skill) => skill.id);
    const agent = await (await this.agents()).create(definition);
    await this.log(
      "ai",
      "agent.create",
      "completed",
      `Created agent ${agent.name} (${agent.kind}; tools: ${agent.tools.join(", ")}; skills: ${agent.skills.join(", ") || "none"})${costUsd !== undefined ? `, ~$${costUsd.toFixed(4)} credit` : ""}.`
    );
    await this.persist();
    const summary = (await this.listAgents()).find((item) => item.slug === agent.slug);
    if (!summary) throw new Error("The new agent could not be read back.");
    return summary;
  }

  /** Starts an agent run in the background; the record updates when it finishes. */
  async startAgentRun(nameOrSlug: string, task: string): Promise<AgentRunRecord> {
    const registry = await this.agents();
    const agent = await registry.find(nameOrSlug);
    if (!agent) throw new ZaruError("TOOL_VALIDATION_FAILED", `No agent called “${nameOrSlug}”.`);
    const binary = this.claudeCodeProvider.resolveBinary();
    if (!binary) throw new ZaruError("PROVIDER_NOT_CONFIGURED", "Claude Code CLI is not installed.");
    const placeholder: AgentRunRecord = {
      id: createId("agentrun"),
      slug: agent.slug,
      agentName: agent.name,
      task,
      status: "running",
      summary: "Working…",
      startedAt: nowIso()
    };
    this.agentRuns.unshift(placeholder);
    this.emit({ type: "companionState", state: "working", label: agent.name });
    await this.log("ai", "agent.run", "running", `${agent.name}: ${task}`);
    void runAgent({
      agent,
      task,
      registry,
      workRoot: this.agentsWorkRoot(),
      claudeBinary: binary,
      approvedRoots: this.requireState().settings.codexRoots,
      hub: this.engineHub
    })
      .then(async (record) => {
        Object.assign(placeholder, record);
        await this.log(
          "ai",
          "agent.run",
          record.status === "done" ? "completed" : "failed",
          `${agent.name}: ${record.summary}${record.costUsd !== undefined ? ` (~$${record.costUsd.toFixed(3)} credit)` : ""}`
        );
        this.notify(
          `${record.status === "done" ? "✅" : "⚠️"} ${agent.name}: ${record.summary}${record.branch ? "\nВетка ждёт решения: /approvals" : ""}`
        );
        // Voice notification, like a teammate reporting back.
        void this.speak(
          record.status === "done"
            ? `${agent.name} закончил. ${record.summary}`
            : `${agent.name} не справился. ${record.summary}`
        );
      })
      .catch(async (error: unknown) => {
        Object.assign(placeholder, {
          status: "failed" as const,
          summary: `Failed: ${errorMessage(error)}`,
          finishedAt: nowIso()
        });
        await this.log("ai", "agent.run", "failed", `${agent.name}: ${errorMessage(error)}`);
        void this.speak(`${agent.name} не смог начать: ${errorMessage(error)}`);
      })
      .finally(() => {
        void this.persist();
        this.emit({ type: "companionState", state: "idle" });
      });
    return placeholder;
  }

  private async tryAgentCommand(text: string, conversationId: string): Promise<string | undefined> {
    const command = parseAgentCommand(text);
    if (!command) return undefined;
    if (command.kind === "list") {
      const agents = await this.listAgents();
      return agents.length
        ? `Агенты: ${agents.map((agent) => `${agent.name} — ${agent.description}`).join("; ")}. Поручить: «попроси ${agents[0]!.name} …» или «@${agents[0]!.slug}: …».`
        : "Агентов пока нет. Скажите «создай агента, который …».";
    }
    if (command.kind === "create") {
      const agent = await this.createAgent(command.description);
      await this.log("ai", "agent.create.chat", "completed", agent.name, conversationId);
      return `Создал агента «${agent.name}»: ${agent.description} Инструменты: ${agent.tools.join(", ")}. Настройки и инструкции — в ${agent.path}, их можно поправить в Obsidian. Поручить ему задачу: «@${agent.slug}: …».`;
    }
    const agent = await (await this.agents()).find(command.agent);
    if (!agent) return undefined; // "попроси маму…" is not an agent command
    const run = await this.startAgentRun(agent.slug, command.task);
    return `${run.agentName} взялся за задачу. Когда закончит, скажу голосом; отчёт будет в Agents/${agent.slug}/Runs.`;
  }

  async getProviderStatuses(force = false): Promise<ProviderStatus[]> {
    const cached = this.providerStatusCache;
    if (!force && cached && Date.now() - cached.at < PROVIDER_STATUS_TTL_MS) {
      return cached.statuses;
    }
    const [claudeCode, ollama] = await Promise.all([
      this.claudeCodeProvider.status(),
      this.ollamaProvider.status()
    ]);
    const openai: ProviderStatus = {
      id: "openai",
      label: "OpenAI API",
      available: this.openAIConfigured,
      model: this.openAIModel,
      detail: this.openAIConfigured
        ? "API key found. Optional, metered per request."
        : "Optional. No API key configured.",
      checkedAt: nowIso()
    };
    const statuses = [claudeCode, ollama, openai];
    this.providerStatusCache = { at: Date.now(), statuses };
    return statuses;
  }

  private async providerAvailability(): Promise<Partial<Record<TextProviderId, boolean>>> {
    const statuses = await this.getProviderStatuses();
    return Object.fromEntries(statuses.map((status) => [status.id, status.available]));
  }

  private providerFor(id: TextProviderId): AIProvider {
    switch (id) {
      case "claudeCode":
        return this.claudeCodeProvider;
      case "ollama":
        return this.ollamaProvider;
      case "openai":
        return this.openaiProvider;
      case "local":
        return localProvider;
      case "demo":
        return demoProvider;
    }
  }

  private providerLabel(id: TextProviderId): { provider: string; model: string } {
    switch (id) {
      case "claudeCode":
        return { provider: id, model: this.claudeCodeProvider.model };
      case "ollama":
        return { provider: id, model: this.ollamaProvider.model };
      case "openai":
        return { provider: id, model: this.openAIModel };
      case "local":
        return { provider: id, model: "local" };
      case "demo":
        return { provider: id, model: "demo-stream" };
    }
  }

  private async persist(): Promise<void> {
    await fs.writeFile(this.statePath, JSON.stringify(this.requireState(), null, 2), "utf8");
  }

  private recordCodexEvent(event: CodexRuntimeEvent): void {
    const timestamp = nowIso();
    const record: ActivityRecord = {
      id: createId("activity"),
      category: "tool",
      action: `codex.event.${event.eventType}`,
      status: "completed",
      summary: event.summary,
      startedAt: timestamp,
      completedAt: timestamp,
      toolExecutionId: event.taskId,
      metadata: { eventType: event.eventType }
    };
    this.requireState().activities.unshift(record);
    this.emit({ type: "activity", activityId: record.id });
  }

  private async log(
    category: ActivityRecord["category"],
    action: string,
    status: ActivityRecord["status"],
    summary: string,
    conversationId?: string
  ): Promise<void> {
    const timestamp = nowIso();
    const record: ActivityRecord = {
      id: createId("activity"),
      category,
      action,
      status,
      summary,
      startedAt: timestamp,
      ...(status === "running" || status === "pending" ? {} : { completedAt: timestamp }),
      ...(conversationId ? { conversationId } : {})
    };
    this.requireState().activities.unshift(record);
  }
}

export function mayShareSensitiveContext(
  sensitive: boolean,
  policy: AppSettings["sensitiveContextPolicy"],
  allowOnce: boolean
): boolean {
  if (!sensitive) return true;
  if (policy === "localOnly") return false;
  return policy === "always" || allowOnce;
}

function mergeDefinedSettings(settings: AppSettings, input: UpdateSettingsInput): AppSettings {
  const defined = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined)
  );
  return { ...settings, ...defined };
}

function autoTitle(text: string): string {
  return text.trim().slice(0, 64) || "New conversation";
}

function toProviderHistory(
  messages: Message[]
): Array<{ role: "user" | "assistant" | "system"; content: string }> {
  return messages
    .filter(
      (message) =>
        message.role === "user" || message.role === "assistant" || message.role === "system"
    )
    .map((message) => ({
      role: message.role as "user" | "assistant" | "system",
      content: message.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("\n")
        .trim()
    }))
    .filter((message) => message.content.length > 0);
}

function normaliseManagedFolder(folder?: string): string {
  const value = folder?.trim().replace(/\\/g, "/") ?? "Inbox";
  if (value === "00 Inbox" || value === "Zaru AI/Inbox") return "Inbox";
  const allowed = new Set([
    "Inbox",
    "Memories",
    "Daily",
    "Conversations",
    "Tasks",
    "Workflows",
    "Artifacts"
  ]);
  return allowed.has(value) ? value : "Inbox";
}

function replaceMarkdownBody(markdown: string, body: string): string {
  if (!markdown.startsWith("---\n")) return body;
  const end = markdown.indexOf("\n---", 4);
  return end === -1 ? body : `${markdown.slice(0, end + 4)}\n${body}`;
}

async function nextAvailableMemoryPath(vault: string, relativePath: string): Promise<string> {
  if (!(await fs.stat(assertInside(vault, relativePath)).catch(() => undefined)))
    return relativePath;
  const extension = path.extname(relativePath);
  const base = relativePath.slice(0, -extension.length);
  for (let index = 2; index <= 999; index += 1) {
    const candidate = `${base} ${index}${extension}`;
    if (!(await fs.stat(assertInside(vault, candidate)).catch(() => undefined))) return candidate;
  }
  throw new ZaruError("FILE_ACCESS_FAILED", "Could not allocate a unique memory filename.");
}

async function directoryExists(directory: string): Promise<boolean> {
  return (await fs.stat(directory).catch(() => undefined))?.isDirectory() ?? false;
}

function stringInput(input: Record<string, unknown>, key: string, fallback: string): string {
  const value = input[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function arrayInput(input: Record<string, unknown>, key: string): string[] {
  const value = input[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

function formatLocalTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
    new Date(iso)
  );
}

function normaliseAppName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/[.!?]+$/g, "");
  const allowed = new Map([
    ["safari", "Safari"],
    ["chrome", "Google Chrome"],
    ["google chrome", "Google Chrome"],
    ["terminal", "Terminal"],
    ["finder", "Finder"],
    ["notes", "Notes"],
    ["заметки", "Notes"],
    ["telegram", "Telegram"],
    ["calendar", "Calendar"],
    ["календарь", "Calendar"],
    ["mail", "Mail"],
    ["почта", "Mail"],
    ["calculator", "Calculator"],
    ["калькулятор", "Calculator"]
  ]);
  return allowed.get(cleaned.toLowerCase());
}

function openMacApp(appName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("open", ["-a", appName], { stdio: "ignore" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`macOS open exited with code ${code ?? "unknown"}.`));
      }
    });
  });
}

function formatUsage(event: {
  provider: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  durationMs?: number;
}): string {
  const parts = [`${event.provider}${event.model ? ` (${event.model})` : ""}`];
  if (event.inputTokens !== undefined || event.outputTokens !== undefined) {
    parts.push(`${event.inputTokens ?? 0} in / ${event.outputTokens ?? 0} out tokens`);
  }
  if (event.costUsd !== undefined) parts.push(`~$${event.costUsd.toFixed(4)} credit`);
  if (event.durationMs !== undefined) parts.push(`${(event.durationMs / 1000).toFixed(1)} s`);
  return parts.join(" · ");
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300);
}
