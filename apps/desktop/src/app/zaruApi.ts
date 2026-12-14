import type {
  ApprovalKind,
  MissionSnapshot,
  TodaySnapshot,
  CleanupReportView,
  CleanupAction,
  CleanupResultView,
  CleanupPreviewView,
  StudyOverviewView,
  ApplicationDetail,
  ApplicationStatus,
  ApplicationView,
  CareerOverview,
  NewApplicationInput,
  StudySubjectDetail,
  StudyTopicDetail,
  StudyCardView,
  StudyQuizQuestion,
  TelegramStatus,
  ActivityRecord,
  AppSettings,
  ProviderStatus,
  CompanionState,
  NightStatus,
  AgentRunRecord,
  AgentSummary,
  EngineStatusInfo,
  RoutingInfo,
  RoutePreview,
  ContentStatus,
  ArtifactRecord,
  Conversation,
  ConversationEvent,
  ConversationSummary,
  CreateMemoryInput,
  ExportArtifactInput,
  ListArtifactsInput,
  ListConversationsInput,
  MemoryDocument,
  MemorySearchInput,
  MemorySearchResult,
  PermissionRecord,
  PermissionResponseInput,
  PlatformCapabilities,
  SendMessageInput,
  ToolDefinition,
  UpdateMemoryInput,
  UpdateSettingsInput,
  VoiceTranscribeInput,
  VoiceTranscription,
  VaultConnection,
  ProjectInfo,
  VaultBackupInfo,
  CalendarEvent,
  RunSkillInput,
  SkillDefinition,
  SkillExecutionResult,
  SkillRun,
  ComputerActionPlan,
  ComputerCloudAnalysis,
  ComputerInspection,
  MacPermissionStatus,
  MacPermissionKind,
  CodexTask,
  LocalVoiceStatus
} from "@zaru/shared";
import { createDemoArtifacts } from "@zaru/artifact-sdk";
import { buildMemoryMarkdown, excerptFor, keywordScore } from "@zaru/memory";
import { createId, defaultSettings, nowIso } from "@zaru/shared";

declare global {
  interface Window {
    zaru?: ZaruRendererApi;
  }
}

const browserState = createBrowserState();

export const zaruApi = window.zaru ?? browserState.api;

export interface PhoneInfoView {
  enabled: boolean;
  running: boolean;
  error?: string;
  endpoints: { port: number; local?: string; lan: string[]; tailscale: string[] };
  token: string;
  keepAwake: boolean;
  awakeNow: boolean;
  onBattery: boolean;
}

const demoPhone: PhoneInfoView = {
  enabled: false,
  running: false,
  endpoints: { port: 47821, local: "http://MacBook.local:47821", lan: ["http://192.168.0.41:47821"], tailscale: [] },
  token: "demo-token-shown-only-in-preview",
  keepAwake: false,
  awakeNow: false,
  onBattery: false
};

function demoToday(): TodaySnapshot {
  const at = (hours: number) => {
    const date = new Date();
    date.setHours(hours, 0, 0, 0);
    return date.toISOString();
  };
  return {
    generatedAt: new Date().toISOString(),
    dateLabel: new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" }),
    events: [
      { id: "e1", title: "Созвон с клиентом", startAt: at(11), endAt: at(12), calendar: "Работа", allDay: false },
      { id: "e2", title: "Пара по биоинформатике", startAt: at(15), endAt: at(16), calendar: "Учёба", allDay: false }
    ],
    reminders: [{ id: "r1", text: "позвонить в банк", at: at(18), when: "сегодня в 18:00", ringing: false }],
    deadlines: [
      { id: "d1", due: "2026-12-14", days: 2, label: "послезавтра", text: "Показать дизайн клиенту до 14 декабря", from: "Nova Studio", quietDays: 11 },
      { id: "d2", due: "2026-12-13", days: 1, label: "завтра", text: "Курсовая", from: "вручную", manual: true },
      { id: "d3", due: "2027-01-10", days: 29, label: "10 января", text: "Срок подачи гранта до 10 января", from: "grant" }
    ].sort((a, b) => a.days - b.days),
    night: { queued: 2, items: ["разобрать Inbox", "черновик поста про Zaru"], lastRun: { day: "2026-12-11", done: 3, failed: 0 } },
    approvals: 1,
    projects: [
      { slug: "zaru", name: "Zaru AI", statusLabel: "в работе", summary: "Личный Jarvis на Mac", updated: "2026-12-11", path: "Zaru AI/Projects/Zaru AI.md" },
      { slug: "kai", name: "Nova Studio", statusLabel: "в работе", summary: "Сайт и бренд для Nova Studio", updated: "2026-12-01", path: "Zaru AI/Projects/Nova Studio.md" }
    ],
    radarEnabled: false,
    career: {
      ready: [{ id: "t", title: "Student Software Engineer", org: "Orbitask" }],
      due: [{ id: "w", title: "Summer Research Program", org: "Northlake Institute", deadline: "2027-01-20", days: 38 }],
      followUps: [{ id: "a", title: "AI & Automation Intern", org: "Helix Labs", days: 0 }],
      preparing: 1,
      interviews: 0,
      newFinds: 2
    }
  };
}

