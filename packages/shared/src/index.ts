import { z } from "zod";

export const isoDateSchema = z.string().datetime({ offset: true });

export const platformCapabilitiesSchema = z.object({
  isMacOS: z.boolean(),
  supportsAccessibilityAutomation: z.boolean(),
  supportsScreenCapture: z.boolean(),
  supportsNativeKeychain: z.boolean()
});
export type PlatformCapabilities = z.infer<typeof platformCapabilitiesSchema>;

export const CURRENT_SETTINGS_VERSION = 3;

export const appSettingsSchema = z.object({
  /** Bumped when saved profiles need a one-time migration. */
  settingsVersion: z.number().int().min(0),
  onboardingCompleted: z.boolean(),
  demoMode: z.boolean(),
  reducedMotion: z.boolean(),
  artifactPanelOpen: z.boolean(),
  artifactPanelWidth: z.number().min(320).max(820),
  memoryMode: z.enum(["ask", "autoLowRisk", "never"]),
  brainVaultPath: z.string().optional(),
  brainManagedFolder: z.string().min(1),
  brainAccessMode: z.enum(["isolatedWrite", "readOnly"]),
  sensitiveContextPolicy: z.enum(["ask", "always", "localOnly"]),
  defaultProvider: z.enum(["demo", "openai", "local", "claudeCode", "ollama"]),
  claudeCodeModel: z.string().min(1),
  ollamaModel: z.string().min(1),
  quickRepliesViaOllama: z.boolean(),
  voiceMode: z.enum(["pushToTalk", "tapToToggle", "voiceActivity"]),
  sttProvider: z.enum(["local", "openai"]),
  /** Legacy: pinned Whisper small file. New profiles pick the model with sttModel. */
  whisperModelPath: z.string().optional(),
  sttModel: z.enum(["turbo", "small"]),
  /** Names and terms the speech recognizer should expect. */
  sttVocabulary: z.string().max(400),
  wakeWordEnabled: z.boolean(),
  cloudVoiceFallback: z.boolean(),
  voiceHotkey: z.string(),
  speechRate: z.number().min(0.7).max(1.4),
  /** macOS `say` voice, used when Piper is not installed. */
  ttsVoice: z.string().min(1),
  ttsEngine: z.enum(["piper", "system"]),
  piperVoiceRu: z.string().min(1),
  piperVoiceEn: z.string().min(1),
  /** Voice replies are always spoken; this also speaks replies to typed messages. */
  speakAllResponses: z.boolean(),
  /** Pick Haiku / Sonnet / Opus per message (and delegate work) via Routing.md. */
  smartRouting: z.boolean(),
  /** Hands-free voice: silence after speech (ms) that sends the command. */
  voicePauseMs: z.number().int().min(800).max(6000),
  /** After Zaru answers a voice command aloud, listen again for a follow-up. */
  voiceConversation: z.boolean(),
  /** Night shift: launchd runs Night Queue.md at this hour (agent installed from Settings). */
  nightShiftHour: z.number().int().min(0).max(23),
  nightMaxTasks: z.number().int().min(1).max(20),
  nightMaxTurns: z.number().int().min(3).max(100),
  nightTaskTimeoutMin: z.number().int().min(2).max(120),
  greetingEnabled: z.boolean(),
  statusCapsuleEnabled: z.boolean(),
  computerAssistanceEnabled: z.boolean(),
  /** Telegram: the one private chat paired with Zaru's bot (the token lives in the Keychain). */
  telegramChatId: z.number().int().optional(),
  telegramChatName: z.string().optional(),
  /** Conversation that Telegram messages go to; /new starts another. */
  telegramConversationId: z.string().optional(),
  /** Answer a voice note with a voice note. */
  telegramVoiceReplies: z.boolean(),
  /** Push agent results, the night shift, the morning brief and new approvals. */
  telegramNotify: z.boolean(),
  /** Time of the morning brief sent to Telegram by launchd (agent installed from Settings). */
  morningBriefHour: z.number().int().min(0).max(23),
  morningBriefMinute: z.number().int().min(0).max(59),
  /** Time of the evening question in Telegram; the answer fills the night queue. */
  eveningReviewHour: z.number().int().min(0).max(23),
  eveningReviewMinute: z.number().int().min(0).max(59),
  /** Weekly review in Telegram: day (0 = Sunday) and time. */
  weeklyReviewWeekday: z.number().int().min(0).max(6),
  weeklyReviewHour: z.number().int().min(0).max(23),
  weeklyReviewMinute: z.number().int().min(0).max(59),
  /** Ring a reminder before each timed calendar event of the day (needs Calendar access). */
  calendarReminders: z.boolean(),
  /** Once a day, keep what the user said in chat and Telegram even without «запомни». */
  autoMemory: z.boolean(),
  /** Look in ~/Downloads for a fresh ChatGPT data export and import it. */
  chatgptWatchDownloads: z.boolean(),
  /** Keep a local history of the vault and a daily zip in iCloud Drive. */
  vaultBackup: z.boolean(),
  /** Every few hours bring new Claude Code sessions and Codex threads into the Vault. */
  aiSessionsSync: z.boolean(),
  /** Siri Shortcut / phone can talk to Zaru over the home network or Tailscale. */
  phoneAccess: z.boolean(),
  /** While phone access is on and the Mac is charging, do not let it fall asleep. */
  phoneKeepAwake: z.boolean(),
  /** Each morning, warn about deadlines found in project cards and notes. */
  deadlineRadar: z.boolean(),
  /** On Sundays, list duplicates, empty notes, forgotten tasks and stalled projects. */
  weeklyCleanup: z.boolean(),
  /** On Mondays, search the web for jobs and research programs that fit «Карьера/Критерии поиска». */
  opportunityScan: z.boolean(),
  /** Vault folder with one sub-folder per subject (course). */
  studyFolder: z.string().min(1).max(200),
  /** How long before the event: 5, 10, 15, 30 or 60 minutes. */
  calendarReminderMinutes: z.number().int().min(1).max(120),
  codexRoots: z.array(z.string()),
  launchAtLogin: z.boolean(),
  glowIntensity: z.number().min(0).max(1),
  animationIntensity: z.number().min(0).max(1)
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const updateSettingsInputSchema = appSettingsSchema.partial();
export type UpdateSettingsInput = z.infer<typeof updateSettingsInputSchema>;

export const defaultSettings: AppSettings = {
  settingsVersion: CURRENT_SETTINGS_VERSION,
  onboardingCompleted: false,
  demoMode: true,
  reducedMotion: false,
  artifactPanelOpen: true,
  artifactPanelWidth: 430,
  memoryMode: "ask",
  brainManagedFolder: "Zaru AI",
  brainAccessMode: "isolatedWrite",
  sensitiveContextPolicy: "ask",
  defaultProvider: "claudeCode",
  claudeCodeModel: "sonnet",
  ollamaModel: "qwen2.5:7b",
  quickRepliesViaOllama: false,
  voiceMode: "pushToTalk",
  sttProvider: "local",
  sttModel: "turbo",
  sttVocabulary: "Zaru, Claude, Claude Code, Codex, Cursor, Obsidian, Jarvis.",
  wakeWordEnabled: false,
  cloudVoiceFallback: false,
  voiceHotkey: "CommandOrControl+Shift+Space",
  speechRate: 1.02,
  ttsVoice: "Milena",
  ttsEngine: "piper",
  piperVoiceRu: "ru_RU-dmitri-medium",
  piperVoiceEn: "kokoro-bm_george",
  speakAllResponses: false,
  smartRouting: true,
  voicePauseMs: 2200,
  voiceConversation: true,
  nightShiftHour: 3,
  nightMaxTasks: 5,
  nightMaxTurns: 30,
  nightTaskTimeoutMin: 20,
  greetingEnabled: true,
  statusCapsuleEnabled: true,
  computerAssistanceEnabled: false,
  telegramVoiceReplies: true,
  telegramNotify: true,
  morningBriefHour: 8,
  morningBriefMinute: 0,
  eveningReviewHour: 21,
  eveningReviewMinute: 0,
  weeklyReviewWeekday: 0,
  weeklyReviewHour: 20,
  weeklyReviewMinute: 0,
  calendarReminders: false,
  autoMemory: false,
  chatgptWatchDownloads: false,
  vaultBackup: false,
  aiSessionsSync: false,
  phoneAccess: false,
  phoneKeepAwake: false,
  deadlineRadar: false,
  weeklyCleanup: false,
  opportunityScan: false,
  studyFolder: "University",
  calendarReminderMinutes: 15,
  codexRoots: [],
  launchAtLogin: false,
  glowIntensity: 0.72,
  animationIntensity: 0.76
};

export type BriefKind = "morning" | "evening" | "weekly" | "reminders";

/** Vault backup: local snapshots (git history outside the vault) and daily zips in iCloud Drive. */
export interface VaultBackupInfo {
  enabled: boolean;
  lastSnapshot?: string;
  snapshots: number;
  /** Local day (YYYY-MM-DD) of the newest cloud zip. */
  lastCloud?: string;
  cloudCopies: number;
  cloudDir: string;
  cloudAvailable: boolean;
  lastError?: string;
}

/** A project card in the Vault (Zaru AI/Projects), as the Brain screen lists it. */
export interface ProjectInfo {
  slug: string;
  name: string;
  area: string;
  areaLabel: string;
  status: string;
  statusLabel: string;
  summary: string;
  folders: string[];
  links: string[];
  updated: string;
  archived: boolean;
  /** Vault-relative path of the card. */
  path: string;
}

export interface TelegramStatus {
  /** A bot token is saved in the Keychain. */
  hasToken: boolean;
  running: boolean;
  botUsername?: string;
  pairedChat?: string;
  /** One-time code to send as `/pair CODE`, while pairing is open. */
  pairCode?: string;
  pairExpiresAt?: string;
  error?: string;
  /** The morning brief is scheduled to arrive in Telegram (launchd agent installed). */
  morningScheduled?: boolean;
  /** The evening question is scheduled to arrive in Telegram. */
  eveningScheduled?: boolean;
  /** The weekly review is scheduled to arrive in Telegram. */
  weeklyScheduled?: boolean;
  /** Reminders ring in Telegram even while Zaru is closed (launchd checks every minute). */
  remindersScheduled?: boolean;
}

export const textProviderIdSchema = z.enum(["demo", "local", "openai", "claudeCode", "ollama"]);
export type TextProviderId = z.infer<typeof textProviderIdSchema>;

export const providerStatusSchema = z.object({
  id: textProviderIdSchema,
  label: z.string(),
  available: z.boolean(),
  detail: z.string(),
  model: z.string().optional(),
  binaryPath: z.string().optional(),
  checkedAt: isoDateSchema
});
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

export function detectTextLanguage(text: string): "ru-RU" | "en-US" {
  return /[А-Яа-яЁё]/.test(text) ? "ru-RU" : "en-US";
}

export const companionStateSchema = z.enum([
  "idle",
  "listening",
  "thinking",
  "speaking",
  "working",
  "waitingForPermission",
  "offline",
  "error"
]);
export type CompanionState = z.infer<typeof companionStateSchema>;

export const conversationSummaryStateSchema = z.object({
  goal: z.string().optional(),
  importantFacts: z.array(z.string()),
  decisions: z.array(z.string()),
  completedActions: z.array(z.string()),
  openTasks: z.array(z.string()),
  unresolvedQuestions: z.array(z.string()),
  relevantEntities: z.array(z.string()),
  updatedAt: isoDateSchema
});
export type ConversationSummaryState = z.infer<typeof conversationSummaryStateSchema>;

export const messageContentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("imageReference"),
    artifactId: z.string(),
    alt: z.string().optional()
  }),
  z.object({ type: z.literal("fileReference"), path: z.string(), label: z.string() }),
  z.object({
    type: z.literal("audioReference"),
    path: z.string(),
    durationMs: z.number().optional()
  }),
  z.object({ type: z.literal("toolCall"), toolExecutionId: z.string(), name: z.string() }),
  z.object({ type: z.literal("toolResult"), toolExecutionId: z.string(), summary: z.string() }),
  z.object({ type: z.literal("artifactReference"), artifactId: z.string(), title: z.string() }),
  z.object({
    type: z.literal("citation"),
    sourceId: z.string(),
    label: z.string(),
    url: z.string().url()
  }),
  z.object({
    type: z.literal("memoryReference"),
    documentId: z.string(),
    title: z.string(),
    reason: z.string()
  }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string() })
]);
export type MessageContent = z.infer<typeof messageContentSchema>;

