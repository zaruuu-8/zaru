import type {
  ActivityRecord,
  AppSettings,
  ArtifactRecord,
  Conversation,
  PermissionRecord
} from "@zaru/shared";

export const migrations = [
  {
    version: 1,
    name: "initial_core_tables",
    sql: `
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        provider TEXT,
        model TEXT,
        summary_json TEXT
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL,
        metadata_json TEXT
      );
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        parent_version_id TEXT,
        source_message_id TEXT
      );
      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        conversation_id TEXT,
        tool_execution_id TEXT,
        metadata_json TEXT
      );
      CREATE TABLE IF NOT EXISTS permission_rules (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        level TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memory_index (
        document_id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        markdown TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_index_fts USING fts5(title, markdown, content='memory_index', content_rowid='rowid');
    `
  }
] as const;

export interface ZaruRepository {
  getSettings(): Promise<AppSettings>;
  updateSettings(input: Partial<AppSettings>): Promise<AppSettings>;
  listConversations(): Promise<Conversation[]>;
  saveConversation(conversation: Conversation): Promise<void>;
  getConversation(id: string): Promise<Conversation | undefined>;
  deleteConversation(id: string): Promise<void>;
  listArtifacts(): Promise<ArtifactRecord[]>;
  saveArtifact(artifact: ArtifactRecord): Promise<void>;
  getArtifact(id: string): Promise<ArtifactRecord | undefined>;
  listActivities(): Promise<ActivityRecord[]>;
  saveActivity(activity: ActivityRecord): Promise<void>;
  listPermissions(): Promise<PermissionRecord[]>;
  savePermission(permission: PermissionRecord): Promise<void>;
}

export function redactSensitive(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(/(sk-|api[_-]?key|token|password)[A-Za-z0-9_\-:.]*/gi, "[redacted]");
  }
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        /secret|token|password|apiKey|authorization/i.test(key)
          ? "[redacted]"
          : redactSensitive(item)
      ])
    );
  }
  return value;
}
