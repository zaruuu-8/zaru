import { contextBridge, ipcRenderer } from "electron";
import type {
  ApplicationDetail,
  ApplicationStatus,
  ApplicationView,
  CareerOverview,
  NewApplicationInput,
  ApprovalKind,
  MissionSnapshot,
  TodaySnapshot,
  CleanupReportView,
  CleanupAction,
  CleanupResultView,
  CleanupPreviewView,
  StudyOverviewView,
  StudySubjectDetail,
  StudyTopicDetail,
  StudyCardView,
  StudyQuizQuestion,
  TelegramStatus,
  ConversationEvent,
  CreateConversationInput,
  CreateMemoryInput,
  ExportArtifactInput,
  ListArtifactsInput,
  ListConversationsInput,
  MemorySearchInput,
  PermissionResponseInput,
  SendMessageInput,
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
  ComputerInspection,
  ComputerCloudAnalysis,
  ProviderStatus,
  CompanionState,
  NightStatus,
  AgentRunRecord,
  AgentSummary,
  EngineStatusInfo,
  RoutingInfo,
  RoutePreview,
  ContentStatus,
  MacPermissionKind,
  MacPermissionStatus,
  CodexTask,
  LocalVoiceStatus
} from "@zaru/shared";

const ipcChannels = {
  appVersion: "zaru:app:getVersion",
  appCapabilities: "zaru:app:getCapabilities",
  appToggleVisibility: "zaru:app:toggleVisibility",
  appShow: "zaru:app:show",
  companionReport: "zaru:companion:report",
  companionGreet: "zaru:companion:greet",
  speechVoices: "zaru:speech:voices",
  speechStop: "zaru:speech:stop",
  speechSay: "zaru:speech:say",
  nightStatus: "zaru:night:status",
  nightAdd: "zaru:night:add",
  nightRun: "zaru:night:run",
  nightSchedule: "zaru:night:schedule",
  agentsList: "zaru:agents:list",
  agentsRuns: "zaru:agents:runs",
  agentsCreate: "zaru:agents:create",
  agentsRun: "zaru:agents:run",
  missionSnapshot: "zaru:mission:snapshot",
  todaySnapshot: "zaru:today:snapshot",
  cleanupGet: "zaru:cleanup:get",
  cleanupScan: "zaru:cleanup:scan",
  cleanupAction: "zaru:cleanup:action",
  cleanupPreview: "zaru:cleanup:preview",
  cleanupUndo: "zaru:cleanup:undo",
  studyOverview: "zaru:study:overview",
  studySubject: "zaru:study:subject",
  studyTopic: "zaru:study:topic",
  studyReview: "zaru:study:review",
  studyGrade: "zaru:study:grade",
  studyQuiz: "zaru:study:quiz",
  studyGenerateCards: "zaru:study:generateCards",
  studyAddNotes: "zaru:study:addNotes",
  studyCreateSubject: "zaru:study:createSubject",
  studyCreateTopic: "zaru:study:createTopic",
  studyOpen: "zaru:study:open",
  careerOverview: "zaru:career:overview",
  careerDetail: "zaru:career:detail",
  careerCreate: "zaru:career:create",
  careerFromCandidate: "zaru:career:fromCandidate",
  careerPrepare: "zaru:career:prepare",
  careerStatus: "zaru:career:status",
  careerToggleTask: "zaru:career:toggleTask",
  careerAddTask: "zaru:career:addTask",
  careerScan: "zaru:career:scan",
  careerOpen: "zaru:career:open",
  missionDecide: "zaru:mission:decide",
  telegramStatus: "zaru:telegram:status",
  telegramSetToken: "zaru:telegram:setToken",
  telegramDisconnect: "zaru:telegram:disconnect",
  telegramPair: "zaru:telegram:pair",
  telegramUnpair: "zaru:telegram:unpair",
  telegramReconnect: "zaru:telegram:reconnect",
  telegramBrief: "zaru:telegram:brief",
  enginesStatus: "zaru:engines:status",
  enginesRouting: "zaru:engines:routing",
  enginesPreview: "zaru:engines:preview",
  contentStatus: "zaru:content:status",
  contentAddLink: "zaru:content:addLink",
  contentRun: "zaru:content:run",
  settingsGet: "zaru:settings:get",
  settingsUpdate: "zaru:settings:update",
  providersStatus: "zaru:providers:status",
  conversationsList: "zaru:conversations:list",
  conversationsCreate: "zaru:conversations:create",
  conversationsRead: "zaru:conversations:read",
  conversationsDelete: "zaru:conversations:delete",
  conversationsSend: "zaru:conversations:sendMessage",
  conversationsCancel: "zaru:conversations:cancel",
  conversationsEvents: "zaru:conversations:events",
  memorySearch: "zaru:memory:search",
  memoryRead: "zaru:memory:read",
  memoryCreate: "zaru:memory:create",
  memoryUpdate: "zaru:memory:update",
  memoryRemove: "zaru:memory:remove",
  vaultStatus: "zaru:vault:status",
  vaultSelect: "zaru:vault:select",
  projectsList: "zaru:projects:list",
  projectsConnect: "zaru:projects:connect",
  projectsRefresh: "zaru:projects:refresh",
  importChatgpt: "zaru:import:chatgpt",
  importAiSessions: "zaru:import:aiSessions",
  quickbarAsk: "zaru:quickbar:ask",
  quickbarHide: "zaru:quickbar:hide",
  quickbarResize: "zaru:quickbar:resize",
  quickbarOpenChat: "zaru:quickbar:openChat",
  quickbarInfo: "zaru:quickbar:info",
  quickbarOpened: "zaru:quickbar:opened",
  openConversationEvent: "zaru:conversation:open",
  phoneInfo: "zaru:phone:info",
  phoneRegenerate: "zaru:phone:regenerate",
  vaultDisconnect: "zaru:vault:disconnect",
  vaultReindex: "zaru:vault:reindex",
  vaultOpenMemory: "zaru:vault:openMemory",
  vaultBackupStatus: "zaru:vault:backupStatus",
  vaultBackupNow: "zaru:vault:backupNow",
  vaultBackupOpen: "zaru:vault:backupOpen",
  artifactsList: "zaru:artifacts:list",
  artifactsRead: "zaru:artifacts:read",
  artifactsExport: "zaru:artifacts:export",
  permissionsList: "zaru:permissions:list",
  permissionsRespond: "zaru:permissions:respond",
  toolsList: "zaru:tools:list",
  activitiesList: "zaru:activities:list",
  voiceTranscribe: "zaru:voice:transcribe",
  voiceStatus: "zaru:voice:status",
  voiceInstallModel: "zaru:voice:installModel",
  voiceToggleEvent: "zaru:voice:toggle",
  skillsList: "zaru:skills:list",
  skillsRuns: "zaru:skills:runs",
  skillsRun: "zaru:skills:run",
  skillsCancel: "zaru:skills:cancel",
  calendarToday: "zaru:calendar:today",
  macPermissions: "zaru:mac:permissions",
  macRequestPermission: "zaru:mac:requestPermission",
  computerPlans: "zaru:computer:plans",
  computerPlanCreate: "zaru:computer:planCreate",
  computerInspect: "zaru:computer:inspect",
  computerAnalyze: "zaru:computer:analyze",
  computerPlanExecute: "zaru:computer:planExecute",
  codexRootsAdd: "zaru:codex:rootsAdd",
  codexTasks: "zaru:codex:tasks",
  codexTaskCreate: "zaru:codex:taskCreate",
  codexTaskApprove: "zaru:codex:taskApprove",
  codexTaskCancel: "zaru:codex:taskCancel"
} as const;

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