export const messageSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  role: z.enum(["user", "assistant", "system", "tool"]),
  content: z.array(messageContentSchema),
  createdAt: isoDateSchema,
  status: z.enum(["pending", "streaming", "completed", "failed", "cancelled"]),
  metadata: z.record(z.unknown()).optional()
});
export type Message = z.infer<typeof messageSchema>;

export const conversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
  archivedAt: isoDateSchema.optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  summary: conversationSummaryStateSchema.optional(),
  messages: z.array(messageSchema)
});
export type Conversation = z.infer<typeof conversationSchema>;

export const conversationSummarySchema = conversationSchema.omit({ messages: true }).extend({
  messageCount: z.number()
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const listConversationsInputSchema = z
  .object({
    query: z.string().optional(),
    includeArchived: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).default(30)
  })
  .partial()
  .optional();
export type ListConversationsInput = z.infer<typeof listConversationsInputSchema>;

export const createConversationInputSchema = z.object({
  title: z.string().min(1).max(120).optional()
});
export type CreateConversationInput = z.infer<typeof createConversationInputSchema>;

export const sendMessageInputSchema = z.object({
  conversationId: z.string(),
  /** Long pastes (a whole idea, a prompt, a document) are fine: up to ~100K characters. */
  text: z.string().min(1).max(100_000),
  allowSensitiveContext: z.boolean().optional(),
  /** Speak the reply aloud (set for voice commands). */
  speak: z.boolean().optional()
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const voiceTranscribeInputSchema = z.object({
  audioBase64: z
    .string()
    .min(1)
    .max(16_000_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Invalid base64 audio payload."),
  mimeType: z.enum([
    "audio/webm",
    "audio/webm;codecs=opus",
    "audio/mp4",
    "audio/ogg",
    "audio/wav",
    "audio/x-m4a"
  ]),
  localOnly: z.boolean().optional()
});
export type VoiceTranscribeInput = z.infer<typeof voiceTranscribeInputSchema>;

export const voiceTranscriptionSchema = z.object({
  text: z.string().min(1),
  model: z.string(),
  durationMs: z.number().nonnegative()
});
export type VoiceTranscription = z.infer<typeof voiceTranscriptionSchema>;

export const localVoiceStatusSchema = z.object({
  binaryPath: z.string().optional(),
  modelPath: z.string().optional(),
  binaryInstalled: z.boolean(),
  modelInstalled: z.boolean(),
  downloading: z.boolean(),
  progress: z.number().min(0).max(1),
  modelName: z.string(),
  message: z.string().optional()
});
export type LocalVoiceStatus = z.infer<typeof localVoiceStatusSchema>;

export const conversationEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), conversationId: z.string(), message: messageSchema }),
  z.object({
    type: z.literal("messageDelta"),
    conversationId: z.string(),
    messageId: z.string(),
    text: z.string()
  }),
  z.object({
    type: z.literal("companionState"),
    state: companionStateSchema,
    label: z.string().optional()
  }),
  z.object({ type: z.literal("artifact"), conversationId: z.string(), artifactId: z.string() }),
  z.object({ type: z.literal("activity"), activityId: z.string() }),
  /** Zaru's own voice playback. `completed` is false when it was cut off. */
  z.object({
    type: z.literal("speech"),
    phase: z.enum(["start", "end"]),
    completed: z.boolean().optional()
  }),
  z.object({
    type: z.literal("error"),
    conversationId: z.string().optional(),
    code: z.string(),
    message: z.string()
  })
]);
export type ConversationEvent = z.infer<typeof conversationEventSchema>;

