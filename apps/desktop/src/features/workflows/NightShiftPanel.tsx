import { Moon, Play, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppSettings, NightStatus } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const statusMark = { pending: "○", done: "✓", failed: "!" } as const;

export function NightShiftPanel(props: {
  settings: AppSettings;
  onUpdate: (input: Partial<AppSettings>) => Promise<void>;
  onActivityChanged: () => Promise<void>;
}) {
  const [status, setStatus] = useState<NightStatus>();
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    void zaruApi.night.status().then(setStatus);
  }, []);

  async function run(label: string, action: () => Promise<NightStatus>) {
    setBusy(label);
    setError(undefined);
    try {
      setStatus(await action());
      await props.onActivityChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Night shift action failed.");
    } finally {
      setBusy(undefined);
    }
  }

  const pending = status?.queue.filter((item) => item.status === "pending") ?? [];
  const history = status?.queue.filter((item) => item.status !== "pending").slice(-5) ?? [];
  const lastRun = status?.lastRun;

  return (
    <section className="operation-band">
      <div className="section-heading">
        <Moon size={18} />
        <div>
          <p className="eyebrow">Night shift · Night Queue.md in Obsidian</p>
          <h2>Tasks for tonight</h2>
        </div>
      </div>
      {error && <div className="operation-error">{error}</div>}
      <form
        className="night-add"
        onSubmit={(event) => {
          event.preventDefault();
          if (!task.trim()) return;
          void run("add", () => zaruApi.night.add([task.trim()])).then(() => setTask(""));
        }}
      >
        <input
          value={task}
          onChange={(event) => setTask(event.target.value)}
          placeholder="e.g. Find 5 Reels ideas for the student channel and draft captions"
          aria-label="New night task"
        />
        <button type="submit" disabled={Boolean(busy) || !task.trim()}>
          <Plus size={15} /> Add
        </button>
      </form>
      <ul className="night-queue">
        {pending.map((item) => (
          <li key={`p-${item.text}`}>
            {statusMark.pending} {item.text}
          </li>
        ))}
        {!pending.length && <li className="muted">Queue is empty. Say “поставь на ночь: …”.</li>}
        {history.map((item) => (
          <li key={`h-${item.text}`} className={`night-${item.status}`}>
            {statusMark[item.status]} {item.text}
          </li>
        ))}
      </ul>
      <div className="routine-actions">
        <button
          onClick={() => void run("run", () => zaruApi.night.runNow())}
          disabled={Boolean(busy) || status?.running || !pending.length}
          title="Runs the queue now with Claude Code (uses Agent SDK credit)"
        >
          <Play size={15} /> {busy === "run" || status?.running ? "Running…" : "Run now"}
        </button>
        <label>
          <input
            type="checkbox"
            checked={status?.scheduled ?? false}
            disabled={Boolean(busy)}
            onChange={(event) => {
              const enabled = event.target.checked;
              void run("schedule", () => zaruApi.night.schedule(enabled));
            }}
          />{" "}
          Run every night at
        </label>
        <select
          value={props.settings.nightShiftHour}
          onChange={(event) => {
            const hour = Number(event.target.value);
            void props.onUpdate({ nightShiftHour: hour }).then(() => {
              // Re-register launchd with the new hour if the schedule is on.
              if (status?.scheduled) void run("schedule", () => zaruApi.night.schedule(true));
            });
          }}
          aria-label="Night shift hour"
        >
          {Array.from({ length: 24 }, (_, hour) => (
            <option key={hour} value={hour}>
              {String(hour).padStart(2, "0")}:00
            </option>
          ))}
        </select>
      </div>
      <p className="muted">
        Limits: up to {props.settings.nightMaxTasks} tasks, {props.settings.nightMaxTurns} turns and{" "}
        {props.settings.nightTaskTimeoutMin} min per task. No shell, no publishing; files and
        reports go to Reports/ in the Vault.
      </p>
      {lastRun && (
        <div className="operation-output">
          <Moon size={16} />
          <div>
            <strong>
              Last run {lastRun.day}:{" "}
              {lastRun.results.filter((result) => result.status === "done").length}/
              {lastRun.results.length} done · ~${lastRun.totalCostUsd.toFixed(3)} credit
            </strong>
            {lastRun.results.map((result) => (
              <p key={result.report}>
                {result.status === "done" ? "✓" : "!"} {result.task} — {result.summary}
              </p>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
