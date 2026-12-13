import { useCallback, useEffect, useState } from "react";
import { AlarmClock, Briefcase, CalendarDays, CheckCircle2, Flag, FolderKanban, GraduationCap, Moon, RefreshCw, ShieldAlert } from "lucide-react";
import type { StudyOverviewView } from "@zaru/shared";
import { CleanupCard } from "./CleanupCard";
import type { TodaySnapshot } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";
import "./today.css";

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Доброй ночи";
  if (hour < 12) return "Доброе утро";
  if (hour < 18) return "Добрый день";
  return "Добрый вечер";
}

/** One look at the day: calendar, reminders, deadline radar, night shift, projects in motion. */
export function TodayView(props: {
  onAsk: (text: string) => void;
  onOpenApprovals: () => void;
  onEnableRadar: () => void;
  onOpenStudy: () => void;
  onOpenCareer: () => void;
  cleanupEnabled: boolean;
  onEnableCleanup: () => void;
}) {
  const [study, setStudy] = useState<StudyOverviewView>();
  useEffect(() => {
    void zaruApi.study.overview().then(setStudy).catch(() => undefined);
  }, []);
  const [today, setToday] = useState<TodaySnapshot>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setToday(await zaruApi.today.snapshot());
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5 * 60_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!today) {
    return (
      <section className="today-view">
        <p className="muted">{error ? `Не получилось собрать день: ${error}` : "Собираю день…"}</p>
      </section>
    );
  }

  const now = Date.now();
  const upcoming = today.events.filter((event) => event.allDay || new Date(event.endAt).getTime() > now);
  const past = today.events.length - upcoming.length;
  const close = today.deadlines.filter((item) => item.days <= 3);
  const later = today.deadlines.filter((item) => item.days > 3);
  const summary = [
    upcoming.length ? `${upcoming.length} встреч${upcoming.length === 1 ? "а" : upcoming.length < 5 ? "и" : ""}` : "встреч нет",
    today.reminders.length ? `${today.reminders.length} напомин.` : "",
    close.length ? `${close.length} близких дедлайн${close.length === 1 ? "" : close.length < 5 ? "а" : "ов"}` : ""
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="today-view">
      <header className="today-header">
        <div>
          <p className="today-date">{today.dateLabel}</p>
          <h1>{greeting()}</h1>
          <p className="muted">{summary}</p>
        </div>
        <div className="today-header-actions">
          <button onClick={() => props.onAsk("Что мне важнее всего сделать сегодня? Учти встречи, дедлайны и проекты.")}>
            Спросить Zaru про день
          </button>
          <button className="icon-only" onClick={() => void load()} disabled={loading} title="Обновить" aria-label="Обновить">
            <RefreshCw size={15} className={loading ? "spin" : ""} />
          </button>
        </div>
      </header>

      <div className="today-grid">
        <article className="today-card">
          <h2>
            <CalendarDays size={16} /> Календарь
          </h2>
          {today.calendarError && <p className="muted">Календарь недоступен: {today.calendarError}</p>}
          {!today.calendarError && !upcoming.length && (
            <p className="muted">{past ? "Все встречи на сегодня прошли." : "Сегодня встреч нет."}</p>
          )}
          <ul className="today-list">
            {upcoming.map((event) => (
              <li key={event.id}>
                <span className="today-when">{event.allDay ? "весь день" : `${time(event.startAt)}–${time(event.endAt)}`}</span>
                <span>
                  {event.title}
                  <small className="muted"> · {event.calendar}</small>
                </span>
              </li>
            ))}
          </ul>
        </article>

        <article className="today-card">
          <h2>
            <AlarmClock size={16} /> Напоминания
          </h2>
          {!today.reminders.length && <p className="muted">На сегодня ничего. Скажи «напомни в 18 …».</p>}
          <ul className="today-list">
            {today.reminders.map((item) => (
              <li key={item.id} className={item.ringing ? "ringing" : ""}>
                <span className="today-when">{item.ringing ? "звонит" : time(item.at)}</span>
                <span className="pre-line">{item.text}</span>
              </li>
            ))}
          </ul>
        </article>

        <article className="today-card today-wide">
          <h2>
            <Flag size={16} /> Радар дедлайнов
          </h2>
          {!today.deadlines.length && (
            <p className="muted">
              На 2 недели вперёд сроков не нашёл. Скажи «дедлайн &lt;что&gt; &lt;когда&gt;», или напиши в карточке проекта «до 20 декабря …».
            </p>
          )}
          <ul className="today-list">
            {[...close, ...later].map((item) => (
              <li key={item.id} className={item.days < 0 ? "overdue" : item.days <= 1 ? "urgent" : item.days <= 3 ? "soon" : ""}>
                <span className="today-when">{item.label}</span>
                <span>
                  {item.text}
                  <small className="muted"> · {item.manual ? "вручную" : item.from}</small>
                  {item.quietDays !== undefined && <span className="today-quiet">тишина {item.quietDays} дн.</span>}
                </span>
              </li>
            ))}
          </ul>
          {!today.radarEnabled && (
            <p className="today-hint">
              Утром Zaru может сам предупреждать о сроках на 3 дня вперёд.{" "}
              <button className="link-button" onClick={props.onEnableRadar}>
                Включить радар
              </button>
            </p>
          )}
        </article>

        <article className="today-card">
          <h2>
            <Moon size={16} /> Ночная смена
          </h2>
          {today.night.lastRun && (
            <p className="muted">
              Последняя ночь: сделано {today.night.lastRun.done}
              {today.night.lastRun.failed ? `, не вышло ${today.night.lastRun.failed}` : ""}.
            </p>
          )}
          {today.night.queued ? (
            <ul className="today-list compact">
              {today.night.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
              {today.night.queued > today.night.items.length && <li className="muted">…и ещё {today.night.queued - today.night.items.length}</li>}
            </ul>
          ) : (
            <p className="muted">Очередь на ночь пуста. Скажи «на ночь: …».</p>
          )}
        </article>

        <article className="today-card">
          <h2>
            <ShieldAlert size={16} /> Ждёт твоего решения
          </h2>
          {today.approvals ? (
            <>
              <p>{today.approvals} — черновики, задачи агентов и действия, которые без тебя не уйдут.</p>
              <button onClick={props.onOpenApprovals}>Открыть</button>
            </>
          ) : (
            <p className="muted">
              <CheckCircle2 size={14} /> Ничего не ждёт.
            </p>
          )}
        </article>

        {study?.exists && study.subjects.length > 0 && (
          <article className="today-card">
            <h2>
              <GraduationCap size={16} /> Учёба
            </h2>
            {study.due + study.fresh > 0 ? (
              <p>
                <span className="today-study-count">{study.due || Math.min(study.fresh, 20)}</span>{" "}
                {study.due ? "карточек к повторению" : "новых карточек"}
              </p>
            ) : (
              <p className="muted">Повторять сегодня нечего.</p>
            )}
            {(() => {
              const next = study.subjects
                .filter((item) => item.next)
                .sort((a, b) => a.next!.date.localeCompare(b.next!.date))[0];
              return next?.next ? (
                <p className="muted">
                  Ближайшее занятие: {next.name} — {next.next.title} ({new Date(`${next.next.date}T12:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })})
                </p>
              ) : null;
            })()}
            <button onClick={props.onOpenStudy}>Открыть учёбу</button>
          </article>
        )}

        {today.career && <CareerCard career={today.career} onOpen={props.onOpenCareer} />}

        <CleanupCard enabled={props.cleanupEnabled} onEnable={props.onEnableCleanup} />

        <article className="today-card today-wide">
          <h2>
            <FolderKanban size={16} /> Проекты в движении
          </h2>
          {!today.projects.length && <p className="muted">За неделю карточки проектов не менялись.</p>}
          <ul className="today-list">
            {today.projects.map((project) => (
              <li key={project.slug}>
                <span className="today-when">{project.statusLabel}</span>
                <span>
                  <b>{project.name}</b>
                  {project.summary && <small className="muted"> — {project.summary}</small>}
                </span>
                <button className="link-button" onClick={() => props.onAsk(`Что по проекту ${project.name}? Что сделать дальше?`)}>
                  Что дальше?
                </button>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}

function dueWords(days: number): string {
  if (days < 0) return "срок прошёл";
  if (days === 0) return "сегодня";
  if (days === 1) return "завтра";
  return `${days} дн.`;
}

/** Applications that need the user: deadlines, ready to send, follow-ups. */
function CareerCard(props: { career: NonNullable<TodaySnapshot["career"]>; onOpen: () => void }) {
  const { career } = props;
  const label = (item: { title: string; org: string }) => (item.org ? `${item.title} — ${item.org}` : item.title);
  const dueIds = new Set(career.due.map((item) => item.id));
  const quiet = !career.due.length && !career.ready.length && !career.followUps.length;
  return (
    <article className="today-card">
      <h2>
        <Briefcase size={16} /> Карьера
      </h2>
      {quiet && (
        <p className="muted">
          {career.preparing ? `Готовлю откликов: ${career.preparing}. ` : ""}
          {career.newFinds ? `Новых находок из скана: ${career.newFinds}.` : "Сроков и готовых откликов нет."}
        </p>
      )}
      <ul className="today-list">
        {career.due.slice(0, 4).map((item) => (
          <li key={`due-${item.id}`} className={item.days < 0 ? "overdue" : item.days <= 3 ? "urgent" : item.days <= 7 ? "soon" : ""}>
            <span className="today-when">{dueWords(item.days)}</span>
            <span>
              {label(item)}
              <small className="muted"> · подать</small>
            </span>
          </li>
        ))}
        {career.ready
          .filter((item) => !dueIds.has(item.id))
          .slice(0, 3)
          .map((item) => (
            <li key={`ready-${item.id}`}>
              <span className="today-when">готово</span>
              <span>
                {label(item)}
                <small className="muted"> · проверь и отправь</small>
              </span>
            </li>
          ))}
        {career.followUps.slice(0, 3).map((item) => (
          <li key={`fu-${item.id}`} className={item.days <= 0 ? "urgent" : ""}>
            <span className="today-when">{dueWords(item.days)}</span>
            <span>
              {label(item)}
              <small className="muted"> · follow-up</small>
            </span>
          </li>
        ))}
      </ul>
      {!quiet && (career.preparing > 0 || career.newFinds > 0 || career.interviews > 0) && (
        <p className="muted">
          {[career.interviews ? `интервью: ${career.interviews}` : "", career.preparing ? `готовлю: ${career.preparing}` : "", career.newFinds ? `новых находок: ${career.newFinds}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      <button onClick={props.onOpen}>Открыть карьеру</button>
    </article>
  );
}