export const artifactTypeSchema = z.enum([
  "markdown",
  "note",
  "checklist",
  "table",
  "code",
  "mermaid",
  "image",
  "imageBoard",
  "searchResults",
  "progress",
  "permission",
  "filePreview",
  "record",
  "comparison",
  "form"
]);
export type ArtifactType = z.infer<typeof artifactTypeSchema>;

export const artifactRecordSchema = z.object({
  id: z.string(),
  conversationId: z.string().optional(),
  type: artifactTypeSchema,
  title: z.string(),
  version: z.number().int().positive(),
  status: z.enum(["draft", "complete", "failed"]),
  data: z.unknown(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
  parentVersionId: z.string().optional(),
  sourceMessageId: z.string().optional()
});
export type ArtifactRecord<T = unknown> = Omit<z.infer<typeof artifactRecordSchema>, "data"> & {
  data: T;
};

export const listArtifactsInputSchema = z
  .object({
    conversationId: z.string().optional(),
    type: artifactTypeSchema.optional(),
    limit: z.number().int().min(1).max(100).default(30)
  })
  .partial()
  .optional();
export type ListArtifactsInput = z.infer<typeof listArtifactsInputSchema>;

export const exportArtifactInputSchema = z.object({
  artifactId: z.string(),
  format: z.enum(["markdown", "json", "csv", "svg", "txt"])
});
export type ExportArtifactInput = z.infer<typeof exportArtifactInputSchema>;

export const exportResultSchema = z.object({
  path: z.string(),
  format: z.string()
});
export type ExportResult = z.infer<typeof exportResultSchema>;

export const memoryStatusSchema = z.enum([
  "suggested",
  "confirmed",
  "active",
  "outdated",
  "superseded",
  "deleted"
]);
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;

export const memorySearchInputSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(50).default(10),
  status: memoryStatusSchema.optional()
});
export type MemorySearchInput = z.infer<typeof memorySearchInputSchema>;