const demoCleanup: CleanupReportView = {
  generatedAt: new Date().toISOString(),
  scanned: 518,
  items: [
    { id: "c1", kind: "duplicate", path: "Zaru AI/Daily/2026-08-14 Close 2.md", title: "2026-08-14 Close 2", detail: "Тот же текст, что в «2026-08-14 Close»", keep: "Zaru AI/Daily/2026-08-14 Close.md" },
    { id: "c2", kind: "empty", path: "Untitled.md", title: "Untitled", detail: "Пустая заметка" },
    { id: "c3", kind: "task", path: "Handoff Dashboard.md", title: "Проверить деплой лендинга", detail: "«Handoff Dashboard» · не трогали 121 дн.", line: "- [ ] Проверить деплой лендинга" },
    { id: "c4", kind: "stale", path: "Zaru AI/Projects/Emberwatch.md", title: "Emberwatch", detail: "«В работе», но без изменений 64 дн.", slug: "emberwatch" }
  ]
};

function demoCareer(): ZaruRendererApi["career"] {
  const today = new Date().toISOString().slice(0, 10);
  const make = (id: string, title: string, org: string, status: ApplicationStatus, extra: Partial<ApplicationDetail> = {}): ApplicationDetail => ({
    id, title, org, track: "work", status, updated: today, preparing: status === "preparing", tasks: [], files: [],
    folderRel: `Карьера/Отклики/${id}`, research: "", notes: "", cv: "", letter: "", message: "", answers: "", attach: "", ...extra
  });
  const apps: ApplicationDetail[] = [
    make("Student Software Engineer — Orbitask", "Student Software Engineer", "Orbitask", "ready", {
      url: "https://taskdesk.dev/careers", deadline: "2027-01-20", baseCv: "Ali_Zaruov_AI_Software_Product_CV.pdf",
      summary: "Open-source приложение для агентов; part-time 15–20 ч, $22–27/ч. Стек почти совпадает с Zaru AI — подаваться.",
      tasks: [
        { text: "Проверить CV и письмо", done: true },
        { text: "Добавить ссылку на GitHub Zaru AI", done: false },
        { text: "Подать до 20 января 2027", done: false },
        { text: "Отправить (сам) и отметить «Отправлено» в Zaru", done: false }
      ],
      files: ["CV.md", "CV.pdf", "Отклик.md", "Письмо.md"].map((name) => ({ name, rel: `Карьера/Отклики/x/${name}` })),
      research: "### Кратко\nOpen-source приложение для агентов на своём сервере. Part-time для студентов любой страны.\n\n### Что ищут\n- TypeScript, React, Electron\n- Swift — плюс",
      cv: "# Alex Demo\nBudapest, Hungary · alex@example.com\n\n## Projects\n- **Zaru AI** — local AI companion (Electron, Swift, TypeScript)",
      letter: "Dear Orbitask team,\n\nI build agent tooling every day…",
      message: "Subject: Student Software Engineer — Alex Demo\n\nHi! …",
      attach: "- CV.pdf\n- GitHub: Zaru AI"
    }),
    make("Summer Research Program — Northlake Institute", "Summer Research Program", "Northlake Institute of Science", "preparing", { track: "research", deadline: "2027-01-20" }),
    make("AI & Automation Intern — Helix Labs", "AI & Automation Intern", "Helix Labs", "sent", { tasks: [{ text: "Follow-up, если нет ответа: написать до 22 декабря 2026", done: false }] })
  ];
  const candidates = [
    { key: "s#0", title: "Full-Stack Engineer (TypeScript, React, Cloudflare Workers)", org: "Brightwave", track: "work" as const, url: "https://news.ycombinator.com/", deadline: "не указан", why: "Стек совпадает напрямую: TypeScript, React, Cloudflare, Vitest, Playwright.", from: "Карьера/Сканы/2026-12-13.md" },
    { key: "s#1", title: "International Summer Research Internship in Computational Biology 2027", org: "Riverside Bio Institute, Riverside University", track: "research" as const, deadline: "20 января 2027 (приём откроется 20 декабря 2026)", why: "Онлайн, продолжение OncoTranscript: биоинформатика РНК, наставник из лаборатории, сертификат по итогам.", from: "Карьера/Сканы/2026-12-13.md" }
  ];
  const view = (detail: ApplicationDetail): ApplicationView => detail;
  const find = (id: string) => {
    const found = apps.find((item) => item.id === id);
    if (!found) throw new Error("Такого отклика нет.");
    return found;
  };
  return {
    overview: async () => ({ applications: apps.map(view), candidates: [...candidates], scanning: false, lastScan: "2026-12-13", scanEnabled: false }),
    detail: async (id) => find(id),
    create: async (input) => {
      const created = make(`${input.title} — ${input.org}`, input.title, input.org, "found", { track: input.track, ...(input.url ? { url: input.url } : {}) });
      apps.push(created);
      return created;
    },
    fromCandidate: async (key) => {
      const index = candidates.findIndex((item) => item.key === key);
      const [candidate] = candidates.splice(index, 1);
      const created = make(`${candidate!.title} — ${candidate!.org}`, candidate!.title, candidate!.org, "preparing", { track: candidate!.track });
      apps.push(created);
      return created;
    },
    prepare: async (id) => {
      const found = find(id);
      found.status = "preparing";
      found.preparing = true;
      return found;
    },
    setStatus: async (id, status) => {
      const found = find(id);
      found.status = status;
      return found;
    },
    toggleTask: async (id, index) => {
      const found = find(id);
      found.tasks = found.tasks.map((task, at) => (at === index ? { ...task, done: !task.done } : task));
      return found;
    },
    addTask: async (id, text) => {
      const found = find(id);
      found.tasks = [...found.tasks, { text, done: false }];
      return found;
    },
    scan: async () => "Поиск работает только в приложении Zaru.",
    open: async () => undefined
  };
}

