import { useCallback, useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import {
  Briefcase,
  Check,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  FlaskConical,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Sparkles,
  X
} from "lucide-react";
import type { ApplicationDetail, ApplicationStatus, ApplicationTrack, ApplicationView, CareerCandidate, CareerOverview } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";
import "./career.css";

const STATUS_LABEL: Record<ApplicationStatus, string> = {
  found: "Найдено",
  preparing: "Готовлю",
  ready: "Готово к отправке",
  sent: "Отправлено",
  interview: "Интервью",
  rejected: "Отказ",
  offer: "Оффер"
};

const COLUMNS: Array<{ id: string; label: string; hint: string; statuses: ApplicationStatus[] }> = [
  { id: "found", label: "Найдено", hint: "Из сканов и добавленные вручную", statuses: ["found"] },
  { id: "preparing", label: "Готовлю", hint: "Zaru исследует и пишет", statuses: ["preparing"] },
  { id: "ready", label: "Готово к отправке", hint: "Проверь и отправь сам", statuses: ["ready"] },
  { id: "sent", label: "Отправлено", hint: "Ждём ответа", statuses: ["sent", "interview"] },
  { id: "done", label: "Итог", hint: "Оффер или отказ", statuses: ["offer", "rejected"] }
];

function errorText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function daysLeft(day?: string): number | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((new Date(`${day}T00:00:00`).getTime() - today) / 86_400_000);
}

