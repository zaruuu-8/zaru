import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ExternalLink,
  FilePlus2,
  GraduationCap,
  Layers,
  ListChecks,
  Plus,
  RotateCcw,
  Sparkles,
  X
} from "lucide-react";
import type {
  StudyCardView,
  StudyOverviewView,
  StudyQuizQuestion,
  StudySubjectDetail,
  StudyTopicDetail,
  StudyTopicView
} from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";
import "./study.css";

/** A stable colour per subject, from the name. */
function hue(name: string): number {
  let value = 0;
  for (const char of name) value = (value * 31 + char.charCodeAt(0)) % 360;
  return value;
}

function dateLabel(iso?: string): string {
  if (!iso) return "";
  return new Date(`${iso}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function errorText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

type Screen =
  | { kind: "home" }
  | { kind: "subject"; name: string; tab: "topics" | "cards" | "quiz" | "about" }
  | { kind: "topic"; subject: string; path: string; tab: "notes" | "cards" }
  | { kind: "learn"; title: string; cards: StudyCardView[]; back: Screen }
  | { kind: "quiz"; subject: string; back: Screen };

export function StudyView(props: { onAsk: (text: string) => void }) {
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [overview, setOverview] = useState<StudyOverviewView>();
  const [error, setError] = useState<string>();

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await zaruApi.study.overview());
      setError(undefined);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    if (screen.kind === "home") void loadOverview();
  }, [screen.kind, loadOverview]);

  const learnAll = async (subject?: string, back: Screen = { kind: "home" }) => {
    const cards = await zaruApi.study.review(subject);
    setScreen({ kind: "learn", title: subject ?? "Все предметы", cards, back });
  };

  return (
    <section className="study-view">
      {error && <p className="study-error">{error}</p>}
      {screen.kind === "home" && (
        <StudyHome
          overview={overview}
          onOpen={(name) => setScreen({ kind: "subject", name, tab: "topics" })}
          onLearn={() => void learnAll()}
          onCreated={setOverview}
        />
      )}
      {screen.kind === "subject" && (
        <SubjectPage
          name={screen.name}
          tab={screen.tab}
          onTab={(tab) => setScreen({ ...screen, tab })}
          onBack={() => setScreen({ kind: "home" })}
          onTopic={(path) => setScreen({ kind: "topic", subject: screen.name, path, tab: "notes" })}
          onLearn={(cards) => setScreen({ kind: "learn", title: screen.name, cards, back: screen })}
          onLearnDue={() => void learnAll(screen.name, screen)}
          onAsk={props.onAsk}
        />
      )}
      {screen.kind === "topic" && (
        <TopicPage
          subject={screen.subject}
          path={screen.path}
          tab={screen.tab}
          onTab={(tab) => setScreen({ ...screen, tab })}
          onBack={() => setScreen({ kind: "subject", name: screen.subject, tab: "topics" })}
          onLearn={(title, cards) => setScreen({ kind: "learn", title, cards, back: screen })}
          onAsk={props.onAsk}
        />
      )}
      {screen.kind === "learn" && <Flashcards title={screen.title} cards={screen.cards} onDone={() => setScreen(screen.back)} />}
      {screen.kind === "quiz" && <Quiz subject={screen.subject} onDone={() => setScreen(screen.back)} />}
    </section>
  );
}

// ---- Home: subjects as cards ---------------------------------------------------------

function StudyHome(props: {
  overview: StudyOverviewView | undefined;
  onOpen: (name: string) => void;
  onLearn: () => void;
  onCreated: (overview: StudyOverviewView) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const overview = props.overview;
  if (!overview) return <p className="muted">Собираю предметы…</p>;
  const totalCards = overview.subjects.reduce((sum, item) => sum + item.cards, 0);
  const toLearn = overview.due + Math.min(overview.fresh, 20);

  const create = async () => {
    if (!name.trim()) return;
    props.onCreated(await zaruApi.study.createSubject(name.trim()));
    setName("");
    setAdding(false);
  };

  return (
    <>
      <header className="study-header">
        <div>
          <p className="study-eyebrow">
            <GraduationCap size={14} /> Учёба · {overview.folder}
          </p>
          <h1>Предметы</h1>
          <p className="muted">
            {overview.subjects.length} предметов · {totalCards} карточек
            {overview.due ? ` · ${overview.due} к повторению` : ""}
          </p>
        </div>
        <div className="study-header-actions">
          <button onClick={() => setAdding(!adding)}>
            <Plus size={15} /> Предмет
          </button>
          <button className="primary" disabled={!toLearn} onClick={props.onLearn}>
            <Layers size={15} /> {toLearn ? `Учить ${toLearn}` : "Нечего повторять"}
          </button>
        </div>
      </header>
      {adding && (
        <div className="study-inline-form">
          <input autoFocus value={name} placeholder="Название предмета" onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void create()} />
          <button onClick={() => void create()}>Создать</button>
        </div>
      )}
      {!overview.exists && (
        <p className="muted">
          Папки «{overview.folder}» в хранилище нет. Создай первый предмет — Zaru заведёт папку с обзором курса и темами.
        </p>
      )}
      <div className="subject-grid">
        {overview.subjects.map((subject) => {
          const progress = subject.topics ? Math.round((subject.filled / subject.topics) * 100) : 0;
          return (
            <button key={subject.name} className="subject-card" style={{ "--subject-hue": hue(subject.name) } as React.CSSProperties} onClick={() => props.onOpen(subject.name)}>
              <span className="subject-band" aria-hidden />
              <strong>{subject.name}</strong>
              <span className="subject-meta">
                {subject.topics} тем · {subject.cards} карточек
              </span>
              <span className="subject-progress" title={`Конспекты: ${subject.filled} из ${subject.topics}`}>
                <span style={{ width: `${progress}%` }} />
              </span>
              <span className="subject-foot">
                <span>конспекты {subject.filled}/{subject.topics}</span>
                {subject.due + subject.fresh > 0 && (
                  <span className="subject-due">{subject.due ? `${subject.due} повторить` : `${subject.fresh} новых`}</span>
                )}
              </span>
              {subject.next && (
                <span className="subject-next">
                  Дальше: {dateLabel(subject.next.date)} — {subject.next.title}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

// ---- Subject: topics, cards, quiz, about ---------------------------------------------

function Tabs<T extends string>(props: { value: T; items: Array<[T, string, ReactNode]>; onChange: (value: T) => void }) {
  return (
    <div className="study-tabs" role="tablist">
      {props.items.map(([id, label, icon]) => (
        <button key={id} role="tab" aria-selected={props.value === id} className={props.value === id ? "active" : ""} onClick={() => props.onChange(id)}>
          {icon} {label}
        </button>
      ))}
    </div>
  );
}

function SubjectPage(props: {
  name: string;
  tab: "topics" | "cards" | "quiz" | "about";
  onTab: (tab: "topics" | "cards" | "quiz" | "about") => void;
  onBack: () => void;
  onTopic: (path: string) => void;
  onLearn: (cards: StudyCardView[]) => void;
  onLearnDue: () => void;
  onAsk: (text: string) => void;
}) {
  const [detail, setDetail] = useState<StudySubjectDetail>();
  const [newTopic, setNewTopic] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setDetail(undefined);
    void zaruApi.study.subject(props.name).then(setDetail).catch((cause) => setError(errorText(cause)));
  }, [props.name]);

  const groups = useMemo(() => {
    const map = new Map<string, StudyTopicView[]>();
    for (const topic of detail?.topics ?? []) {
      const folder = topic.path.split("/").slice(2, -1).join(" / ") || "Темы";
      map.set(folder, [...(map.get(folder) ?? []), topic]);
    }
    return [...map.entries()];
  }, [detail]);

  const createTopic = async () => {
    if (!newTopic?.trim()) return;
    const path = await zaruApi.study.createTopic(props.name, newTopic.trim());
    setNewTopic(undefined);
    props.onTopic(path);
  };

  const today = new Date().toISOString().slice(0, 10);
  const schedule = detail ? /\*\*(?:schedule|расписание)[^*]*:\*\*\s*(.+)/i.exec(detail.overview)?.[1] : undefined;

  return (
    <>
      <header className="study-header" style={{ "--subject-hue": hue(props.name) } as React.CSSProperties}>
        <div>
          <button className="study-back" onClick={props.onBack}>
            <ArrowLeft size={14} /> Предметы
          </button>
          <h1 className="subject-title">{props.name}</h1>
          {schedule && <p className="muted">{schedule}</p>}
        </div>
        <div className="study-header-actions">
          <button onClick={() => props.onAsk(`Составь мне план подготовки по предмету «${props.name}» на ближайшую неделю. Учти темы и тесты.`)}>
            <Sparkles size={15} /> План подготовки
          </button>
          <button className="primary" onClick={props.onLearnDue}>
            <Layers size={15} /> Учить
          </button>
        </div>
      </header>
      {error && <p className="study-error">{error}</p>}
      <Tabs
        value={props.tab}
        onChange={props.onTab}
        items={[
          ["topics", `Темы${detail ? ` · ${detail.topics.length}` : ""}`, <BookOpen key="t" size={14} />],
          ["cards", `Карточки${detail ? ` · ${detail.cards.length}` : ""}`, <Layers key="c" size={14} />],
          ["quiz", "Тест", <ListChecks key="q" size={14} />],
          ["about", "О курсе", <GraduationCap key="a" size={14} />]
        ]}
      />
      {!detail && !error && <p className="muted">Открываю…</p>}

      {detail && props.tab === "topics" && (
        <div className="topic-groups">
          <div className="study-inline-form">
            {newTopic === undefined ? (
              <button onClick={() => setNewTopic("")}>
                <FilePlus2 size={14} /> Новая тема
              </button>
            ) : (
              <>
                <input autoFocus value={newTopic} placeholder="Название темы" onChange={(event) => setNewTopic(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void createTopic()} />
                <button onClick={() => void createTopic()}>Создать</button>
                <button onClick={() => setNewTopic(undefined)}>Отмена</button>
              </>
            )}
          </div>
          {!detail.topics.length && <p className="muted">Тем пока нет.</p>}
          {groups.map(([folder, topics]) => (
            <div key={folder} className="topic-group">
              {groups.length > 1 && <h3>{folder}</h3>}
              <div className="topic-list">
                {topics.map((topic) => (
                  <button
                    key={topic.path}
                    className={`topic-row ${topic.filled ? "filled" : "empty"} ${topic.date && topic.date >= today ? "upcoming" : ""}`}
                    onClick={() => props.onTopic(topic.path)}
                  >
                    <span className="topic-number">{topic.number ?? "•"}</span>
                    <span className="topic-main">
                      <span className="topic-name">{topic.title}</span>
                      <span className="topic-sub">
                        {topic.date && <span>{dateLabel(topic.date)}</span>}
                        {topic.kind && <span className={`topic-kind ${/test|тест|exam|экзам/i.test(topic.kind) ? "test" : ""}`}>{topic.kind}</span>}
                        <span>{topic.filled ? `${topic.words} слов` : "конспекта нет"}</span>
                      </span>
                    </span>
                    {topic.cards > 0 && (
                      <span className="topic-cards">
                        <Layers size={12} /> {topic.cards}
                        {topic.due > 0 && <b> · {topic.due}</b>}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {detail && props.tab === "cards" && <CardGrid cards={detail.cards} onLearn={() => props.onLearn(detail.cards)} />}
      {detail && props.tab === "quiz" && <Quiz subject={props.name} />}
      {detail && props.tab === "about" && (
        <div className="study-doc">
          {detail.overview ? <ReactMarkdown>{detail.overview}</ReactMarkdown> : <p className="muted">Обзора курса нет.</p>}
          {detail.requirements && <ReactMarkdown>{detail.requirements}</ReactMarkdown>}
        </div>
      )}
    </>
  );
}

function CardGrid(props: { cards: StudyCardView[]; onLearn?: () => void }) {
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const cards = props.cards.filter((card) => !query || `${card.question} ${card.answer}`.toLowerCase().includes(query.toLowerCase()));
  if (!props.cards.length) {
    return <p className="muted">Карточек пока нет. Открой тему с конспектом и нажми «Сделать карточки» — или допиши в заметку строки «вопрос :: ответ».</p>;
  }
  return (
    <div className="card-grid-wrap">
      <div className="study-inline-form">
        <input value={query} placeholder="Поиск по карточкам" onChange={(event) => setQuery(event.target.value)} />
        {props.onLearn && (
          <button className="primary" onClick={props.onLearn}>
            <Layers size={14} /> Учить все {props.cards.length}
          </button>
        )}
      </div>
      <div className="card-grid">
        {cards.map((card) => {
          const open = shown.has(card.id);
          return (
            <button
              key={card.id}
              className={`mini-card ${open ? "open" : ""}`}
              onClick={() => setShown((prev) => new Set(open ? [...prev].filter((id) => id !== card.id) : [...prev, card.id]))}
            >
              <span className="mini-q">{card.question}</span>
              {open ? <span className="mini-a">{card.answer}</span> : <span className="mini-hint">нажми, чтобы увидеть ответ</span>}
              <span className="mini-foot">
                {card.topic} · {card.status}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---- Topic: notes and cards -------------------------------------------------------------

function TopicPage(props: {
  subject: string;
  path: string;
  tab: "notes" | "cards";
  onTab: (tab: "notes" | "cards") => void;
  onBack: () => void;
  onLearn: (title: string, cards: StudyCardView[]) => void;
  onAsk: (text: string) => void;
}) {
  const [detail, setDetail] = useState<StudyTopicDetail>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<string>();
  const [raw, setRaw] = useState<string>();

  useEffect(() => {
    void zaruApi.study.topic(props.path).then(setDetail).catch((cause) => setNote(errorText(cause)));
  }, [props.path]);

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setNote(undefined);
    try {
      await action();
    } catch (cause) {
      setNote(errorText(cause));
    } finally {
      setBusy(undefined);
    }
  };

  const makeCards = () =>
    run("Делаю карточки…", async () => {
      const result = await zaruApi.study.generateCards(props.path);
      setDetail(result.detail);
      setNote(result.added ? `Добавил ${result.added} карточек в заметку.` : "Новых карточек не нашлось — все уже есть.");
      props.onTab("cards");
    });

  const addNotes = () =>
    run("Пишу конспект…", async () => {
      setDetail(await zaruApi.study.addNotes(props.path, raw ?? ""));
      setRaw(undefined);
      setNote("Конспект добавлен в заметку. Теперь можно сделать карточки.");
    });

  if (!detail) return <p className="muted">{note ?? "Открываю тему…"}</p>;
  const body = detail.markdown.replace(/^#\s+.+\n/, "");

  return (
    <>
      <header className="study-header" style={{ "--subject-hue": hue(props.subject) } as React.CSSProperties}>
        <div>
          <button className="study-back" onClick={props.onBack}>
            <ArrowLeft size={14} /> {props.subject}
          </button>
          <h1 className="subject-title">
            {detail.topic.number !== undefined && <span className="muted">{detail.topic.number}. </span>}
            {detail.topic.title}
          </h1>
          <p className="muted">
            {[detail.topic.date && dateLabel(detail.topic.date), detail.topic.kind, `${detail.topic.words} слов`, `${detail.cards.length} карточек`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="study-header-actions">
          <button onClick={() => void zaruApi.study.open(props.path)} title="Открыть в Obsidian">
            <ExternalLink size={15} /> Obsidian
          </button>
          <button className="primary" disabled={!detail.cards.length} onClick={() => props.onLearn(detail.topic.title, detail.cards)}>
            <Layers size={15} /> Учить
          </button>
        </div>
      </header>

      <div className="topic-actions">
        <button disabled={!!busy} onClick={() => setRaw(raw === undefined ? "" : undefined)}>
          <FilePlus2 size={14} /> Добавить текст лекции
        </button>
        <button disabled={!!busy || detail.topic.words < 25} onClick={() => void makeCards()} title={detail.topic.words < 25 ? "Сначала нужен конспект" : ""}>
          <Sparkles size={14} /> Сделать карточки
        </button>
        <button onClick={() => props.onAsk(`Объясни простыми словами тему «${detail.topic.title}» (${props.subject}). Опирайся на мой конспект: ${props.path}`)}>
          <BookOpen size={14} /> Объяснить тему
        </button>
        {busy && <span className="study-busy">{busy}</span>}
        {note && !busy && <span className="study-note">{note}</span>}
      </div>

      {raw !== undefined && (
        <div className="raw-box">
          <textarea
            autoFocus
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
            placeholder="Вставь текст лекции, слайдов, расшифровку или кусок учебника. Zaru сделает из него аккуратный конспект с терминами и допишет в эту тему."
          />
          <div className="study-inline-form">
            <button className="primary" disabled={!!busy || raw.trim().length < 40} onClick={() => void addNotes()}>
              Сделать конспект
            </button>
            <button onClick={() => setRaw(undefined)}>Отмена</button>
            <span className="muted">{raw.length.toLocaleString("ru-RU")} знаков</span>
          </div>
        </div>
      )}

      <Tabs
        value={props.tab}
        onChange={props.onTab}
        items={[
          ["notes", "Конспект", <BookOpen key="n" size={14} />],
          ["cards", `Карточки · ${detail.cards.length}`, <Layers key="c" size={14} />]
        ]}
      />
      {props.tab === "notes" && (
        <article className="study-doc">
          {detail.topic.filled ? (
            <ReactMarkdown>{body}</ReactMarkdown>
          ) : (
            <p className="muted">
              Конспекта пока нет — только заготовка. Нажми «Добавить текст лекции» и вставь лекцию или слайды, или пиши в Obsidian.
            </p>
          )}
        </article>
      )}
      {props.tab === "cards" && <CardGrid cards={detail.cards} />}
    </>
  );
}

// ---- Flashcards with spaced repetition ---------------------------------------------------

const GRADES: Array<{ grade: number; label: string; key: string; tone: string }> = [
  { grade: 0, label: "Снова", key: "1", tone: "again" },
  { grade: 1, label: "Трудно", key: "2", tone: "hard" },
  { grade: 2, label: "Хорошо", key: "3", tone: "good" },
  { grade: 3, label: "Легко", key: "4", tone: "easy" }
];

function Flashcards(props: { title: string; cards: StudyCardView[]; onDone: () => void }) {
  const [queue, setQueue] = useState(props.cards);
  const [flipped, setFlipped] = useState(false);
  const [done, setDone] = useState(0);
  const [again, setAgain] = useState(0);
  const card = queue[0];

  const grade = useCallback(
    (value: number) => {
      if (!card) return;
      void zaruApi.study.grade(card.id, value);
      setFlipped(false);
      setDone((count) => count + 1);
      if (value === 0) {
        setAgain((count) => count + 1);
        // «Снова» comes back later in this session.
        setQueue((items) => [...items.slice(1, 4), card, ...items.slice(4)]);
      } else setQueue((items) => items.slice(1));
    },
    [card]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        setFlipped((value) => !value);
      } else if (flipped && ["1", "2", "3", "4"].includes(event.key)) grade(Number(event.key) - 1);
      else if (event.key === "Escape") props.onDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flipped, grade, props]);

  const total = props.cards.length;
  return (
    <div className="learn">
      <header className="learn-header">
        <button className="study-back" onClick={props.onDone}>
          <X size={14} /> Закончить
        </button>
        <strong>{props.title}</strong>
        <span className="muted">
          {Math.min(done, total)} / {total}
        </span>
      </header>
      <div className="learn-progress">
        <span style={{ width: `${total ? Math.min(100, (Math.min(done, total) / total) * 100) : 100}%` }} />
      </div>
      {!card ? (
        <div className="learn-finish">
          <Check size={36} />
          <h2>Готово!</h2>
          <p className="muted">
            Пройдено {done} карточек{again ? `, ${again} раз «Снова»` : ""}. Zaru сам покажет их снова, когда придёт время.
          </p>
          <button className="primary" onClick={props.onDone}>
            Вернуться
          </button>
        </div>
      ) : (
        <>
          <button className={`flashcard ${flipped ? "flipped" : ""}`} onClick={() => setFlipped(!flipped)} style={{ "--subject-hue": hue(card.subject) } as React.CSSProperties}>
            <span className="flash-inner">
              <span className="flash-face flash-front">
                <span className="flash-topic">{card.topic}</span>
                <span className="flash-text">{card.question}</span>
                <span className="flash-hint">пробел — перевернуть</span>
              </span>
              <span className="flash-face flash-back">
                <span className="flash-topic">{card.question}</span>
                <span className="flash-text">{card.answer}</span>
              </span>
            </span>
          </button>
          <div className="grade-row">
            {flipped ? (
              GRADES.map((item) => (
                <button key={item.grade} className={`grade ${item.tone}`} onClick={() => grade(item.grade)}>
                  <span>{item.label}</span>
                  <small>
                    {card.preview[item.grade]} · {item.key}
                  </small>
                </button>
              ))
            ) : (
              <button className="primary show-answer" onClick={() => setFlipped(true)}>
                Показать ответ
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---- Quiz ------------------------------------------------------------------------------

function Quiz(props: { subject: string; onDone?: () => void }) {
  const [questions, setQuestions] = useState<StudyQuizQuestion[]>();
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number>();
  const [score, setScore] = useState(0);
  const [wrong, setWrong] = useState<StudyQuizQuestion[]>([]);

  const start = useCallback(() => {
    setQuestions(undefined);
    setIndex(0);
    setPicked(undefined);
    setScore(0);
    setWrong([]);
    void zaruApi.study.quiz(props.subject, 10).then(setQuestions);
  }, [props.subject]);

  useEffect(() => start(), [start]);

  if (!questions) return <p className="muted">Собираю вопросы…</p>;
  if (!questions.length) {
    return <p className="muted">Для теста нужно хотя бы 3–4 карточки в предмете. Сделай карточки в темах — и тест соберётся сам.</p>;
  }
  const question = questions[index];
  if (!question) {
    return (
      <div className="learn-finish">
        <h2>
          {score} / {questions.length}
        </h2>
        <p className="muted">{score === questions.length ? "Идеально." : "Ошибки ниже — их стоит повторить."}</p>
        {wrong.length > 0 && (
          <ul className="quiz-wrong">
            {wrong.map((item) => (
              <li key={item.cardId}>
                <b>{item.question}</b> — {item.options[item.correct]}
              </li>
            ))}
          </ul>
        )}
        <div className="study-inline-form">
          <button className="primary" onClick={start}>
            <RotateCcw size={14} /> Ещё раз
          </button>
          {props.onDone && <button onClick={props.onDone}>Вернуться</button>}
        </div>
      </div>
    );
  }
  const choose = (option: number) => {
    if (picked !== undefined) return;
    setPicked(option);
    if (option === question.correct) setScore((value) => value + 1);
    else setWrong((items) => [...items, question]);
  };
  return (
    <div className="quiz">
      <div className="learn-progress">
        <span style={{ width: `${(index / questions.length) * 100}%` }} />
      </div>
      <p className="muted">
        Вопрос {index + 1} из {questions.length} · {question.topic}
      </p>
      <h2 className="quiz-question">{question.question}</h2>
      <div className="quiz-options">
        {question.options.map((option, optionIndex) => {
          const state =
            picked === undefined ? "" : optionIndex === question.correct ? "right" : optionIndex === picked ? "wrong" : "dim";
          return (
            <button key={optionIndex} className={`quiz-option ${state}`} onClick={() => choose(optionIndex)}>
              <span className="quiz-letter">{"ABCD"[optionIndex]}</span> {option}
            </button>
          );
        })}
      </div>
      {picked !== undefined && (
        <button
          className="primary"
          onClick={() => {
            setIndex(index + 1);
            setPicked(undefined);
          }}
        >
          {index + 1 < questions.length ? "Дальше" : "Результат"}
        </button>
      )}
    </div>
  );
}
