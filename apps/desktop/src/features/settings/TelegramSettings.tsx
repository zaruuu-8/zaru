import { KeyRound, Link2, RefreshCw, Unlink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AppSettings, TelegramStatus } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

/**
 * Telegram bot: the token is pasted here once and goes straight to the Keychain
 * (it is never shown again or sent back to this screen). Pairing binds one chat.
 */
export function TelegramSettings(props: {
  settings: AppSettings;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
}) {
  const [status, setStatus] = useState<TelegramStatus>();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const refresh = useCallback(() => void zaruApi.telegram.status().then(setStatus), []);
  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 4_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function act(action: () => Promise<TelegramStatus>) {
    setBusy(true);
    setNote(undefined);
    try {
      setStatus(await action());
    } catch (reason) {
      setNote(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(reason));
    } finally {
      setBusy(false);
    }
  }

  if (!status) return <p className="muted">Checking…</p>;

  if (!status.hasToken) {
    return (
      <>
        <p className="muted">
          In Telegram open @BotFather → /mybots → your bot → API Token, copy it and paste it here. It is
          saved in the macOS Keychain only.
        </p>
        <label>
          Bot token{" "}
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder="123456789:AA…"
            onChange={(event) => setToken(event.target.value)}
          />
        </label>
        <button
          className="icon-button"
          disabled={busy || !token.trim()}
          onClick={() =>
            void act(async () => {
              const next = await zaruApi.telegram.setToken(token);
              setToken("");
              return next;
            })
          }
        >
          <KeyRound size={15} /> {busy ? "Connecting…" : "Connect bot"}
        </button>
        {note && <p className="mc-note failed">{note}</p>}
      </>
    );
  }

  return (
    <>
      <p>
        Bot: {status.botUsername ? `@${status.botUsername}` : "—"} ·{" "}
        {status.running ? "online" : "stopped"}
      </p>
      {status.error && <p className="mc-note failed">{status.error}</p>}
      {status.pairedChat ? (
        <p>Paired chat: {status.pairedChat}</p>
      ) : status.pairCode ? (
        <p>
          Send this to @{status.botUsername}: <code className="pair-code">/pair {status.pairCode}</code>
          <br />
          <span className="muted">The code works for 10 minutes.</span>
        </p>
      ) : (
        <p className="muted">No chat paired yet. Only the paired chat can talk to Zaru; everyone else is ignored.</p>
      )}
      <div className="settings-actions">
        {!status.pairedChat && status.running && (
          <button className="icon-button" disabled={busy} onClick={() => void act(zaruApi.telegram.pair)}>
            <Link2 size={15} /> {status.pairCode ? "New code" : "Pair my chat"}
          </button>
        )}
        {status.pairedChat && (
          <button className="icon-button" disabled={busy} onClick={() => void act(zaruApi.telegram.unpair)}>
            <Unlink size={15} /> Unpair chat
          </button>
        )}
        {!status.running && (
          <button className="icon-button" disabled={busy} onClick={() => void act(zaruApi.telegram.reconnect)}>
            <RefreshCw size={15} /> Reconnect
          </button>
        )}
        <button className="icon-button" disabled={busy} onClick={() => void act(zaruApi.telegram.disconnect)}>
          <KeyRound size={15} /> Remove token
        </button>
      </div>
      <label>
        <input
          type="checkbox"
          checked={props.settings.telegramVoiceReplies}
          onChange={(event) => void props.onUpdate({ telegramVoiceReplies: event.target.checked })}
        />{" "}
        Answer voice notes with a voice note
      </label>
      <label>
        <input
          type="checkbox"
          checked={props.settings.telegramNotify}
          onChange={(event) => void props.onUpdate({ telegramNotify: event.target.checked })}
        />{" "}
        Send agent results, night shift, morning brief and new approvals
      </label>
      {status.pairedChat && (
        <>
          <BriefRow
            label="Morning brief every day at"
            scheduled={status.morningScheduled ?? false}
            hour={props.settings.morningBriefHour}
            minute={props.settings.morningBriefMinute}
            busy={busy}
            onToggle={(enabled) => void act(() => zaruApi.telegram.brief("morning", enabled))}
            onTime={(hour, minute) =>
              void props.onUpdate({ morningBriefHour: hour, morningBriefMinute: minute }).then(() => {
                // Re-register launchd with the new time if the brief is on.
                if (status.morningScheduled) void act(() => zaruApi.telegram.brief("morning", true));
              })
            }
          />
          <BriefRow
            label="Evening review every day at"
            scheduled={status.eveningScheduled ?? false}
            hour={props.settings.eveningReviewHour}
            minute={props.settings.eveningReviewMinute}
            busy={busy}
            onToggle={(enabled) => void act(() => zaruApi.telegram.brief("evening", enabled))}
            onTime={(hour, minute) =>
              void props.onUpdate({ eveningReviewHour: hour, eveningReviewMinute: minute }).then(() => {
                if (status.eveningScheduled) void act(() => zaruApi.telegram.brief("evening", true));
              })
            }
          />
          <BriefRow
            label="Weekly review every"
            scheduled={status.weeklyScheduled ?? false}
            weekday={props.settings.weeklyReviewWeekday}
            hour={props.settings.weeklyReviewHour}
            minute={props.settings.weeklyReviewMinute}
            busy={busy}
            onToggle={(enabled) => void act(() => zaruApi.telegram.brief("weekly", enabled))}
            onWeekday={(weekday) =>
              void props.onUpdate({ weeklyReviewWeekday: weekday }).then(() => {
                if (status.weeklyScheduled) void act(() => zaruApi.telegram.brief("weekly", true));
              })
            }
            onTime={(hour, minute) =>
              void props.onUpdate({ weeklyReviewHour: hour, weeklyReviewMinute: minute }).then(() => {
                if (status.weeklyScheduled) void act(() => zaruApi.telegram.brief("weekly", true));
              })
            }
          />
          <p className="muted">
            All three arrive even when Zaru is closed. Morning: last night&apos;s results, today&apos;s calendar
            and open tasks. Evening: how the day went; your answer becomes tonight&apos;s night tasks. Weekly:
            the week in numbers; your answer becomes next week&apos;s goals in the Weekly note.
          </p>
          <label>
            <input
              type="checkbox"
              checked={status.remindersScheduled ?? false}
              disabled={busy}
              onChange={(event) => {
                const enabled = event.target.checked;
                void act(() => zaruApi.telegram.brief("reminders", enabled));
              }}
            />{" "}
            Reminders ring here even when Zaru is closed
          </label>
          <div className="brief-row">
            <label>
              <input
                type="checkbox"
                checked={props.settings.calendarReminders}
                onChange={(event) => void props.onUpdate({ calendarReminders: event.target.checked })}
              />{" "}
              Remind me before calendar events
            </label>
            <span className="brief-when">
              <select
                aria-label="How long before the event"
                value={props.settings.calendarReminderMinutes}
                onChange={(event) => void props.onUpdate({ calendarReminderMinutes: Number(event.target.value) })}
              >
                {[5, 10, 15, 30, 60].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes === 60 ? "1 hour" : `${minutes} min`}
                  </option>
                ))}
              </select>
              before
            </span>
          </div>
          <p className="muted">
            Say or write «напомни через 20 минут позвонить маме» or «напомни завтра в 10 про встречу». A reminder
            comes as a voice note and rings again every 5 minutes (up to 4 times) until you tap ✅ Принял;
            ⏰ +10 мин puts it off. Repeating: «напоминай каждый день в 8 …», «по будням в 9 …», «по понедельникам и
            средам в 10 …», «каждые 2 часа …» (daytime only, or «с 10 до 18»). «Какие напоминания» lists them,
            «отмени напоминание про …» stops one. Calendar reminders come for timed events of the day.
          </p>
        </>
      )}
      {note && <p className="mc-note failed">{note}</p>}
    </>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function BriefRow(props: {
  label: string;
  scheduled: boolean;
  /** Set for a weekly brief: 0 = Sunday. */
  weekday?: number;
  onWeekday?: (weekday: number) => void;
  hour: number;
  minute: number;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onTime: (hour: number, minute: number) => void;
}) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    <div className="brief-row">
      <label>
        <input
          type="checkbox"
          checked={props.scheduled}
          disabled={props.busy}
          onChange={(event) => props.onToggle(event.target.checked)}
        />{" "}
        {props.label}
      </label>
      <span className="brief-when">
        {props.weekday !== undefined && (
          <>
            <select
              aria-label={`${props.label} day`}
              value={props.weekday}
              onChange={(event) => props.onWeekday?.(Number(event.target.value))}
            >
              {WEEKDAYS.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </select>
            at
          </>
        )}
        <input
          type="time"
          aria-label={`${props.label} time`}
          value={`${pad(props.hour)}:${pad(props.minute)}`}
          onChange={(event) => {
            const [hour, minute] = event.target.value.split(":").map(Number);
            if (hour === undefined || minute === undefined || Number.isNaN(hour) || Number.isNaN(minute)) return;
            props.onTime(hour, minute);
          }}
        />
      </span>
    </div>
  );
}