function DeadlineChip(props: { day?: string | undefined; raw?: string | undefined }) {
  const left = daysLeft(props.day);
  if (left === undefined) {
    if (!props.raw || /не указан|не объявлен/i.test(props.raw)) return null;
    // «20 января 2027 (приём откроется 20 декабря 2026)»: the date on the chip, the rest on hover.
    const short = props.raw.replace(/\s*\(.*\)\s*$/, "").trim() || props.raw;
    return (
      <span className="career-chip deadline" title={props.raw}>
        до {short}
      </span>
    );
  }
  const label = new Date(`${props.day}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  const tone = left < 0 ? "past" : left <= 7 ? "hot" : left <= 21 ? "warm" : "";
  const when = left < 0 ? "прошёл" : left === 0 ? "сегодня" : left === 1 ? "завтра" : `${left} дн.`;
  return <span className={`career-chip deadline ${tone}`}>до {label} · {when}</span>;
}

function TrackChip(props: { track: ApplicationTrack }) {
  return (
    <span className={`career-chip track-${props.track}`}>
      {props.track === "research" ? <FlaskConical size={11} /> : <Briefcase size={11} />}
      {props.track === "research" ? "Research" : "Работа"}
    </span>
  );
}

export function CareerView(props: { onEnableScan: () => void }) {
  const [overview, setOverview] = useState<CareerOverview>();
  const [openId, setOpenId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [busyKey, setBusyKey] = useState<string>();

  const load = useCallback(async () => {
    try {
      setOverview(await zaruApi.career.overview());
      setError(undefined);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const busy = Boolean(overview?.scanning || overview?.applications.some((item) => item.preparing));
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void load(), 6000);
    return () => window.clearInterval(timer);
  }, [busy, load]);

  const prepareCandidate = async (candidate: CareerCandidate) => {
    setBusyKey(candidate.key);
    try {
      const detail = await zaruApi.career.fromCandidate(candidate.key);
      setNote(`Готовлю отклик «${detail.title}»: исследую, подстраиваю CV и пишу письмо. Обычно 5–15 минут, итог придёт напоминанием.`);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusyKey(undefined);
    }
  };

  const scan = async () => {
    try {
      setNote(await zaruApi.career.scan());
      await load();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const columns = useMemo(
    () =>
      COLUMNS.map((column) => ({
        ...column,
        items: (overview?.applications ?? []).filter((item) => column.statuses.includes(item.status))
      })),
    [overview]
  );
  const total = overview?.applications.length ?? 0;
  const ready = overview?.applications.filter((item) => item.status === "ready").length ?? 0;
  const soon = overview?.applications.filter((item) => {
    const left = daysLeft(item.deadline);
    return left !== undefined && left >= 0 && left <= 14 && !["sent", "interview", "rejected", "offer"].includes(item.status);
  }).length ?? 0;

  return (
    <section className="career-view">
      <header className="career-header">
        <div>
          <span className="career-eyebrow">
            <Briefcase size={14} /> Карьера
          </span>
          <h1>Отклики и возможности</h1>
          <p className="muted">Zaru исследует вакансию, подстраивает CV, пишет письмо и ведёт чек-лист. Отправляешь всегда ты.</p>
        </div>
        <div className="career-actions">
          <button type="button" onClick={() => void scan()} disabled={overview?.scanning}>
            {overview?.scanning ? <Loader2 size={15} className="spin" /> : <Radar size={15} />}
            {overview?.scanning ? "Ищу…" : "Найти новые"}
          </button>
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            <Plus size={15} /> Добавить вакансию
          </button>
        </div>
      </header>

      <div className="career-stats">
        <div>
          <strong>{total}</strong>
          <span>откликов</span>
        </div>
        <div>
          <strong>{ready}</strong>
          <span>готово к отправке</span>
        </div>
        <div className={soon ? "hot" : ""}>
          <strong>{soon}</strong>
          <span>сроков в 2 недели</span>
        </div>
        <div>
          <strong>{overview?.candidates.length ?? 0}</strong>
          <span>новых находок</span>
        </div>
        <p className="career-scan-note">
          {overview?.lastScan ? `Последний скан: ${new Date(`${overview.lastScan}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}.` : "Сканов ещё не было."}{" "}
          {overview && !overview.scanEnabled && (
            <button type="button" className="link-button" onClick={props.onEnableScan}>
              Искать каждый понедельник
            </button>
          )}
        </p>
      </div>

      {error && <p className="career-error">{error}</p>}
      {note && (
        <p className="career-note">
          {note}
          <button type="button" className="icon-only" aria-label="Скрыть" onClick={() => setNote(undefined)}>
            <X size={13} />
          </button>
        </p>
      )}

      <div className="career-board">
        {columns.map((column) => (
          <div key={column.id} className={`career-column col-${column.id}`}>
            <div className="career-column-head">
              <strong>{column.label}</strong>
              <span>{column.id === "found" ? column.items.length + (overview?.candidates.length ?? 0) : column.items.length}</span>
            </div>
            <small className="muted">{column.hint}</small>
            {column.items.map((item) => (
              <ApplicationCard key={item.id} item={item} onOpen={() => setOpenId(item.id)} />
            ))}
            {column.id === "found" &&
              overview?.candidates.map((candidate) => (
                <article key={candidate.key} className="career-card candidate">
                  <div className="career-card-top">
                    <TrackChip track={candidate.track} />
                    <span className="career-chip ghost">из скана</span>
                  </div>
                  <strong>{candidate.title}</strong>
                  <span className="career-org">{candidate.org}</span>
                  {candidate.why && <p className="career-why">{candidate.why}</p>}
                  <div className="career-card-foot">
                    <DeadlineChip raw={candidate.deadline} />
                    {candidate.url && (
                      <a href={candidate.url} target="_blank" rel="noreferrer" className="career-link">
                        <ExternalLink size={12} /> объявление
                      </a>
                    )}
                  </div>
                  <button type="button" className="primary career-prepare" disabled={busyKey === candidate.key} onClick={() => void prepareCandidate(candidate)}>
                    {busyKey === candidate.key ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Подготовить отклик
                  </button>
                </article>
              ))}
            {column.id === "found" && !column.items.length && !overview?.candidates.length && (
              <p className="career-empty">Пусто. Нажми «Найти новые» или добавь вакансию по ссылке.</p>
            )}
          </div>
        ))}
      </div>

      {adding && (
        <AddDialog
          onClose={() => setAdding(false)}
          onCreated={async (detail, prepare) => {
            setAdding(false);
            if (prepare) {
              await zaruApi.career.prepare(detail.id);
              setNote(`Готовлю отклик «${detail.title}». Итог придёт напоминанием.`);
            }
            await load();
            setOpenId(detail.id);
          }}
        />
      )}
      {openId && <ApplicationPanel id={openId} onClose={() => setOpenId(undefined)} onChanged={() => void load()} />}
    </section>
  );
}

function ApplicationCard(props: { item: ApplicationView; onOpen: () => void }) {
  const { item } = props;
  const done = item.tasks.filter((task) => task.done).length;
  const next = item.tasks.find((task) => !task.done);
  return (
    <button type="button" className={`career-card status-${item.status}`} onClick={props.onOpen}>
      <div className="career-card-top">
        <TrackChip track={item.track} />
        {item.status === "interview" && <span className="career-chip interview">Интервью</span>}
        {item.status === "offer" && <span className="career-chip offer">Оффер</span>}
        {item.status === "rejected" && <span className="career-chip ghost">Отказ</span>}
      </div>
      <strong>{item.title}</strong>
      <span className="career-org">{item.org}</span>
      {item.preparing ? (
        <span className="career-working">
          <Loader2 size={13} className="spin" /> исследую и пишу…
        </span>
      ) : item.error ? (
        <span className="career-card-error">Не получилось: {item.error}</span>
      ) : (
        next && <span className="career-next">→ {next.text}</span>
      )}
      <div className="career-card-foot">
        <DeadlineChip {...(item.deadline ? { day: item.deadline } : {})} />
        {item.tasks.length > 0 && (
          <span className="career-progress" title="Чек-лист">
            <span style={{ width: `${Math.round((done / item.tasks.length) * 100)}%` }} />
            <em>
              {done}/{item.tasks.length}
            </em>
          </span>
        )}
      </div>
    </button>
  );
}

type Tab = "tasks" | "research" | "cv" | "letter";

function ApplicationPanel(props: { id: string; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<ApplicationDetail>();
  const [tab, setTab] = useState<Tab>("tasks");
  const [newTask, setNewTask] = useState("");
  const [copied, setCopied] = useState<string>();
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setDetail(await zaruApi.career.detail(props.id));
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [props.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!detail?.preparing) return;
    const timer = window.setInterval(() => void load(), 6000);
    return () => window.clearInterval(timer);
  }, [detail?.preparing, load]);

  const apply = async (work: Promise<ApplicationDetail | ApplicationView>) => {
    try {
      const next = await work;
      if ("folderRel" in next) setDetail(next);
      else await load();
      props.onChanged();
    } catch (cause) {
      setError(errorText(cause));
    }
  };

  const copy = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    window.setTimeout(() => setCopied(undefined), 1600);
  };

  if (!detail) {
    return (
      <div className="career-panel-backdrop" onClick={props.onClose}>
        <aside className="career-panel" onClick={(event) => event.stopPropagation()}>
          {error ? <p className="career-error">{error}</p> : <Loader2 className="spin" />}
        </aside>
      </div>
    );
  }
  const has = (name: string) => detail.files.some((file) => file.name === name);
  const prepared = Boolean(detail.cv || detail.letter);

  return (
    <div className="career-panel-backdrop" onClick={props.onClose}>
      <aside className="career-panel" onClick={(event) => event.stopPropagation()}>
        <header className="career-panel-head">
          <div>
            <TrackChip track={detail.track} />
            <h2>{detail.title}</h2>
            <span className="career-org">{detail.org}</span>
          </div>
          <button type="button" className="icon-only" aria-label="Закрыть" onClick={props.onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="career-panel-meta">
          <label>
            Статус
            <select value={detail.preparing ? "preparing" : detail.status} disabled={detail.preparing} onChange={(event) => void apply(zaruApi.career.setStatus(detail.id, event.target.value as ApplicationStatus))}>
              {(["found", "ready", "sent", "interview", "offer", "rejected"] as ApplicationStatus[]).map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
              {detail.preparing && <option value="preparing">{STATUS_LABEL.preparing}</option>}
            </select>
          </label>
          <DeadlineChip {...(detail.deadline ? { day: detail.deadline } : {})} />
          {detail.baseCv && <span className="career-chip ghost">база: {detail.baseCv.replace(/^Ali_Zaruov_|_CV\.pdf$/g, "").replace(/_/g, " ")}</span>}
        </div>

        <div className="career-panel-actions">
          {detail.preparing ? (
            <span className="career-working">
              <Loader2 size={14} className="spin" /> Исследую, подстраиваю CV и пишу письмо… можно закрыть окно.
            </span>
          ) : (
            <button type="button" className="primary" onClick={() => void apply(zaruApi.career.prepare(detail.id))}>
              <Sparkles size={14} /> {prepared ? "Подготовить заново" : "Подготовить отклик"}
            </button>
          )}
          {detail.url && (
            <a className="button-like" href={detail.url} target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> Объявление
            </a>
          )}
          {has("CV.pdf") && (
            <button type="button" onClick={() => void zaruApi.career.open(detail.id, "system", "CV.pdf")}>
              <FileText size={14} /> CV.pdf
            </button>
          )}
          <button type="button" onClick={() => void zaruApi.career.open(detail.id, "folder")}>
            <FolderOpen size={14} /> Папка
          </button>
          <button type="button" onClick={() => void zaruApi.career.open(detail.id, "obsidian", "Отклик.md")}>
            <ExternalLink size={14} /> Obsidian
          </button>
        </div>
        {detail.error && !detail.preparing && <p className="career-error">Прошлая подготовка не получилась: {detail.error}</p>}
        {error && <p className="career-error">{error}</p>}

        <nav className="career-tabs">
          {(
            [
              ["tasks", `Чек-лист ${detail.tasks.filter((task) => task.done).length}/${detail.tasks.length}`],
              ["research", "Исследование"],
              ["cv", "CV"],
              ["letter", "Письмо"]
            ] as Array<[Tab, string]>
          ).map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="career-tab-body">
          {tab === "tasks" && (
            <>
              <ul className="career-tasks">
                {detail.tasks.map((task, index) => (
                  <li key={`${index}-${task.text}`} className={task.done ? "done" : ""}>
                    <button type="button" className="career-check" aria-label={task.done ? "Снять отметку" : "Отметить"} onClick={() => void apply(zaruApi.career.toggleTask(detail.id, index))}>
                      {task.done && <Check size={12} />}
                    </button>
                    <span>{task.text}</span>
                  </li>
                ))}
              </ul>
              <form
                className="career-inline-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!newTask.trim()) return;
                  void apply(zaruApi.career.addTask(detail.id, newTask.trim()));
                  setNewTask("");
                }}
              >
                <input value={newTask} onChange={(event) => setNewTask(event.target.value)} placeholder="Своя задача: «попросить рекомендацию у …»" />
                <button type="submit">
                  <Plus size={14} />
                </button>
              </form>
              <p className="muted career-small">Сроки из чек-листа видит радар дедлайнов. Отметка «Отправлено» добавит follow-up через неделю.</p>
            </>
          )}
          {tab === "research" && (detail.research ? <div className="career-md"><ReactMarkdown>{detail.research}</ReactMarkdown></div> : <Empty preparing={detail.preparing} />)}
          {tab === "cv" &&
            (detail.cv ? (
              <>
                <div className="career-copy-row">
                  <button type="button" onClick={() => void copy("cv", detail.cv)}>
                    <Copy size={13} /> {copied === "cv" ? "Скопировано" : "Копировать markdown"}
                  </button>
                  <button type="button" onClick={() => void zaruApi.career.open(detail.id, "obsidian", "CV.md")}>
                    <ExternalLink size={13} /> Править в Obsidian
                  </button>
                </div>
                <div className="career-md career-paper">
                  <ReactMarkdown>{detail.cv}</ReactMarkdown>
                </div>
              </>
            ) : (
              <Empty preparing={detail.preparing} />
            ))}
          {tab === "letter" &&
            (detail.letter || detail.message ? (
              <div className="career-letters">
                {(
                  [
                    ["letter", detail.track === "research" ? "Мотивационное письмо" : "Сопроводительное письмо", detail.letter],
                    ["message", "Короткое сообщение (email / DM)", detail.message],
                    ["answers", "Ответы на вопросы", detail.answers],
                    ["attach", "Что приложить", detail.attach]
                  ] as Array<[string, string, string]>
                )
                  .filter(([, , text]) => text)
                  .map(([id, label, text]) => (
                    <section key={id}>
                      <div className="career-copy-row">
                        <strong>{label}</strong>
                        <button type="button" onClick={() => void copy(id, text)}>
                          <Copy size={13} /> {copied === id ? "Скопировано" : "Копировать"}
                        </button>
                      </div>
                      <div className="career-md">
                        <ReactMarkdown>{text}</ReactMarkdown>
                      </div>
                    </section>
                  ))}
              </div>
            ) : (
              <Empty preparing={detail.preparing} />
            ))}
        </div>
      </aside>
    </div>
  );
}

function Empty(props: { preparing: boolean }) {
  return (
    <p className="career-empty">
      {props.preparing ? (
        <>
          <Loader2 size={14} className="spin" /> Zaru ещё работает над этим.
        </>
      ) : (
        "Пока пусто — нажми «Подготовить отклик»."
      )}
    </p>
  );
}

function AddDialog(props: { onClose: () => void; onCreated: (detail: ApplicationDetail, prepare: boolean) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [org, setOrg] = useState("");
  const [url, setUrl] = useState("");
  const [track, setTrack] = useState<ApplicationTrack>("work");
  const [deadline, setDeadline] = useState("");
  const [notes, setNotes] = useState("");
  const [prepare, setPrepare] = useState(true);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!title.trim()) return setError("Нужно название роли или программы.");
    if (url.trim() && !/^https?:\/\//.test(url.trim())) return setError("Ссылка должна начинаться с http(s)://");
    setSaving(true);
    try {
      const detail = await zaruApi.career.create({
        title: title.trim(),
        org: org.trim(),
        track,
        ...(url.trim() ? { url: url.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(deadline ? { deadline } : {})
      });
      await props.onCreated(detail, prepare);
    } catch (cause) {
      setError(errorText(cause));
      setSaving(false);
    }
  };

  return (
    <div className="career-panel-backdrop center" onClick={props.onClose}>
      <form
        className="career-dialog"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <header className="career-panel-head">
          <h2>Новая вакансия или программа</h2>
          <button type="button" className="icon-only" aria-label="Закрыть" onClick={props.onClose}>
            <X size={18} />
          </button>
        </header>
        <label>
          Роль или программа
          <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="AI & Automation Intern" />
        </label>
        <label>
          Организация
          <input value={org} onChange={(event) => setOrg(event.target.value)} placeholder="Helix Labs" />
        </label>
        <label>
          Ссылка на объявление
          <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" />
        </label>
        <div className="career-dialog-row">
          <label>
            Направление
            <select value={track} onChange={(event) => setTrack(event.target.value as ApplicationTrack)}>
              <option value="work">Работа / фриланс</option>
              <option value="research">Research / программа</option>
            </select>
          </label>
          <label>
            Срок подачи
            <input type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
          </label>
        </div>
        <label>
          Текст объявления или заметки
          <textarea rows={5} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Можно вставить описание вакансии целиком — так исследование будет точнее." />
        </label>
        <label className="check-row">
          <input type="checkbox" checked={prepare} onChange={(event) => setPrepare(event.target.checked)} />
          <span>Сразу подготовить: исследование, CV, письмо и чек-лист</span>
        </label>
        {error && <p className="career-error">{error}</p>}
        <div className="career-actions">
          <button type="button" onClick={props.onClose}>
            Отмена
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? <RefreshCw size={14} className="spin" /> : <Plus size={14} />} Добавить
          </button>
        </div>
      </form>
    </div>
  );
}