const api = {
  runtime: {
    mode: "electron" as const
  },
  app: {
    getVersion: () => ipcRenderer.invoke(ipcChannels.appVersion),
    getCapabilities: () => ipcRenderer.invoke(ipcChannels.appCapabilities),
    toggleVisibility: () => ipcRenderer.invoke(ipcChannels.appToggleVisibility),
    show: (): Promise<void> => ipcRenderer.invoke(ipcChannels.appShow)
  },
  companion: {
    report: (state: CompanionState, label?: string): void => {
      void ipcRenderer.invoke(ipcChannels.companionReport, label ? { state, label } : { state });
    },
    greet: (): Promise<string | undefined> => ipcRenderer.invoke(ipcChannels.companionGreet)
  },
  speech: {
    voices: (): Promise<{
      system: Array<{ name: string; locale: string }>;
      piper: string[];
      piperInstalled: boolean;
    }> => ipcRenderer.invoke(ipcChannels.speechVoices),
    stop: (): Promise<void> => ipcRenderer.invoke(ipcChannels.speechStop),
    say: (text: string): Promise<void> => ipcRenderer.invoke(ipcChannels.speechSay, text)
  },
  settings: {
    get: () => ipcRenderer.invoke(ipcChannels.settingsGet),
    update: (input: UpdateSettingsInput) => ipcRenderer.invoke(ipcChannels.settingsUpdate, input)
  },
  providers: {
    status: (force?: boolean): Promise<ProviderStatus[]> =>
      ipcRenderer.invoke(ipcChannels.providersStatus, force === true)
  },
  content: {
    status: (): Promise<ContentStatus> => ipcRenderer.invoke(ipcChannels.contentStatus),
    addLink: (source: string, note?: string): Promise<boolean> =>
      ipcRenderer.invoke(ipcChannels.contentAddLink, note ? { source, note } : { source }),
    run: (
      kind: "analyze" | "plan" | "carousel" | "study",
      input: { idea?: string; channel?: string; url?: string; style?: string } = {}
    ): Promise<string> =>
      ipcRenderer.invoke(ipcChannels.contentRun, { kind, ...input })
  },
  engines: {
    status: (force?: boolean): Promise<EngineStatusInfo[]> =>
      ipcRenderer.invoke(ipcChannels.enginesStatus, force === true),
    routing: (): Promise<RoutingInfo> => ipcRenderer.invoke(ipcChannels.enginesRouting),
    preview: (text: string): Promise<RoutePreview | undefined> =>
      ipcRenderer.invoke(ipcChannels.enginesPreview, text)
  },
  agents: {
    list: (): Promise<AgentSummary[]> => ipcRenderer.invoke(ipcChannels.agentsList),
    runs: (): Promise<AgentRunRecord[]> => ipcRenderer.invoke(ipcChannels.agentsRuns),
    create: (description: string): Promise<AgentSummary> =>
      ipcRenderer.invoke(ipcChannels.agentsCreate, description),
    run: (agent: string, task: string): Promise<AgentRunRecord> =>
      ipcRenderer.invoke(ipcChannels.agentsRun, { agent, task })
  },
  today: {
    snapshot: (): Promise<TodaySnapshot> => ipcRenderer.invoke(ipcChannels.todaySnapshot)
  },
  cleanup: {
    get: (): Promise<CleanupReportView | undefined> => ipcRenderer.invoke(ipcChannels.cleanupGet),
    scan: (): Promise<CleanupReportView> => ipcRenderer.invoke(ipcChannels.cleanupScan),
    act: (id: string, action: CleanupAction): Promise<CleanupResultView> => ipcRenderer.invoke(ipcChannels.cleanupAction, { id, action }),
    preview: (id: string): Promise<CleanupPreviewView> => ipcRenderer.invoke(ipcChannels.cleanupPreview, id),
    undo: (): Promise<CleanupResultView> => ipcRenderer.invoke(ipcChannels.cleanupUndo)
  },
  study: {
    overview: (): Promise<StudyOverviewView> => ipcRenderer.invoke(ipcChannels.studyOverview),
    subject: (name: string): Promise<StudySubjectDetail> => ipcRenderer.invoke(ipcChannels.studySubject, name),
    topic: (path: string): Promise<StudyTopicDetail> => ipcRenderer.invoke(ipcChannels.studyTopic, path),
    review: (subject?: string): Promise<StudyCardView[]> => ipcRenderer.invoke(ipcChannels.studyReview, subject),
    grade: (id: string, grade: number): Promise<void> => ipcRenderer.invoke(ipcChannels.studyGrade, { id, grade }),
    quiz: (subject: string, count?: number): Promise<StudyQuizQuestion[]> =>
      ipcRenderer.invoke(ipcChannels.studyQuiz, count ? { subject, count } : { subject }),
    generateCards: (path: string): Promise<{ added: number; detail: StudyTopicDetail }> =>
      ipcRenderer.invoke(ipcChannels.studyGenerateCards, path),
    addNotes: (path: string, raw: string): Promise<StudyTopicDetail> => ipcRenderer.invoke(ipcChannels.studyAddNotes, { path, raw }),
    createSubject: (name: string): Promise<StudyOverviewView> => ipcRenderer.invoke(ipcChannels.studyCreateSubject, name),
    createTopic: (subject: string, title: string): Promise<string> => ipcRenderer.invoke(ipcChannels.studyCreateTopic, { subject, title }),
    open: (path: string): Promise<void> => ipcRenderer.invoke(ipcChannels.studyOpen, path)
  },
  career: {
    overview: (): Promise<CareerOverview> => ipcRenderer.invoke(ipcChannels.careerOverview),
    detail: (id: string): Promise<ApplicationDetail> => ipcRenderer.invoke(ipcChannels.careerDetail, id),
    create: (input: NewApplicationInput): Promise<ApplicationDetail> => ipcRenderer.invoke(ipcChannels.careerCreate, input),
    fromCandidate: (key: string): Promise<ApplicationDetail> => ipcRenderer.invoke(ipcChannels.careerFromCandidate, key),
    prepare: (id: string): Promise<ApplicationView> => ipcRenderer.invoke(ipcChannels.careerPrepare, id),
    setStatus: (id: string, status: ApplicationStatus): Promise<ApplicationDetail> => ipcRenderer.invoke(ipcChannels.careerStatus, { id, status }),
    toggleTask: (id: string, index: number): Promise<ApplicationDetail> => ipcRenderer.invoke(ipcChannels.careerToggleTask, { id, index }),
    addTask: (id: string, text: string): Promise<ApplicationDetail> => ipcRenderer.invoke(ipcChannels.careerAddTask, { id, text }),
    scan: (): Promise<string> => ipcRenderer.invoke(ipcChannels.careerScan),
    open: (id: string, how: "obsidian" | "system" | "folder", file?: string): Promise<void> =>
      ipcRenderer.invoke(ipcChannels.careerOpen, file ? { id, how, file } : { id, how })
  },
  mission: {
    snapshot: (): Promise<MissionSnapshot> => ipcRenderer.invoke(ipcChannels.missionSnapshot),
    decide: (kind: ApprovalKind, id: string, approve: boolean): Promise<string> =>
      ipcRenderer.invoke(ipcChannels.missionDecide, { kind, id, approve })
  },
  telegram: {
    status: (): Promise<TelegramStatus> => ipcRenderer.invoke(ipcChannels.telegramStatus),
    setToken: (token: string): Promise<TelegramStatus> => ipcRenderer.invoke(ipcChannels.telegramSetToken, token),
    disconnect: (): Promise<TelegramStatus> => ipcRenderer.invoke(ipcChannels.telegramDisconnect),
    pair: (): Promise<TelegramStatus> => ipcRenderer.invoke(ipcChannels.telegramPair),
    unpair: (): Promise<TelegramStatus> => ipcRenderer.invoke(ipcChannels.telegramUnpair),
    reconnect: (): Promise<TelegramStatus> => ipcRenderer.invoke(ipcChannels.telegramReconnect),
    brief: (kind: "morning" | "evening" | "weekly" | "reminders", enabled: boolean): Promise<TelegramStatus> =>
      ipcRenderer.invoke(ipcChannels.telegramBrief, kind, enabled)
  },
  night: {
    status: (): Promise<NightStatus> => ipcRenderer.invoke(ipcChannels.nightStatus),
    add: (tasks: string[]): Promise<NightStatus> => ipcRenderer.invoke(ipcChannels.nightAdd, tasks),
    runNow: (): Promise<NightStatus> => ipcRenderer.invoke(ipcChannels.nightRun),
    schedule: (enabled: boolean): Promise<NightStatus> =>
      ipcRenderer.invoke(ipcChannels.nightSchedule, enabled)
  },
  conversations: {
    list: (input?: ListConversationsInput) =>
      ipcRenderer.invoke(ipcChannels.conversationsList, input),
    create: (input: CreateConversationInput) =>
      ipcRenderer.invoke(ipcChannels.conversationsCreate, input),
    read: (id: string) => ipcRenderer.invoke(ipcChannels.conversationsRead, id),
    delete: (id: string) => ipcRenderer.invoke(ipcChannels.conversationsDelete, id),
    sendMessage: (input: SendMessageInput) =>
      ipcRenderer.invoke(ipcChannels.conversationsSend, input),
    cancel: (conversationId: string) =>
      ipcRenderer.invoke(ipcChannels.conversationsCancel, conversationId),
    subscribeToEvents(callback: (event: ConversationEvent) => void) {
      const listener = (_event: Electron.IpcRendererEvent, payload: ConversationEvent) =>
        callback(payload);
      ipcRenderer.on(ipcChannels.conversationsEvents, listener);
      return () => {
        ipcRenderer.removeListener(ipcChannels.conversationsEvents, listener);
      };
    }
  },
  memory: {
    search: (input: MemorySearchInput) => ipcRenderer.invoke(ipcChannels.memorySearch, input),
    read: (path: string) => ipcRenderer.invoke(ipcChannels.memoryRead, path),
    create: (input: CreateMemoryInput) => ipcRenderer.invoke(ipcChannels.memoryCreate, input),
    update: (input: UpdateMemoryInput) => ipcRenderer.invoke(ipcChannels.memoryUpdate, input),
    remove: (path: string) => ipcRenderer.invoke(ipcChannels.memoryRemove, path)
  },
  projects: {
    list: (): Promise<ProjectInfo[]> => ipcRenderer.invoke(ipcChannels.projectsList),
    connect: (): Promise<{ projects: ProjectInfo[]; message?: string }> => ipcRenderer.invoke(ipcChannels.projectsConnect),
    refresh: (): Promise<{ projects: ProjectInfo[]; message?: string }> => ipcRenderer.invoke(ipcChannels.projectsRefresh),
    importChatgpt: (): Promise<{ message?: string }> => ipcRenderer.invoke(ipcChannels.importChatgpt),
    importAiSessions: (): Promise<{ message: string }> => ipcRenderer.invoke(ipcChannels.importAiSessions)
  },
  vault: {
    status: (): Promise<VaultConnection> => ipcRenderer.invoke(ipcChannels.vaultStatus),
    select: (): Promise<VaultConnection> => ipcRenderer.invoke(ipcChannels.vaultSelect),
    disconnect: (): Promise<VaultConnection> => ipcRenderer.invoke(ipcChannels.vaultDisconnect),
    reindex: (): Promise<VaultConnection> => ipcRenderer.invoke(ipcChannels.vaultReindex),
    openMemory: (path: string): Promise<void> =>
      ipcRenderer.invoke(ipcChannels.vaultOpenMemory, path),
    backupStatus: (): Promise<VaultBackupInfo> => ipcRenderer.invoke(ipcChannels.vaultBackupStatus),
    backupNow: (): Promise<{ message: string; info: VaultBackupInfo }> => ipcRenderer.invoke(ipcChannels.vaultBackupNow),
    backupOpen: (): Promise<void> => ipcRenderer.invoke(ipcChannels.vaultBackupOpen)
  },
  artifacts: {
    list: (input?: ListArtifactsInput) => ipcRenderer.invoke(ipcChannels.artifactsList, input),
    read: (id: string) => ipcRenderer.invoke(ipcChannels.artifactsRead, id),
    export: (input: ExportArtifactInput) => ipcRenderer.invoke(ipcChannels.artifactsExport, input)
  },
  permissions: {
    list: () => ipcRenderer.invoke(ipcChannels.permissionsList),
    respond: (input: PermissionResponseInput) =>
      ipcRenderer.invoke(ipcChannels.permissionsRespond, input)
  },
  tools: {
    list: () => ipcRenderer.invoke(ipcChannels.toolsList)
  },
  activities: {
    list: () => ipcRenderer.invoke(ipcChannels.activitiesList)
  },
  voice: {
    transcribe: async (input: VoiceTranscribeInput): Promise<VoiceTranscription> => {
      const response = (await ipcRenderer.invoke(ipcChannels.voiceTranscribe, input)) as
        { ok: true; value: VoiceTranscription } | { ok: false; error: { message: string } };
      if (!response.ok) throw new Error(response.error.message);
      return response.value;
    },
    status: (): Promise<LocalVoiceStatus> => ipcRenderer.invoke(ipcChannels.voiceStatus),
    installModel: (): Promise<LocalVoiceStatus> =>
      ipcRenderer.invoke(ipcChannels.voiceInstallModel),
    subscribeToToggle(callback: () => void) {
      const listener = () => callback();
      ipcRenderer.on(ipcChannels.voiceToggleEvent, listener);
      return () => ipcRenderer.removeListener(ipcChannels.voiceToggleEvent, listener);
    }
  },
  phone: {
    info: (): Promise<PhoneInfoView> => ipcRenderer.invoke(ipcChannels.phoneInfo),
    regenerate: (): Promise<PhoneInfoView> => ipcRenderer.invoke(ipcChannels.phoneRegenerate)
  },
  quickbar: {
    ask: (text: string): Promise<{ reply: string; conversationId?: string }> => ipcRenderer.invoke(ipcChannels.quickbarAsk, text),
    hide: (): Promise<void> => ipcRenderer.invoke(ipcChannels.quickbarHide),
    resize: (height: number): Promise<void> => ipcRenderer.invoke(ipcChannels.quickbarResize, height),
    openChat: (): Promise<void> => ipcRenderer.invoke(ipcChannels.quickbarOpenChat),
    info: (): Promise<{ quickKey?: string; selectionKey?: string; screenshotKey?: string; accessibility: boolean }> =>
      ipcRenderer.invoke(ipcChannels.quickbarInfo),
    onOpened(callback: (open: { selection?: string; note?: string }) => void) {
      const listener = (_event: unknown, open: { selection?: string; note?: string }) => callback(open);
      ipcRenderer.on(ipcChannels.quickbarOpened, listener);
      return () => ipcRenderer.removeListener(ipcChannels.quickbarOpened, listener);
    },
    onOpenConversation(callback: (id: string) => void) {
      const listener = (_event: unknown, id: string) => callback(id);
      ipcRenderer.on(ipcChannels.openConversationEvent, listener);
      return () => ipcRenderer.removeListener(ipcChannels.openConversationEvent, listener);
    }
  },
  skills: {
    list: (): Promise<SkillDefinition[]> => ipcRenderer.invoke(ipcChannels.skillsList),
    runs: (): Promise<SkillRun[]> => ipcRenderer.invoke(ipcChannels.skillsRuns),
    run: (input: RunSkillInput): Promise<SkillExecutionResult> =>
      ipcRenderer.invoke(ipcChannels.skillsRun, input),
    cancel: (runId: string): Promise<void> => ipcRenderer.invoke(ipcChannels.skillsCancel, runId)
  },
  calendar: {
    today: (): Promise<CalendarEvent[]> => ipcRenderer.invoke(ipcChannels.calendarToday)
  },
  mac: {
    permissions: (): Promise<MacPermissionStatus> => ipcRenderer.invoke(ipcChannels.macPermissions),
    requestPermission: (kind: MacPermissionKind): Promise<MacPermissionStatus> =>
      ipcRenderer.invoke(ipcChannels.macRequestPermission, { kind })
  },
  computer: {
    plans: (): Promise<ComputerActionPlan[]> => ipcRenderer.invoke(ipcChannels.computerPlans),
    createPlan: (goal: string): Promise<ComputerActionPlan> =>
      ipcRenderer.invoke(ipcChannels.computerPlanCreate, { goal }),
    inspect: (): Promise<ComputerInspection> => ipcRenderer.invoke(ipcChannels.computerInspect),
    // The "Share this preview once" click in Operations is the per-request approval.
    analyze: (question: string): Promise<ComputerCloudAnalysis> =>
      ipcRenderer.invoke(ipcChannels.computerAnalyze, { question, approved: true }),
    executePlan: (planId: string, approved: boolean): Promise<ComputerActionPlan> =>
      ipcRenderer.invoke(ipcChannels.computerPlanExecute, { planId, approved })
  },
  codex: {
    addRoot: () => ipcRenderer.invoke(ipcChannels.codexRootsAdd),
    tasks: (): Promise<CodexTask[]> => ipcRenderer.invoke(ipcChannels.codexTasks),
    createTask: (workspace: string, prompt: string): Promise<CodexTask> =>
      ipcRenderer.invoke(ipcChannels.codexTaskCreate, { workspace, prompt }),
    approveTask: (taskId: string, approved: boolean): Promise<CodexTask> =>
      ipcRenderer.invoke(ipcChannels.codexTaskApprove, { taskId, approved }),
    cancelTask: (taskId: string): Promise<CodexTask> =>
      ipcRenderer.invoke(ipcChannels.codexTaskCancel, taskId)
  }
};

contextBridge.exposeInMainWorld("zaru", api);