function demoStudy(): ZaruRendererApi["study"] {
  const preview: [string, string, string, string] = ["10 мин", "1 дн.", "1 дн.", "4 дн."];
  const card = (id: string, question: string, answer: string, topic: string, subject: string): StudyCardView => ({
    id, question, answer, source: "card", topic, path: `University/${subject}/Notes/${topic}.md`, subject, status: "новая", preview
  });
  const cards = [
    card("k1", "What does Mendel's first law state?", "Uniformity of the F1 generation: all hybrids look alike", "Laws of heredity", "Basics of Biology"),
    card("k2", "What is an allele?", "One of the versions of a gene at a given locus", "Laws of heredity", "Basics of Biology"),
    card("k3", "What is a genotype?", "The set of alleles an organism carries", "Laws of heredity", "Basics of Biology"),
    card("k4", "What is a phenotype?", "The observable traits produced by genotype and environment", "Laws of heredity", "Basics of Biology"),
    card("k5", "Dominant allele?", "An allele expressed in the heterozygote", "Laws of heredity", "Basics of Biology")
  ];
  const topics = [
    { path: "University/Basics of Biology/Notes/18 - Cell division.md", subject: "Basics of Biology", number: 18, title: "Cell division", date: "2026-10-30", kind: "Theory", filled: true, words: 420, cards: 0, due: 0, fresh: 0 },
    { path: "University/Basics of Biology/Notes/19 - Laws of heredity.md", subject: "Basics of Biology", number: 19, title: "Laws of heredity", date: "2026-11-03", kind: "Theory", filled: true, words: 610, cards: 5, due: 0, fresh: 5 },
    { path: "University/Basics of Biology/Notes/20 - Test 7.md", subject: "Basics of Biology", number: 20, title: "Test 7 — heredity", date: "2026-12-15", kind: "Test", filled: false, words: 4, cards: 0, due: 0, fresh: 0 }
  ];
  const subjects = [
    { name: "Basics of Biology", path: "University/Basics of Biology", topics: 40, filled: 12, cards: 5, due: 0, fresh: 5, next: { title: "Test 7 — heredity", date: "2026-12-15", path: topics[2]!.path }, schedule: "Tuesday 14:00–17:00 and Thursday 14:00–16:00, BI-182" },
    { name: "Physics for Engineers I", path: "University/Physics for Engineers I", topics: 35, filled: 6, cards: 0, due: 0, fresh: 0, schedule: "Monday 10:00–12:00" },
    { name: "General Chemistry", path: "University/General Chemistry", topics: 16, filled: 3, cards: 0, due: 0, fresh: 0 },
    { name: "Mathematics I", path: "University/Mathematics I", topics: 1, filled: 0, cards: 0, due: 0, fresh: 0 }
  ];
  const markdown = "# Laws of heredity\n\n**Official date:** 3 November 2026  \n**Session type:** Theory.\n\n## Class notes\n\n### Mendel's experiments\n- Pea plants, 7 traits\n- **P → F1 → F2**, ratio 3:1\n\n## Key terms\n\n- Allele — one version of a gene\n\n## Карточки\n\n- What does Mendel's first law state? :: Uniformity of the F1 generation\n";
  return {
    overview: async () => ({ folder: "University", exists: true, subjects, due: 0, fresh: 5 }),
    subject: async (name) => ({ name, overview: "# " + name + "\n\n**Schedule:** Tuesday 14:00\n\n## What matters this semester\n\n- Weekly tests on Tuesday", requirements: "# Requirements\n\n- Average test score ≥ 50%", topics: name === "Basics of Biology" ? topics : [], cards: name === "Basics of Biology" ? cards : [] }),
    topic: async (path) => ({ topic: topics.find((item) => item.path === path) ?? topics[1]!, markdown, cards: path.includes("heredity") ? cards : [] }),
    review: async () => cards,
    grade: async () => undefined,
    quiz: async () =>
      cards.slice(0, 4).map((item, index) => {
        const options = cards.filter((other) => other.id !== item.id).slice(0, 3).map((other) => other.answer);
        options.splice(index % 4, 0, item.answer);
        return { cardId: item.id, question: item.question, options, correct: index % 4, topic: item.topic };
      }),
    generateCards: async () => ({ added: 0, detail: { topic: topics[1]!, markdown, cards } }),
    addNotes: async () => ({ topic: topics[1]!, markdown, cards }),
    createSubject: async () => ({ folder: "University", exists: true, subjects, due: 0, fresh: 5 }),
    createTopic: async (subject, title) => `University/${subject}/Notes/21 - ${title}.md`,
    open: async () => undefined
  };
}