export const memorySourceReferenceSchema = z.object({
  type: z.enum(["conversation", "artifact", "manual", "import"]),
  id: z.string(),
  label: z.string().optional()
});
export type MemorySourceReference = z.infer<typeof memorySourceReferenceSchema>;

export const memorySearchResultSchema = z.object({
  documentId: z.string(),
  path: z.string(),
  title: z.string(),
  excerpt: z.string(),
  score: z.number(),
  matchedBy: z.enum(["exact", "alias", "tag", "fts", "relationship", "semantic"]),
  sourceReferences: z.array(memorySourceReferenceSchema),
  sensitive: z.boolean().optional(),
  updatedAt: isoDateSchema
});
export type MemorySearchResult = z.infer<typeof memorySearchResultSchema>;

export const memoryDocumentSchema = z.object({
  id: z.string(),
  path: z.string(),
  title: z.string(),
  markdown: z.string(),
  frontmatter: z.record(z.unknown()),
  updatedAt: isoDateSchema
});
export type MemoryDocument = z.infer<typeof memoryDocumentSchema>;

export const createMemoryInputSchema = z.object({
  title: z.string().min(1).max(160),
  type: z.enum([
    "person",
    "organisation",
    "project",
    "preference",
    "decision",
    "fact",
    "task",
    "workflow",
    "conversationSummary",
    "dailyNote",
    "generalKnowledge"
  ]),
  markdown: z.string().min(1),
  folder: z.string().optional(),
  status: memoryStatusSchema.default("active"),
  sources: z.array(memorySourceReferenceSchema).default([])
});
export type CreateMemoryInput = z.infer<typeof createMemoryInputSchema>;

