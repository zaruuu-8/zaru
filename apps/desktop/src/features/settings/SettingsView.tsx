import {
  Cpu,
  Network,
  Database,
  FolderOpen,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  TerminalSquare,
  Volume2,
  Command,
  Smartphone
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type {
  AppSettings,
  LocalVoiceStatus,
  MacPermissionStatus,
  PlatformCapabilities,
  VaultConnection,
  VaultBackupInfo
} from "@zaru/shared";
import { zaruApi, type PhoneInfoView } from "../../app/zaruApi";
import { BrainProviderSettings, brainLabel } from "./BrainProviderSettings";
import { GreetingSettings } from "./GreetingSettings";
import { EnginesSettings } from "./EnginesSettings";
import { TelegramSettings } from "./TelegramSettings";

export function SettingsView(props: {
  settings: AppSettings;
  capabilities: PlatformCapabilities;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
}) {
  const [vault, setVault] = useState<VaultConnection>();
  const [chatgptNote, setChatgptNote] = useState<string>();
  const [sessionsNote, setSessionsNote] = useState<string>();
  const [voice, setVoice] = useState<LocalVoiceStatus>();
  const [permissions, setPermissions] = useState<MacPermissionStatus>();
  const [busy, setBusy] = useState<string>();

  useEffect(() => {
    void Promise.all([
      zaruApi.vault.status(),
      zaruApi.voice.status(),
      zaruApi.mac.permissions()
    ]).then(([nextVault, nextVoice, nextPermissions]) => {
      setVault(nextVault);
      setVoice(nextVoice);
      setPermissions(nextPermissions);
    });
  }, []);

  async function runBusy<T>(label: string, action: () => Promise<T>, complete: (value: T) => void) {
    setBusy(label);
    try {
      complete(await action());
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="content-view settings-view">
      <header>
        <p className="eyebrow">Settings</p>
        <h1>System configuration</h1>
        <p className="muted">
          Every source, voice feature and computer capability remains visible and reversible.
        </p>
      </header>
      <div className="settings-grid">
        <SettingsGroup title="Phone & Siri" icon={<Smartphone size={17} />}>
          <PhoneSettings
            enabled={props.settings.phoneAccess}
            keepAwake={props.settings.phoneKeepAwake}
            onUpdate={(input) => void props.onUpdate(input)}
          />
        </SettingsGroup>
        <SettingsGroup title="Quick bar" icon={<Command size={17} />}>
          <QuickBarSettings />
        </SettingsGroup>
        <SettingsGroup title="Engines & routing" icon={<Network size={17} />}>
          <EnginesSettings settings={props.settings} onUpdate={props.onUpdate} />
        </SettingsGroup>
        <SettingsGroup title="Telegram" icon={<Send size={17} />}>
          <TelegramSettings settings={props.settings} onUpdate={props.onUpdate} />
        </SettingsGroup>
        <SettingsGroup title="Runtime" icon={<Cpu size={17} />}>
          <p>
            Platform:{" "}
            {props.capabilities.isMacOS ? "macOS native bridge" : "browser compatibility mode"}
          </p>
          <label>
            <input
              type="checkbox"
              checked={props.settings.demoMode}
              onChange={(event) => void props.onUpdate({ demoMode: event.target.checked })}
            />{" "}
            Demo mode
          </label>
          <p>Active brain: {brainLabel(props.settings)}</p>
          <BrainProviderSettings settings={props.settings} onUpdate={props.onUpdate} />
          <label>
            <input
              type="checkbox"
              checked={props.settings.reducedMotion}
              onChange={(event) => void props.onUpdate({ reducedMotion: event.target.checked })}
            />{" "}
            Reduced motion
          </label>
          <label>
            <input
              type="checkbox"
              checked={props.settings.artifactPanelOpen}
              onChange={(event) => void props.onUpdate({ artifactPanelOpen: event.target.checked })}
            />{" "}
            Artifact panel open
          </label>
          <label>
            <input
              type="checkbox"
              checked={props.settings.launchAtLogin}
              onChange={(event) => void props.onUpdate({ launchAtLogin: event.target.checked })}
            />{" "}
            Launch at login
          </label>
        </SettingsGroup>
        <SettingsGroup title="Brain" icon={<Database size={17} />}>
          <p className="status-line">
            <span className={`signal-dot ${vault?.status === "ready" ? "" : "warning"}`} />{" "}
            {vault?.status ?? "loading"} · {vault?.indexedCount ?? 0} notes indexed
          </p>
          <p className="path-value">
            {vault?.rootPath ?? props.settings.brainVaultPath ?? "Default local Brain"}
          </p>
          <div className="button-row">
            <button onClick={() => void runBusy("vault", zaruApi.vault.select, setVault)}>
              <FolderOpen size={15} /> Connect Vault
            </button>
            <button
              onClick={() => void runBusy("vault", zaruApi.vault.reindex, setVault)}
              disabled={busy === "vault"}
            >
              <RefreshCw size={15} /> Reindex
            </button>
            <button onClick={() => void runBusy("vault", zaruApi.vault.disconnect, setVault)}>
              Disconnect
            </button>
          </div>
          <p>
            Automatic writes:{" "}
            {props.settings.brainAccessMode === "isolatedWrite"
              ? `${props.settings.brainManagedFolder}/ only`
              : "disabled"}
          </p>
          <select
            value={props.settings.memoryMode}
            onChange={(event) =>
              void props.onUpdate({ memoryMode: event.target.value as AppSettings["memoryMode"] })
            }
          >
            <option value="ask">Ask before saving every memory</option>
            <option value="autoLowRisk">Automatically save low-risk facts</option>
            <option value="never">Never save automatically</option>
          </select>
          <label className="check-row">
            <input
              type="checkbox"
              checked={props.settings.autoMemory}
              onChange={(event) => void props.onUpdate({ autoMemory: event.target.checked })}
            />
            <span>
              Auto-memory: once a day keep what I said in chat and Telegram, even without «запомни»
              <small className="muted">
                Goes to {props.settings.brainManagedFolder}/Автопамять and project cards; personal things wait for
                «сохрани из автопамяти N». Passwords and codes are never kept. One model call a day.
              </small>
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={props.settings.chatgptWatchDownloads}
              onChange={(event) => void props.onUpdate({ chatgptWatchDownloads: event.target.checked })}
            />
            <span>
              Import ChatGPT exports from Downloads
              <small className="muted">
                ChatGPT → Settings → Data controls → Export data, then download the zip: every chat becomes a note in{" "}
                {props.settings.brainManagedFolder}/ChatGPT, recent ones are summarised into project cards.
              </small>
            </span>
          </label>
          <button onClick={() => void zaruApi.projects.importChatgpt().then((result) => setChatgptNote(result.message))}>
            Import ChatGPT export…
          </button>
          {chatgptNote && <p className="muted">{chatgptNote}</p>}
          <label className="check-row">
            <input
              type="checkbox"
              checked={props.settings.aiSessionsSync}
              onChange={(event) => void props.onUpdate({ aiSessionsSync: event.target.checked })}
            />
            <span>
              Keep Claude Code and Codex history in the Vault
              <small className="muted">
                Every session becomes a note in {props.settings.brainManagedFolder}/Claude Code and /Codex; what matters
                goes to project cards, what they remember about you to Обо мне. New sessions every 3 hours.
              </small>
            </span>
          </label>
          <button
            disabled={sessionsNote === "…"}
            onClick={() => {
              setSessionsNote("…");
              void zaruApi.projects.importAiSessions().then((result) => setSessionsNote(result.message));
            }}
          >
            {sessionsNote === "…" ? "Importing Claude & Codex…" : "Import Claude Code & Codex now"}
          </button>
          {sessionsNote && sessionsNote !== "…" && <p className="muted pre-line">{sessionsNote}</p>}
          <label className="check-row">
            <input
              type="checkbox"
              checked={props.settings.deadlineRadar}
              onChange={(event) => void props.onUpdate({ deadlineRadar: event.target.checked })}
            />
            <span>
              Радар дедлайнов: каждое утро предупреждать о сроках на 3 дня вперёд
              <small className="muted">
                Ищет «до 20 декабря», «дедлайн 15.01» в карточках проектов и свежих заметках (кроме journal, CRM, finance) и в
                дедлайнах, которые ты назвал сам. Одно напоминание в день после 9:00 — голосом и в Telegram.
              </small>
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={props.settings.weeklyCleanup}
              onChange={(event) => void props.onUpdate({ weeklyCleanup: event.target.checked })}
            />
            <span>
              Уборка по воскресеньям
              <small className="muted">
                Дубли, пустые заметки, задачи без движения месяц, проекты «в работе» без изменений. Список на «Сегодня» → Уборка;
                удаляется только по твоему клику и только в корзину хранилища (.trash).
              </small>
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={props.settings.opportunityScan}
              onChange={(event) => void props.onUpdate({ opportunityScan: event.target.checked })}
            />
            <span>
              Поиск возможностей по понедельникам
              <small className="muted">
                Claude ищет в интернете вакансии, фриланс и research-стажировки по заметке «Карьера/Критерии поиска», перепроверяет
                трекеры и пишет находки в «Карьера/Сканы». Итог — напоминанием. Никуда не подаёт и не пишет за тебя. Тратит лимит
                подписки Claude (один длинный запуск в неделю). Вручную: «найди возможности».
              </small>
            </span>
          </label>
          <label className="field-row">
            <span>Папка учёбы в хранилище</span>
            <input
              defaultValue={props.settings.studyFolder}
              onBlur={(event) => {
                const value = event.target.value.trim();
                if (value && value !== props.settings.studyFolder) void props.onUpdate({ studyFolder: value });
              }}
            />
          </label>
          <VaultBackupSettings
            enabled={props.settings.vaultBackup}
            onToggle={(value) => void props.onUpdate({ vaultBackup: value })}
          />
          <select
            value={props.settings.sensitiveContextPolicy}
            onChange={(event) =>
              void props.onUpdate({
                sensitiveContextPolicy: event.target.value as AppSettings["sensitiveContextPolicy"]
              })
            }
          >
            <option value="ask">Ask before sharing journal, CRM or finance context</option>
            <option value="always">Allow sensitive context</option>
            <option value="localOnly">Never send sensitive context</option>
          </select>
        </SettingsGroup>
        <SettingsGroup title="Voice" icon={<Mic size={17} />}>
          <select
            value={props.settings.voiceMode}
            onChange={(event) =>
              void props.onUpdate({ voiceMode: event.target.value as AppSettings["voiceMode"] })
            }
          >
            <option value="pushToTalk">Push to talk</option>
            <option value="tapToToggle">Tap to start/stop</option>
            <option value="voiceActivity">Voice activity</option>
          </select>
          <select
            value={props.settings.sttProvider}
            onChange={(event) =>
              void props.onUpdate({ sttProvider: event.target.value as AppSettings["sttProvider"] })
            }
          >
            <option value="local">Local Whisper first</option>
            <option value="openai">OpenAI transcription</option>
          </select>
          <label>
            Speech recognition{" "}
            <select
              value={props.settings.sttModel}
              onChange={(event) =>
                void props.onUpdate({ sttModel: event.target.value as AppSettings["sttModel"] })
              }
            >
              <option value="turbo">Whisper large-v3-turbo (accurate)</option>
              <option value="small">Whisper small (lighter)</option>
            </select>
          </label>
          <label>
            Words to recognise{" "}
            <textarea
              rows={2}
              defaultValue={props.settings.sttVocabulary}
              onBlur={(event) => void props.onUpdate({ sttVocabulary: event.target.value.slice(0, 400) })}
              aria-label="Names and terms the speech recognizer should expect"
            />
          </label>
          <p>
            {voice?.binaryInstalled ? "whisper.cpp ready" : "whisper.cpp not installed"} ·{" "}
            {voice?.modelInstalled ? `${voice.modelName} ready` : "model not installed"}
          </p>
          <button
            onClick={() => void runBusy("model", zaruApi.voice.installModel, setVoice)}
            disabled={busy === "model" || voice?.modelInstalled}
          >
            <RefreshCw size={15} />{" "}
            {busy === "model"
              ? "Installing model..."
              : voice?.modelInstalled
                ? "Model installed"
                : "Install Whisper turbo + VAD"}
          </button>
          <label>
            <input
              type="checkbox"
              checked={props.settings.cloudVoiceFallback}
              onChange={(event) =>
                void props.onUpdate({ cloudVoiceFallback: event.target.checked })
              }
            />{" "}
            OpenAI fallback (metered, off by default)
          </label>
          <label>
            <input
              type="checkbox"
              checked={props.settings.wakeWordEnabled}
              onChange={(event) => void props.onUpdate({ wakeWordEnabled: event.target.checked })}
            />{" "}
            “Hey Jarvis” / «Джарвис» wake word
          </label>
          <label className="slider-row">
            Speech rate{" "}
            <input
              type="range"
              min="0.7"
              max="1.4"
              step="0.05"
              value={props.settings.speechRate}
              onChange={(event) => void props.onUpdate({ speechRate: Number(event.target.value) })}
            />
          </label>
          <p>Global push-to-talk: ⌘⇧Space. Audio is deleted immediately after transcription.</p>
          <GreetingSettings settings={props.settings} onUpdate={props.onUpdate} />
          <button
            className="icon-button"
            onClick={() =>
              void zaruApi.speech.say(
                "Все системы в норме. Zaru готов к работе. All systems online, sir."
              )
            }
          >
            <Volume2 size={15} /> Test spoken response
          </button>
        </SettingsGroup>
        <SettingsGroup title="Computer Assistance" icon={<ShieldCheck size={17} />}>
          <label>
            <input
              type="checkbox"
              checked={props.settings.computerAssistanceEnabled}
              onChange={(event) =>
                void props.onUpdate({ computerAssistanceEnabled: event.target.checked })
              }
            />
            Enable controlled assistance
          </label>
          <p>
            <ShieldCheck size={15} /> Microphone: {permissions?.microphone ?? "unknown"}
          </p>
          <p>Screen recording: {permissions?.screen ?? "unknown"}</p>
          <p>Accessibility: {permissions?.accessibility ? "granted" : "not granted"}</p>
          <p>Calendar: {permissions?.calendar ?? "unknown"}</p>
          <p>Automation: {permissions?.automation ?? "unknown"}</p>
          <div className="button-row">
            <button
              onClick={() =>
                void runBusy(
                  "permission",
                  () => zaruApi.mac.requestPermission("microphone"),
                  setPermissions
                )
              }
            >
              Request microphone
            </button>
            <button
              onClick={() =>
                void runBusy(
                  "permission",
                  () => zaruApi.mac.requestPermission("accessibility"),
                  setPermissions
                )
              }
            >
              Request accessibility
            </button>
            <button
              onClick={() =>
                void runBusy(
                  "permission",
                  () => zaruApi.mac.requestPermission("screen"),
                  setPermissions
                )
              }
            >
              Request screen recording
            </button>
            <button
              onClick={() =>
                void runBusy(
                  "permission",
                  () => zaruApi.mac.requestPermission("calendar"),
                  setPermissions
                )
              }
            >
              Open Calendar privacy
            </button>
            <button
              onClick={() =>
                void runBusy(
                  "permission",
                  () => zaruApi.mac.requestPermission("automation"),
                  setPermissions
                )
              }
            >
              Request Automation
            </button>
          </div>
        </SettingsGroup>
        <SettingsGroup title="Codex" icon={<TerminalSquare size={17} />}>
          <p>Detected local Codex CLI. Every task starts with a read-only plan.</p>
          <button
            onClick={() =>
              void runBusy(
                "codex-root",
                zaruApi.codex.addRoot,
                (next) => void props.onUpdate({ codexRoots: next.codexRoots })
              )
            }
          >
            <FolderOpen size={15} /> Approve workspace
          </button>
          <div className="root-list">
            {props.settings.codexRoots.map((root) => (
              <code key={root}>{root}</code>
            ))}
          </div>
        </SettingsGroup>
        <SettingsGroup title="Interface intensity" icon={<SlidersHorizontal size={17} />}>
          <label className="slider-row">
            Core glow{" "}
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={props.settings.glowIntensity}
              onChange={(event) =>
                void props.onUpdate({ glowIntensity: Number(event.target.value) })
              }
            />
          </label>
          <label className="slider-row">
            Animation{" "}
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={props.settings.animationIntensity}
              onChange={(event) =>
                void props.onUpdate({ animationIntensity: Number(event.target.value) })
              }
            />
          </label>
        </SettingsGroup>
      </div>
    </section>
  );
}

function SettingsGroup({
  title,
  icon,
  children
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="settings-group">
      <h2>
        {icon}
        {title}
      </h2>
      {children}
    </article>
  );
}

function backupWhen(iso: string | undefined): string {
  if (!iso) return "ещё не было";
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return iso.length === 10
    ? date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })
    : date.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

function VaultBackupSettings(props: { enabled: boolean; onToggle: (value: boolean) => void }) {
  const [info, setInfo] = useState<VaultBackupInfo>();
  const [note, setNote] = useState<string>();
  const [running, setRunning] = useState(false);

  useEffect(() => {
    void zaruApi.vault.backupStatus().then(setInfo).catch(() => undefined);
  }, [props.enabled]);

  const backupNow = async () => {
    setRunning(true);
    setNote(undefined);
    try {
      const result = await zaruApi.vault.backupNow();
      setInfo(result.info);
      setNote(result.message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="backup-box">
      <label className="check-row">
        <input type="checkbox" checked={props.enabled} onChange={(event) => props.onToggle(event.target.checked)} />
        <span>
          Back up the vault: local history every 6 hours, a zip in iCloud Drive once a day
          <small className="muted">
            Keeps the last 7 days and 4 weeks in iCloud Drive → Zaru Backups. A lost note comes back with «верни
            заметку X из бэкапа». Nothing is read or sent anywhere else.
          </small>
        </span>
      </label>
      {info && (
        <p className="muted backup-status">
          Снимок: {backupWhen(info.lastSnapshot)}
          {info.snapshots ? ` · в истории ${info.snapshots}` : ""} · iCloud: {backupWhen(info.lastCloud)}
          {info.cloudCopies ? ` · копий ${info.cloudCopies}` : ""}
          {!info.cloudAvailable && " · iCloud Drive не включён"}
          {info.lastError && ` · ошибка: ${info.lastError}`}
        </p>
      )}
      <div className="backup-actions">
        <button disabled={running} onClick={() => void backupNow()}>
          {running ? "Backing up…" : "Back up now"}
        </button>
        <button onClick={() => void zaruApi.vault.backupOpen()}>Show backups</button>
      </div>
      {note && <p className="muted">{note}</p>}
    </div>
  );
}

function keyLabel(key: string | undefined): string {
  if (!key) return "не назначено";
  return key
    .replace("CommandOrControl", "⌘")
    .replace("Control", "⌃")
    .replace("Alt", "⌥")
    .replace("Shift", "⇧")
    .replace("Space", "Space")
    .split("+")
    .join("");
}

function QuickBarSettings() {
  const [info, setInfo] = useState<{ quickKey?: string; selectionKey?: string; screenshotKey?: string; accessibility: boolean }>();
  useEffect(() => {
    void zaruApi.quickbar.info().then(setInfo).catch(() => undefined);
  }, []);
  if (!info) return null;
  return (
    <div className="backup-box">
      <p>
        <kbd>{keyLabel(info.quickKey)}</kbd> — спросить Zaru из любого приложения.
        <br />
        <kbd>{keyLabel(info.selectionKey)}</kbd> — то же с выделенным текстом: сохранить, объяснить, перевести, ответить.
        <br />
        <kbd>{keyLabel(info.screenshotKey)}</kbd> — скриншот в память: выдели область (пробел — окно), Zaru прочитает текст на
        этом Mac и сохранит картинку с заметкой во «Входящие».
      </p>
      <p className="muted">
        Если сочетание занято другой программой (например, лаунчером ChatGPT), Zaru берёт следующее свободное. Вопросы и ответы
        остаются в чате «Быстрая панель».
      </p>
      {!info.accessibility && (
        <button
          onClick={() =>
            void zaruApi.mac
              .requestPermission("accessibility")
              .then(() => zaruApi.quickbar.info())
              .then(setInfo)
          }
        >
          Разрешить брать выделенный текст (Универсальный доступ)
        </button>
      )}
    </div>
  );
}

function PhoneSettings(props: {
  enabled: boolean;
  keepAwake: boolean;
  onUpdate: (input: { phoneAccess?: boolean; phoneKeepAwake?: boolean }) => void;
}) {
  const [info, setInfo] = useState<PhoneInfoView>();
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState<string>();

  useEffect(() => {
    // The server starts a moment after the setting is saved.
    const timer = setTimeout(() => void zaruApi.phone.info().then(setInfo).catch(() => undefined), 400);
    return () => clearTimeout(timer);
  }, [props.enabled, props.keepAwake]);

  const copy = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(undefined), 1500);
  };
  const home = info?.endpoints.local ?? info?.endpoints.lan[0];
  const away = info?.endpoints.tailscale[0];
  const url = (base?: string) => (base ? `${base}/ask` : "");

  return (
    <div className="backup-box">
      <label className="check-row">
        <input type="checkbox" checked={props.enabled} onChange={(event) => props.onUpdate({ phoneAccess: event.target.checked })} />
        <span>
          Говорить с Zaru с телефона через Siri
          <small className="muted">
            «Привет, Siri, Zaru» → говоришь → Siri читает ответ. Работает в домашнем Wi-Fi; вне дома — через Tailscale. Нужен
            ключ, его знает только твой телефон. Разговор сохраняется в чате «Телефон · Siri».
          </small>
        </span>
      </label>
      {props.enabled && (
        <label className="check-row">
          <input type="checkbox" checked={props.keepAwake} onChange={(event) => props.onUpdate({ phoneKeepAwake: event.target.checked })} />
          <span>
            Не давать Mac засыпать, пока он на зарядке
            <small className="muted">Спящий Mac не ответит. Экран гаснет как обычно; с закрытой крышкой Mac всё равно уснёт.</small>
          </span>
        </label>
      )}
      {props.enabled && info && (
        <>
          <p className="muted backup-status">
            {info.error
              ? `Не запустилось: ${info.error}`
              : info.running
                ? `Включено${info.awakeNow ? " · Mac не уснёт" : info.keepAwake && info.onBattery ? " · на батарее Mac может уснуть" : ""}`
                : "Запускается…"}
          </p>
          <div className="phone-fields">
            <span>Дома</span>
            <code>{url(home) || "нет сети"}</code>
            {home && <button onClick={() => copy("home", url(home))}>{copied === "home" ? "✓" : "Копировать"}</button>}
            <span>Вне дома</span>
            <code>{away ? url(away) : "Tailscale не установлен"}</code>
            {away ? (
              <button onClick={() => copy("away", url(away))}>{copied === "away" ? "✓" : "Копировать"}</button>
            ) : (
              <span />
            )}
            <span>Ключ</span>
            <code>{showKey ? info.token : "•".repeat(16)}</code>
            <span className="phone-key-actions">
              <button onClick={() => setShowKey(!showKey)}>{showKey ? "Скрыть" : "Показать"}</button>
              <button onClick={() => copy("key", `Bearer ${info.token}`)}>{copied === "key" ? "✓" : "Копировать"}</button>
              <button
                title="Старый ключ перестанет работать — его придётся заменить в команде на телефоне"
                onClick={() => void zaruApi.phone.regenerate().then(setInfo)}
              >
                Новый ключ
              </button>
            </span>
          </div>
          <details className="phone-steps">
            <summary>Как сделать команду Siri (2 минуты)</summary>
            <ol>
              <li>На iPhone открой «Команды» → «+» → назови команду «Zaru» (так её и будешь звать: «Привет, Siri, Zaru»).</li>
              <li>
                Добавь действие <b>«Диктовать текст»</b>.
              </li>
              <li>
                Добавь <b>«Получить содержимое URL»</b>: адрес — из строки «Дома» выше; раскрой «Показать ещё»: Метод{" "}
                <b>POST</b>, Заголовки → <b>Authorization</b> = значение кнопки «Ключ → Копировать» (начинается с «Bearer»), Текст
                запроса → <b>Файл</b> → выбери «Продиктованный текст».
              </li>
              <li>
                Добавь <b>«Произнести текст»</b> (или «Показать результат») → «Содержимое URL».
              </li>
              <li>Скажи «Привет, Siri, Zaru». Первый раз iPhone спросит разрешение на доступ к Mac в локальной сети — разреши.</li>
            </ol>
            <p className="muted">
              Скопированное здесь появится на iPhone через универсальный буфер обмена (тот же Apple ID). Вне дома: установи Tailscale на
              Mac и iPhone под одним аккаунтом и сделай вторую команду с адресом «Вне дома». Mac при первом включении может спросить,
              разрешить ли Zaru AI входящие подключения, — разреши.
            </p>
          </details>
        </>
      )}
    </div>
  );
}