export interface ZaruRendererApi {
  runtime?: {
    mode: "electron";
  };
  app: {
    getVersion(): Promise<string>;
    getCapabilities(): Promise<PlatformCapabilities>;
    toggleVisibility(): Promise<boolean>;
    show(): Promise<void>;
  };
  settings: {
    get(): Promise<AppSettings>;
    update(input: UpdateSettingsInput): Promise<AppSettings>;
  };
  providers: {
    status(force?: boolean): Promise<ProviderStatus[]>;
  };
  content: {
    status(): Promise<ContentStatus>;
    addLink(source: string, note?: string): Promise<boolean>;
    run(
      kind: "analyze" | "plan" | "carousel" | "study",
      input?: { idea?: string; channel?: string; url?: string; style?: string }
    ): Promise<string>;
  };
  engines: {
    status(force?: boolean): Promise<EngineStatusInfo[]>;
    routing(): Promise<RoutingInfo>;
    preview(text: string): Promise<RoutePreview | undefined>;
  };
  agents: {
    list(): Promise<AgentSummary[]>;
    runs(): Promise<AgentRunRecord[]>;
    create(description: string): Promise<AgentSummary>;
    run(agent: string, task: string): Promise<AgentRunRecord>;
  };
  today: {
    snapshot(): Promise<TodaySnapshot>;
  };
  cleanup: {
    get(): Promise<CleanupReportView | undefined>;
    scan(): Promise<CleanupReportView>;
    act(id: string, action: CleanupAction): Promise<CleanupResultView>;
    preview(id: string): Promise<CleanupPreviewView>;
    undo(): Promise<CleanupResultView>;
  };
  study: {
    overview(): Promise<StudyOverviewView>;
    subject(name: string): Promise<StudySubjectDetail>;
    topic(path: string): Promise<StudyTopicDetail>;
    review(subject?: string): Promise<StudyCardView[]>;
    grade(id: string, grade: number): Promise<void>;
    quiz(subject: string, count?: number): Promise<StudyQuizQuestion[]>;
    generateCards(path: string): Promise<{ added: number; detail: StudyTopicDetail }>;
    addNotes(path: string, raw: string): Promise<StudyTopicDetail>;
    createSubject(name: string): Promise<StudyOverviewView>;
    createTopic(subject: string, title: string): Promise<string>;
    open(path: string): Promise<void>;
  };
  career: {
    overview(): Promise<CareerOverview>;
    detail(id: string): Promise<ApplicationDetail>;
    create(input: NewApplicationInput): Promise<ApplicationDetail>;
    fromCandidate(key: string): Promise<ApplicationDetail>;
    prepare(id: string): Promise<ApplicationView>;
    setStatus(id: string, status: ApplicationStatus): Promise<ApplicationDetail>;
    toggleTask(id: string, index: number): Promise<ApplicationDetail>;
    addTask(id: string, text: string): Promise<ApplicationDetail>;
    scan(): Promise<string>;
    open(id: string, how: "obsidian" | "system" | "folder", file?: string): Promise<void>;
  };
  mission: {
    snapshot(): Promise<MissionSnapshot>;
    decide(kind: ApprovalKind, id: string, approve: boolean): Promise<string>;
  };
  telegram: {
    status(): Promise<TelegramStatus>;
    setToken(token: string): Promise<TelegramStatus>;
    disconnect(): Promise<TelegramStatus>;
    pair(): Promise<TelegramStatus>;
    unpair(): Promise<TelegramStatus>;
    reconnect(): Promise<TelegramStatus>;
    /** Schedules (or removes) the morning brief / evening or weekly question sent to Telegram. */
    brief(kind: "morning" | "evening" | "weekly" | "reminders", enabled: boolean): Promise<TelegramStatus>;
  };
  night: {
    status(): Promise<NightStatus>;
    add(tasks: string[]): Promise<NightStatus>;
    runNow(): Promise<NightStatus>;
    schedule(enabled: boolean): Promise<NightStatus>;
  };
  companion: {
    report(state: CompanionState, label?: string): void;
    greet(): Promise<string | undefined>;
  };
  speech: {
    voices(): Promise<{
      system: Array<{ name: string; locale: string }>;
      piper: string[];
      piperInstalled: boolean;
    }>;
    stop(): Promise<void>;
    say(text: string): Promise<void>;
  };
  conversations: {
    list(input?: ListConversationsInput): Promise<ConversationSummary[]>;
    create(input: { title?: string }): Promise<Conversation>;
    read(id: string): Promise<Conversation>;
    delete(id: string): Promise<void>;
    sendMessage(input: SendMessageInput): Promise<void>;
    cancel(conversationId: string): Promise<void>;
    subscribeToEvents(callback: (event: ConversationEvent) => void): () => void;
  };
  memory: {
    search(input: MemorySearchInput): Promise<MemorySearchResult[]>;
    read(path: string): Promise<MemoryDocument>;
    create(input: CreateMemoryInput): Promise<MemoryDocument>;
    update(input: UpdateMemoryInput): Promise<MemoryDocument>;
    remove(path: string): Promise<void>;
  };
  projects: {
    list(): Promise<ProjectInfo[]>;
    /** Picks a folder and turns it into a project card (one model call). */
    connect(): Promise<{ projects: ProjectInfo[]; message?: string }>;
    /** Updates cards whose folders changed. */
    refresh(): Promise<{ projects: ProjectInfo[]; message?: string }>;
    /** Picks a ChatGPT data export (.zip) and imports its chats into the Vault. */
    importChatgpt(): Promise<{ message?: string }>;
    /** Claude Code sessions, Codex threads and their memories into the Vault. */
    importAiSessions(): Promise<{ message: string }>;
  };
  vault: {
    status(): Promise<VaultConnection>;
    select(): Promise<VaultConnection>;
    disconnect(): Promise<VaultConnection>;
    reindex(): Promise<VaultConnection>;
    openMemory(path: string): Promise<void>;
    backupStatus(): Promise<VaultBackupInfo>;
    backupNow(): Promise<{ message: string; info: VaultBackupInfo }>;
    backupOpen(): Promise<void>;
  };
  artifacts: {
    list(input?: ListArtifactsInput): Promise<ArtifactRecord[]>;
    read(id: string): Promise<ArtifactRecord>;
    export(input: ExportArtifactInput): Promise<{ path: string; format: string }>;
  };
  permissions: {
    list(): Promise<PermissionRecord[]>;
    respond(input: PermissionResponseInput): Promise<void>;
  };
  tools: {
    list(): Promise<ToolDefinition[]>;
  };
  activities: {
    list(): Promise<ActivityRecord[]>;
  };
  voice: {
    transcribe(input: VoiceTranscribeInput): Promise<VoiceTranscription>;
    status(): Promise<LocalVoiceStatus>;
    installModel(): Promise<LocalVoiceStatus>;
    subscribeToToggle(callback: () => void): () => void;
  };
  /** Siri Shortcut / phone access over the home network or Tailscale. */
  phone: {
    info(): Promise<PhoneInfoView>;
    regenerate(): Promise<PhoneInfoView>;
  };
  /** The ⌥Space quick bar (its own window, index.html#quickbar). */
  quickbar: {
    ask(text: string): Promise<{ reply: string; conversationId?: string }>;
    hide(): Promise<void>;
    resize(height: number): Promise<void>;
    openChat(): Promise<void>;
    info(): Promise<{ quickKey?: string; selectionKey?: string; screenshotKey?: string; accessibility: boolean }>;
    onOpened(callback: (open: { selection?: string; note?: string }) => void): () => void;
    onOpenConversation(callback: (id: string) => void): () => void;
  };
  skills: {
    list(): Promise<SkillDefinition[]>;
    runs(): Promise<SkillRun[]>;
    run(input: RunSkillInput): Promise<SkillExecutionResult>;
    cancel(runId: string): Promise<void>;
  };
  calendar: {
    today(): Promise<CalendarEvent[]>;
  };
  mac: {
    permissions(): Promise<MacPermissionStatus>;
    requestPermission(kind: MacPermissionKind): Promise<MacPermissionStatus>;
  };
  computer: {
    plans(): Promise<ComputerActionPlan[]>;
    createPlan(goal: string): Promise<ComputerActionPlan>;
    inspect(): Promise<ComputerInspection>;
    analyze(question: string): Promise<ComputerCloudAnalysis>;
    executePlan(planId: string, approved: boolean): Promise<ComputerActionPlan>;
  };
  codex: {
    addRoot(): Promise<AppSettings>;
    tasks(): Promise<CodexTask[]>;
    createTask(workspace: string, prompt: string): Promise<CodexTask>;
    approveTask(taskId: string, approved: boolean): Promise<CodexTask>;
    cancelTask(taskId: string): Promise<CodexTask>;
  };
}