export const updateMemoryInputSchema = z.object({
  path: z.string(),
  title: z.string().min(1).max(160).optional(),
  markdown: z.string().min(1).optional(),
  status: memoryStatusSchema.optional()
});
export type UpdateMemoryInput = z.infer<typeof updateMemoryInputSchema>;

export const vaultConnectionSchema = z.object({
  status: z.enum(["disconnected", "connecting", "indexing", "ready", "error"]),
  rootPath: z.string().optional(),
  managedFolder: z.string(),
  isObsidianVault: z.boolean(),
  noteCount: z.number().int().nonnegative(),
  indexedCount: z.number().int().nonnegative(),
  lastIndexedAt: isoDateSchema.optional(),
  message: z.string().optional()
});
export type VaultConnection = z.infer<typeof vaultConnectionSchema>;

export const memorySourceSchema = z.object({
  documentId: z.string(),
  path: z.string(),
  title: z.string(),
  excerpt: z.string(),
  score: z.number(),
  sensitive: z.boolean(),
  obsidianUri: z.string()
});
export type MemorySource = z.infer<typeof memorySourceSchema>;

export const contextBundleSchema = z.object({
  query: z.string(),
  sources: z.array(memorySourceSchema).max(6),
  omittedSensitiveCount: z.number().int().nonnegative(),
  totalCharacters: z.number().int().nonnegative()
});
export type ContextBundle = z.infer<typeof contextBundleSchema>;

export const skillIdSchema = z.enum([
  "vault.search",
  "memory.capture",
  "morning.brief",
  "day.plan",
  "day.close",
  "system.openApp",
  "computer.assist",
  "codex.task"
]);
export type SkillId = z.infer<typeof skillIdSchema>;

export const skillDefinitionSchema = z.object({
  id: skillIdSchema,
  title: z.string(),
  description: z.string(),
  risk: z.enum(["safe", "confirm", "restricted"]),
  requiredPermissions: z.array(
    z.enum([
      "memory.read",
      "memory.write",
      "files.read",
      "files.write",
      "screen.capture",
      "computer.openApp",
      "computer.interact",
      "clipboard.read",
      "clipboard.write",
      "network.search",
      "network.fetch",
      "external.send",
      "destructive.delete"
    ])
  )
});
export type SkillDefinition = z.infer<typeof skillDefinitionSchema>;

export const skillRunSchema = z.object({
  id: z.string(),
  skillId: skillIdSchema,
  title: z.string(),
  status: z.enum(["queued", "running", "waitingForPermission", "completed", "failed", "cancelled"]),
  steps: z.array(
    z.object({ label: z.string(), status: z.enum(["pending", "running", "completed", "failed"]) })
  ),
  summary: z.string().optional(),
  startedAt: isoDateSchema,
  completedAt: isoDateSchema.optional()
});
export type SkillRun = z.infer<typeof skillRunSchema>;

export const skillExecutionResultSchema = z.object({
  run: skillRunSchema,
  text: z.string(),
  artifactId: z.string().optional()
});
export type SkillExecutionResult = z.infer<typeof skillExecutionResultSchema>;

export const runSkillInputSchema = z.object({
  skillId: skillIdSchema,
  input: z.record(z.unknown()).default({})
});
export type RunSkillInput = z.infer<typeof runSkillInputSchema>;

export const computerActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("openApp"), appName: z.string(), label: z.string() }),
  z.object({ type: z.literal("openPath"), path: z.string(), label: z.string() }),
  z.object({
    type: z.literal("type"),
    text: z.string(),
    label: z.string(),
    sensitive: z.boolean()
  }),
  z.object({
    type: z.literal("pressKey"),
    key: z.string(),
    modifiers: z.array(z.string()),
    label: z.string()
  })
]);
export type ComputerAction = z.infer<typeof computerActionSchema>;

export const computerActionPlanSchema = z.object({
  id: z.string(),
  goal: z.string(),
  status: z.enum(["draft", "waitingForPermission", "running", "completed", "failed", "cancelled"]),
  actions: z.array(computerActionSchema),
  requiresScreenShare: z.boolean(),
  createdAt: isoDateSchema
});
export type ComputerActionPlan = z.infer<typeof computerActionPlanSchema>;

export const macPermissionStatusSchema = z.object({
  microphone: z.enum(["not-determined", "granted", "denied", "restricted", "unknown"]),
  screen: z.enum(["not-determined", "granted", "denied", "restricted", "unknown"]),
  accessibility: z.boolean(),
  calendar: z.enum(["unknown", "available", "denied"]),
  automation: z.enum(["unknown", "available", "denied"])
});
export type MacPermissionStatus = z.infer<typeof macPermissionStatusSchema>;
export const macPermissionRequestSchema = z.object({
  kind: z.enum(["microphone", "accessibility", "screen", "calendar", "automation"])
});
export type MacPermissionKind = z.infer<typeof macPermissionRequestSchema>["kind"];

export const computerInspectionSchema = z.object({
  screenshotDataUrl: z.string().optional(),
  accessibilitySummary: z.string(),
  ocrText: z.string(),
  capturedAt: isoDateSchema
});
export type ComputerInspection = z.infer<typeof computerInspectionSchema>;

export const computerCloudAnalysisSchema = z.object({
  text: z.string(),
  analyzedAt: isoDateSchema
});
export type ComputerCloudAnalysis = z.infer<typeof computerCloudAnalysisSchema>;

export const analyzeComputerInspectionInputSchema = z.object({
  approved: z.literal(true),
  question: z.string().min(1).max(2000)
});

export const createComputerPlanInputSchema = z.object({ goal: z.string().min(1).max(1000) });
export const executeComputerPlanInputSchema = z.object({
  planId: z.string(),
  approved: z.boolean()
});

export const codexTaskSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  prompt: z.string(),
  phase: z.enum([
    "planning",
    "waitingForApproval",
    "implementing",
    "completed",
    "failed",
    "cancelled"
  ]),
  plan: z.string().optional(),
  output: z.string().optional(),
  startedAt: isoDateSchema,
  completedAt: isoDateSchema.optional()
});
export type CodexTask = z.infer<typeof codexTaskSchema>;

export const createCodexTaskInputSchema = z.object({
  workspace: z.string().min(1),
  prompt: z.string().min(1).max(12000)
});
export const approveCodexTaskInputSchema = z.object({ taskId: z.string(), approved: z.boolean() });

export const calendarEventSchema = z.object({
  id: z.string(),
  title: z.string(),
  calendar: z.string(),
  startAt: isoDateSchema,
  endAt: isoDateSchema,
  allDay: z.boolean()
});
export type CalendarEvent = z.infer<typeof calendarEventSchema>;

export const permissionScopeSchema = z.enum([
  "memory.read",
  "memory.write",
  "files.read",
  "files.write",
  "screen.capture",
  "computer.openApp",
  "computer.interact",
  "clipboard.read",
  "clipboard.write",
  "network.search",
  "network.fetch",
  "external.send",
  "destructive.delete"
]);
export type PermissionScope = z.infer<typeof permissionScopeSchema>;