function createBrowserState(): { api: ZaruRendererApi } {
  const conversationId = createId("conversation");
  let settings: AppSettings = { ...defaultSettings, onboardingCompleted: true };
  const mockBackup: VaultBackupInfo = {
    enabled: false,
    lastSnapshot: "2026-12-09T15:00:00.000Z",
    snapshots: 12,
    lastCloud: "2026-12-09",
    cloudCopies: 5,
    cloudDir: "~/Library/Mobile Documents/com~apple~CloudDocs/Zaru Backups",
    cloudAvailable: true
  };
  let conversations: Conversation[] = [
    {
      id: conversationId,
      title: "AI study assistant launch",
      createdAt: nowIso(),
      updatedAt: nowIso(),
      provider: "demo",
      model: "demo-stream",
      messages: []
    }
  ];
  let artifacts: ArtifactRecord[] = createDemoArtifacts(conversationId);
  let activities: ActivityRecord[] = [
    {
      id: createId("activity"),
      category: "system",
      action: "browser.demo",
      status: "completed",
      summary: "Running browser fallback API. Electron enables local file persistence.",
      startedAt: nowIso(),
      completedAt: nowIso()
    }
  ];
  let memories: MemoryDocument[] = [
    buildMemoryMarkdown({
      title: "AI study assistant project",
      type: "project",
      markdown: "The user is working on a launch for a new AI study assistant.",
      folder: "04 Projects",
      status: "suggested",
      sources: [{ type: "conversation", id: conversationId }]
    })
  ];
  const listeners = new Set<(event: ConversationEvent) => void>();
  const emit = (event: ConversationEvent) => listeners.forEach((listener) => listener(event));
  const api: ZaruRendererApi = {
    app: {
      getVersion: async () => "0.1.0-browser-demo",
      getCapabilities: async (): Promise<PlatformCapabilities> => ({
        isMacOS: navigator.platform.toLowerCase().includes("mac"),
        supportsAccessibilityAutomation: false,
        supportsScreenCapture: false,
        supportsNativeKeychain: false
      }),
      toggleVisibility: async () => false,
      show: async () => undefined
    },
    settings: {
      get: async () => settings,
      update: async (input: UpdateSettingsInput) => {
        settings = mergeDefinedSettings(settings, input);
        return settings;
      }
    },
    content: {
      status: async () => ({ channels: [], inbox: [], review: [], downloader: false }),
      addLink: async () => false,
      run: async () => "Content jobs require the Electron app."
    },
    engines: {
      status: async () => [],
      routing: async () => ({ policy: {}, models: [] }),
      preview: async () => undefined
    },
    agents: {
      list: async () => [],
      runs: async () => [],
      create: async () => {
        throw new Error("Creating agents requires the Electron app.");
      },
      run: async () => {
        throw new Error("Running agents requires the Electron app.");
      }
    },
    today: {
      snapshot: async () => demoToday()
    },
    cleanup: {
      get: async () => demoCleanup,
      scan: async () => demoCleanup,
      act: async (id: string) => {
        demoCleanup.items = demoCleanup.items.filter((item) => item.id !== id);
        return { report: demoCleanup, message: "Готово (демо).", canUndo: true };
      },
      preview: async (id: string) => ({
        path: demoCleanup.items.find((item) => item.id === id)?.path ?? "",
        text: "# 2026-08-14 Close\n\n- Закрыл день: 3 задачи\n- Завтра: лендинг Nova Studio",
        keep: "Zaru AI/Daily/2026-08-14 Close.md",
        keepText: "# 2026-08-14 Close\n\n- Закрыл день: 3 задачи\n- Завтра: лендинг Nova Studio",
        same: true
      }),
      undo: async () => ({ report: demoCleanup, message: "Вернул (демо)." })
    },
    study: demoStudy(),
    career: demoCareer(),
    mission: {
      snapshot: async () => ({
        generatedAt: nowIso(),
        approvals: [],
        agents: { total: 0, running: [], recent: [] },
        engines: [],
        night: { queue: browserNight.queue, running: false, scheduled: false, hour: browserNight.hour },
        content: { inboxPending: 0, channels: 0, drafts: [] },
        activity: activities.slice(0, 8)
      }),
      decide: async () => {
        throw new Error("Approvals require the Electron app.");
      }
    },
    telegram: {
      status: async (): Promise<TelegramStatus> => ({ hasToken: false, running: false }),
      setToken: async () => {
        throw new Error("Telegram requires the Electron app.");
      },
      disconnect: async (): Promise<TelegramStatus> => ({ hasToken: false, running: false }),
      pair: async () => {
        throw new Error("Telegram requires the Electron app.");
      },
      unpair: async (): Promise<TelegramStatus> => ({ hasToken: false, running: false }),
      reconnect: async () => {
        throw new Error("Telegram requires the Electron app.");
      },
      brief: async () => {
        throw new Error("Telegram requires the Electron app.");
      }
    },
    night: {
      status: async () => browserNight,
      add: async (tasks: string[]) => {
        browserNight.queue.push(...tasks.map((text) => ({ text, status: "pending" as const })));
        return browserNight;
      },
      runNow: async () => browserNight,
      schedule: async () => browserNight
    },
    companion: {
      report: () => undefined,
      greet: async () => undefined
    },
    speech: {
      voices: async () => ({ system: [], piper: [], piperInstalled: false }),
      stop: async () => undefined,
      say: async () => undefined
    },
    providers: {
      status: async (): Promise<ProviderStatus[]> =>
        (["claudeCode", "ollama", "openai"] as const).map((id) => ({
          id,
          label: id === "claudeCode" ? "Claude Code" : id === "ollama" ? "Ollama" : "OpenAI API",
          available: false,
          detail: "Provider checks require the Electron app.",
          checkedAt: nowIso()
        }))
    },
    conversations: {
      list: async (): Promise<ConversationSummary[]> =>
        conversations.map(({ messages, ...conversation }) => ({
          ...conversation,
          messageCount: messages.length
        })),
      create: async (input: { title?: string }) => {
        const conversation: Conversation = {
          id: createId("conversation"),
          title: input.title ?? "New conversation",
          createdAt: nowIso(),
          updatedAt: nowIso(),
          provider: "demo",
          model: "browser-demo",
          messages: []
        };
        conversations = [conversation, ...conversations];
        return conversation;
      },
      read: async (id: string) => {
        const conversation = conversations.find((item) => item.id === id);
        if (!conversation) throw new Error("Conversation not found");
        return conversation;
      },
      delete: async (id: string) => {
        conversations = conversations.filter((item) => item.id !== id);
      },
      sendMessage: async (input: SendMessageInput) => {
        const conversation = conversations.find((item) => item.id === input.conversationId);
        if (!conversation) return;
        const assistantId = createId("message");
        const userMessage: Conversation["messages"][number] = {
          id: createId("message"),
          conversationId: input.conversationId,
          role: "user" as const,
          content: [{ type: "text" as const, text: input.text }],
          createdAt: nowIso(),
          status: "completed" as const
        };
        const assistantMessage: Conversation["messages"][number] = {
          id: assistantId,
          conversationId: input.conversationId,
          role: "assistant" as const,
          content: [{ type: "text" as const, text: "" }],
          createdAt: nowIso(),
          status: "streaming" as const
        };
        conversation.messages.push(userMessage, assistantMessage);
        emit({ type: "message", conversationId: input.conversationId, message: userMessage });
        emit({ type: "message", conversationId: input.conversationId, message: assistantMessage });
        emit({ type: "companionState", state: "thinking" });
        const words =
          "Demo mode: here is a local streamed response with artifacts, visible activity, and a memory suggestion.".split(
            " "
          );
        for (const word of words) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          const content = assistantMessage.content[0];
          if (content?.type === "text") content.text += `${word} `;
          emit({
            type: "messageDelta",
            conversationId: input.conversationId,
            messageId: assistantId,
            text: `${word} `
          });
        }
        for (const artifact of createDemoArtifacts(input.conversationId)) {
          artifacts = [artifact, ...artifacts];
          emit({ type: "artifact", conversationId: input.conversationId, artifactId: artifact.id });
        }
        assistantMessage.status = "completed";
        activities = [
          {
            id: createId("activity"),
            category: "ai",
            action: "browser.stream",
            status: "completed",
            summary: "Completed browser fallback demo response.",
            startedAt: nowIso(),
            completedAt: nowIso()
          },
          ...activities
        ];
        emit({ type: "companionState", state: "idle" });
      },
      cancel: async () => undefined,
      subscribeToEvents(callback: (event: ConversationEvent) => void) {
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      }
    },
    memory: {
      search: async (input: MemorySearchInput): Promise<MemorySearchResult[]> =>
        memories
          .map((memory) => ({
            documentId: memory.id,
            path: memory.path,
            title: memory.title,
            excerpt: excerptFor(input.query, memory.markdown),
            score: keywordScore(input.query, memory.title, memory.markdown),
            matchedBy: "fts" as const,
            sourceReferences: [],
            updatedAt: memory.updatedAt
          }))
          .filter((item) => item.score > 0),
      read: async (path: string) => {
        const memory = memories.find((item) => item.path === path);
        if (!memory) throw new Error("Memory not found");
        return memory;
      },
      create: async (input: CreateMemoryInput) => {
        const memory = buildMemoryMarkdown(input);
        memories = [memory, ...memories];
        return memory;
      },
      update: async (input: UpdateMemoryInput) => {
        const memory = memories.find((item) => item.path === input.path);
        if (!memory) throw new Error("Memory not found");
        memory.markdown = input.markdown ?? memory.markdown;
        memory.title = input.title ?? memory.title;
        return memory;
      },
      remove: async (path: string) => {
        memories = memories.filter((item) => item.path !== path);
      }
    },
    projects: {
      list: async () => [],
      connect: async () => ({ projects: [], message: "Projects need the Electron app." }),
      refresh: async () => ({ projects: [], message: "Projects need the Electron app." }),
      importChatgpt: async () => ({ message: "Import needs the Electron app." }),
      importAiSessions: async () => ({ message: "Import needs the Electron app." })
    },
    vault: {
      status: async () => ({
        status: "ready",
        managedFolder: settings.brainManagedFolder,
        isObsidianVault: false,
        noteCount: memories.length,
        indexedCount: memories.length,
        lastIndexedAt: nowIso()
      }),
      select: async () => api.vault.status(),
      disconnect: async () => ({
        status: "disconnected",
        managedFolder: settings.brainManagedFolder,
        isObsidianVault: false,
        noteCount: 0,
        indexedCount: 0
      }),
      reindex: async () => api.vault.status(),
      openMemory: async () => undefined,
      backupStatus: async () => mockBackup,
      backupNow: async () => ({ message: "Бэкап готов — снимок: 3 изменённых файлов; копия в iCloud: Second Brain 2026-12-09.zip.", info: mockBackup }),
      backupOpen: async () => undefined
    },
    artifacts: {
      list: async () => artifacts,
      read: async (id: string) => {
        const artifact = artifacts.find((item) => item.id === id);
        if (!artifact) throw new Error("Artifact not found");
        return artifact;
      },
      export: async (input: ExportArtifactInput) => ({
        path: `browser-demo/${input.artifactId}.${input.format}`,
        format: input.format
      })
    },
    permissions: {
      list: async (): Promise<PermissionRecord[]> => [],
      respond: async () => undefined
    },
    tools: {
      list: async (): Promise<ToolDefinition[]> => [
        {
          name: "system.getDateTime",
          version: "1.0.0",
          description: "Return local date and time.",
          risk: "safe"
        }
      ]
    },
    activities: {
      list: async () => activities
    },
    voice: {
      transcribe: async () => {
        throw new Error(
          "Voice transcription requires the Electron app and an active OpenAI provider."
        );
      },
      status: async () => ({
        binaryInstalled: false,
        modelInstalled: false,
        downloading: false,
        progress: 0,
        modelName: "Whisper small multilingual"
      }),
      installModel: async () => ({
        binaryInstalled: false,
        modelInstalled: false,
        downloading: false,
        progress: 0,
        modelName: "Whisper small multilingual"
      }),
      subscribeToToggle: () => () => undefined
    },
    phone: {
      info: async () => demoPhone,
      regenerate: async () => demoPhone
    },
    quickbar: {
      ask: async (text: string) => ({
        reply: `**Готово.** Это демо-ответ на «${text.slice(0, 60)}».\n\n- В приложении ответит настоящий Zaru\n- Ответ сохранится в чате «Быстрая панель»`
      }),
      hide: async () => undefined,
      resize: async () => undefined,
      openChat: async () => undefined,
      info: async () => ({ quickKey: "Alt+Space", selectionKey: "Alt+Shift+Space", screenshotKey: "Alt+Shift+S", accessibility: false }),
      onOpened: () => () => undefined,
      onOpenConversation: () => () => undefined
    },
    skills: {
      list: async () => [],
      runs: async () => [],
      run: async (input) => ({
        run: {
          id: createId("skill"),
          skillId: input.skillId,
          title: input.skillId,
          status: "completed",
          steps: [],
          summary: "Browser demo skill completed.",
          startedAt: nowIso(),
          completedAt: nowIso()
        },
        text: "Browser demo skill completed."
      }),
      cancel: async () => undefined
    },
    calendar: {
      today: async () => []
    },
    mac: {
      permissions: async () => ({
        microphone: "unknown",
        screen: "unknown",
        accessibility: false,
        calendar: "unknown",
        automation: "unknown"
      }),
      requestPermission: async () => ({
        microphone: "unknown",
        screen: "unknown",
        accessibility: false,
        calendar: "unknown",
        automation: "unknown"
      })
    },
    computer: {
      plans: async () => [],
      createPlan: async (goal) => ({
        id: createId("computer_plan"),
        goal,
        status: "waitingForPermission",
        actions: [],
        requiresScreenShare: false,
        createdAt: nowIso()
      }),
      inspect: async () => ({
        accessibilitySummary: "Browser demo",
        ocrText: "",
        capturedAt: nowIso()
      }),
      analyze: async () => ({
        text: "Cloud screen analysis requires the Electron app and explicit approval.",
        analyzedAt: nowIso()
      }),
      executePlan: async (planId) => ({
        id: planId,
        goal: "Browser demo",
        status: "cancelled",
        actions: [],
        requiresScreenShare: false,
        createdAt: nowIso()
      })
    },
    codex: {
      addRoot: async () => settings,
      tasks: async () => [],
      createTask: async (workspace, prompt) => ({
        id: createId("codex"),
        workspace,
        prompt,
        phase: "waitingForApproval",
        plan: "Browser demo plan",
        startedAt: nowIso()
      }),
      approveTask: async (taskId, approved) => ({
        id: taskId,
        workspace: "browser",
        prompt: "demo",
        phase: approved ? "completed" : "cancelled",
        startedAt: nowIso(),
        completedAt: nowIso()
      }),
      cancelTask: async (taskId) => ({
        id: taskId,
        workspace: "browser",
        prompt: "demo",
        phase: "cancelled",
        startedAt: nowIso(),
        completedAt: nowIso()
      })
    }
  };
  return { api };
}

function mergeDefinedSettings(settings: AppSettings, input: UpdateSettingsInput): AppSettings {
  const defined = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined)
  );
  return { ...settings, ...defined };
}

/** In-memory night queue for the browser preview (no Vault, no night shift). */
const browserNight: NightStatus = { queue: [], scheduled: false, hour: 3, running: false };