export const permissionRecordSchema = z.object({
  id: z.string(),
  scope: permissionScopeSchema,
  level: z.enum(["denied", "askEveryTime", "allowForSession", "alwaysAllow"]),
  reason: z.string().optional(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema
});
export type PermissionRecord = z.infer<typeof permissionRecordSchema>;

export const permissionResponseInputSchema = z.object({
  requestId: z.string(),
  decision: z.enum(["allowOnce", "allowForSession", "deny"]),
  note: z.string().optional()
});
export type PermissionResponseInput = z.infer<typeof permissionResponseInputSchema>;

export const toolRiskSchema = z.enum(["safe", "confirm", "restricted"]);
export type ToolRisk = z.infer<typeof toolRiskSchema>;

export const toolDefinitionPublicSchema = z.object({
  name: z.string(),
  version: z.string(),
  description: z.string(),
  risk: toolRiskSchema,
  requiredCapabilities: z.array(z.string()).optional()
});
export type ToolDefinition = z.infer<typeof toolDefinitionPublicSchema>;

export const activityRecordSchema = z.object({
  id: z.string(),
  category: z.enum([
    "ai",
    "tool",
    "permission",
    "memory",
    "file",
    "web",
    "image",
    "computer",
    "system"
  ]),
  action: z.string(),
  status: z.enum(["pending", "running", "completed", "failed", "cancelled"]),
  summary: z.string(),
  startedAt: isoDateSchema,
  completedAt: isoDateSchema.optional(),
  conversationId: z.string().optional(),
  toolExecutionId: z.string().optional(),
  metadata: z.record(z.unknown()).optional()
});
export type ActivityRecord = z.infer<typeof activityRecordSchema>;

export const appErrorCodeSchema = z.enum([
  "PROVIDER_NOT_CONFIGURED",
  "PROVIDER_AUTH_FAILED",
  "NETWORK_UNAVAILABLE",
  "RATE_LIMITED",
  "VOICE_CONNECTION_FAILED",
  "MEMORY_VAULT_UNAVAILABLE",
  "MEMORY_INDEX_FAILED",
  "PERMISSION_DENIED",
  "PLATFORM_UNSUPPORTED",
  "TOOL_VALIDATION_FAILED",
  "TOOL_EXECUTION_FAILED",
  "FILE_ACCESS_FAILED",
  "DATABASE_FAILED",
  "UNKNOWN"
]);
export type AppErrorCode = z.infer<typeof appErrorCodeSchema>;

export class ZaruError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly diagnostics?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ZaruError";
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

/** Night shift (Jarvis): one line of Night Queue.md in the Vault. */
export interface NightQueueItem {
  text: string;
  status: "pending" | "done" | "failed";
}

export interface NightTaskResult {
  task: string;
  status: "done" | "failed";
  /** One-line outcome, read aloud in the morning brief. */
  summary: string;
  /** Vault path of the report, relative to the managed folder. */
  report: string;
  costUsd?: number;
  turns?: number;
  durationMs: number;
}

export interface NightRun {
  day: string;
  startedAt: string;
  finishedAt: string;
  results: NightTaskResult[];
  skipped: number;
  totalCostUsd: number;
}

export interface NightStatus {
  queue: NightQueueItem[];
  lastRun?: NightRun;
  scheduled: boolean;
  hour: number;
  running: boolean;
}

/** Agents (Jarvis): an agent is a folder with AGENT.md in the Vault. */
export interface AgentSummary {
  slug: string;
  name: string;
  description: string;
  kind: "research" | "code";
  model: string;
  tools: string[];
  workspace?: string;
  enabled: boolean;
  /** Skill library refs loaded for every run of this agent. */
  skills: string[];
  /** Vault path of AGENT.md, relative to the Vault root. */
  path: string;
}

export interface AgentRunRecord {
  id: string;
  slug: string;
  agentName: string;
  task: string;
  status: "running" | "done" | "failed";
  summary: string;
  /** Vault path of the run report, relative to the managed folder. */
  report?: string;
  /** Code agents: the review branch and its diff summary. */
  branch?: string;
  diffStat?: string;
  /** Which model wrote the result and which reviewed it (code agents). */
  writer?: string;
  reviewer?: string;
  /** Reviewer verdict, first line: "APPROVE" or "CHANGES: …". */
  review?: string;
  /** Skills that were loaded for this run. */
  skills?: string[];
  /** Code agents: the project the branch belongs to and the worktree it was built in. */
  repo?: string;
  worktree?: string;
  /** The user's decision on the branch in Mission Control. */
  decision?: "approved" | "rejected";
  costUsd?: number;
  turns?: number;
  startedAt: string;
  finishedAt?: string;
}

/** Engines (Claude Code, Codex, Cursor, Gemini) and model routing, for the Settings screen. */
export interface EngineStatusInfo {
  id: string;
  label: string;
  installed: boolean;
  signedIn: boolean;
  binary?: string;
  detail: string;
  setupHint?: string;
}

export interface RoutingInfo {
  policy: Record<string, string[]>;
  models: Array<{ id: string; label: string; engine: string; tier: string; billing: string }>;
  /** Vault path of Routing.md. */
  file?: string;
}

export interface RoutePreview {
  kind: string;
  complexity: number;
  model: { id: string; label: string; engine: string };
  fallbacks: Array<{ id: string; label: string }>;
  skipped: string[];
  reason: string;
}

/** Content pipeline (Strategist / Creator) status for the Content screen. */
export interface ContentStatus {
  channels: Array<{ slug: string; name: string; kind: string; niche: string }>;
  inbox: Array<{ source: string; note: string; status: string }>;
  /** Vault paths of draft folders in Content/Review, newest first. */
  review: string[];
  busy?: string;
  /** yt-dlp installed (links can be downloaded); otherwise drop video files into Content/Inbox. */
  downloader: boolean;
  /** Carousel style skills (zaru/<name>) the Creator can follow. */
  styles?: string[];
}

// ---- Mission Control ------------------------------------------------------

export type ApprovalKind = "draft" | "agentBranch" | "codexTask" | "computerPlan";

/** Something waiting for the user's yes/no: nothing is published, merged or executed without it. */
export interface ApprovalItem {
  /** Draft: Vault path of its folder; agentBranch: run id; codexTask / computerPlan: their ids. */
  id: string;
  kind: ApprovalKind;
  title: string;
  detail: string;
  createdAt?: string;
  approveLabel: string;
  rejectLabel: string;
}

export interface ContentDraftInfo {
  /** Vault path of the draft folder, relative to the managed folder. */
  path: string;
  title: string;
  status: string;
  format?: string;
  date?: string;
}

export interface TodayDeadline {
  id: string;
  due: string;
  days: number;
  label: string;
  text: string;
  from: string;
  path?: string;
  manual?: boolean;
  quietDays?: number;
}

export interface CleanupItemView {
  id: string;
  kind: "duplicate" | "empty" | "task" | "stale";
  path: string;
  title: string;
  detail: string;
  keep?: string;
  line?: string;
  slug?: string;
}

export interface CleanupReportView {
  generatedAt: string;
  items: CleanupItemView[];
  scanned: number;
}

export interface StudySubjectView {
  name: string;
  path: string;
  topics: number;
  filled: number;
  cards: number;
  due: number;
  fresh: number;
  next?: { title: string; date: string; path: string };
  schedule?: string;
}

export interface StudyTopicView {
  path: string;
  subject: string;
  number?: number;
  title: string;
  date?: string;
  kind?: string;
  filled: boolean;
  words: number;
  cards: number;
  due: number;
  fresh: number;
}

export interface StudyCardView {
  id: string;
  question: string;
  answer: string;
  source: "card" | "term";
  topic: string;
  path: string;
  subject: string;
  /** Next review, readable («через 3 дн.», «новая»). */
  status: string;
  /** What each grade would mean: «10 мин», «1 дн.», … */
  preview: [string, string, string, string];
}

export interface StudyOverviewView {
  folder: string;
  exists: boolean;
  subjects: StudySubjectView[];
  due: number;
  fresh: number;
}

export interface StudySubjectDetail {
  name: string;
  overview: string;
  requirements: string;
  topics: StudyTopicView[];
  cards: StudyCardView[];
}

export interface StudyTopicDetail {
  topic: StudyTopicView;
  markdown: string;
  cards: StudyCardView[];
}

export interface StudyQuizQuestion {
  cardId: string;
  question: string;
  options: string[];
  correct: number;
  topic: string;
}

export interface CleanupResultView {
  report?: CleanupReportView;
  message: string;
  /** The last click can be taken back. */
  canUndo?: boolean;
}

export interface CleanupPreviewView {
  path: string;
  text: string;
  keep?: string;
  keepText?: string;
  /** The two notes are still exactly the same (headings, text, links, pictures). */
  same: boolean;
}

export type CleanupAction = "trash" | "tick" | "pause" | "dismiss";

/** The «Сегодня» screen: one look at the day. */
export interface TodaySnapshot {
  generatedAt: string;
  /** «пятница, 12 декабря». */
  dateLabel: string;
  events: CalendarEvent[];
  calendarError?: string;
  reminders: Array<{ id: string; text: string; at: string; when: string; ringing: boolean }>;
  deadlines: TodayDeadline[];
  night: { queued: number; items: string[]; lastRun?: { day: string; done: number; failed: number } };
  approvals: number;
  /** Projects touched in the last week. */
  projects: Array<{ slug: string; name: string; statusLabel: string; summary: string; updated: string; path: string }>;
  radarEnabled: boolean;
  /** Applications that need the user now (none when there are no applications). */
  career?: CareerDigest;
}

export interface CareerDigest {
  /** Prepared, waiting for the user to check and send. */
  ready: Array<{ id: string; title: string; org: string; deadline?: string }>;
  /** Not sent yet, deadline within three weeks (or passed in the last 3 days). */
  due: Array<{ id: string; title: string; org: string; deadline: string; days: number }>;
  /** Sent with an open follow-up task that is due within two days. */
  followUps: Array<{ id: string; title: string; org: string; days: number }>;
  preparing: number;
  interviews: number;
  /** Scan finds without an application. */
  newFinds: number;
}

export interface MissionSnapshot {
  generatedAt: string;
  approvals: ApprovalItem[];
  agents: { total: number; running: AgentRunRecord[]; recent: AgentRunRecord[] };
  engines: EngineStatusInfo[];
  night: {
    queue: NightQueueItem[];
    running: boolean;
    scheduled: boolean;
    hour: number;
    lastRun?: { day: string; done: number; failed: number; totalCostUsd: number };
  };
  content: {
    busy?: string;
    inboxPending: number;
    channels: number;
    drafts: ContentDraftInfo[];
  };
  activity: ActivityRecord[];
}

// ---- Career: applications («отклики») -------------------------------------------------

export type ApplicationStatus = "found" | "preparing" | "ready" | "sent" | "interview" | "rejected" | "offer";
export type ApplicationTrack = "work" | "research";

export interface ApplicationView {
  /** Folder name in «Карьера/Отклики». */
  id: string;
  title: string;
  org: string;
  url?: string;
  track: ApplicationTrack;
  status: ApplicationStatus;
  /** YYYY-MM-DD. */
  deadline?: string;
  updated: string;
  preparing: boolean;
  error?: string;
  summary?: string;
  /** Which of the user's CV PDFs it is closest to. */
  baseCv?: string;
  tasks: Array<{ text: string; done: boolean }>;
  /** Files in the folder, vault-relative inside the managed folder. */
  files: Array<{ name: string; rel: string }>;
}

export interface ApplicationDetail extends ApplicationView {
  folderRel: string;
  research: string;
  notes: string;
  cv: string;
  letter: string;
  message: string;
  answers: string;
  attach: string;
}

/** A find from a weekly scan that has no application yet. */
export interface CareerCandidate {
  key: string;
  title: string;
  org: string;
  track: ApplicationTrack;
  url?: string;
  /** As written in the scan («15 января 2027», «не указан»). */
  deadline?: string;
  why?: string;
  /** The scan note it came from. */
  from: string;
}

export interface CareerOverview {
  applications: ApplicationView[];
  candidates: CareerCandidate[];
  scanning: boolean;
  lastScan?: string;
  scanEnabled: boolean;
}

export interface NewApplicationInput {
  title: string;
  org: string;
  url?: string;
  track: ApplicationTrack;
  notes?: string;
  deadline?: string;
}

