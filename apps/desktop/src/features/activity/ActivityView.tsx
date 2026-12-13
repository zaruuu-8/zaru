import type { ActivityRecord } from "@zaru/shared";

export function ActivityView({ activities }: { activities: ActivityRecord[] }) {
  return (
    <section className="content-view">
      <header>
        <p className="eyebrow">Activity Centre</p>
        <h1>Inspectable actions</h1>
        <p className="muted">
          AI requests, memory changes, file actions, permissions and failures are recorded locally.
        </p>
      </header>
      <div className="activity-list">
        {activities.map((activity) => (
          <article key={activity.id} className={`activity-item ${activity.status}`}>
            <span>{activity.category}</span>
            <strong>{activity.action}</strong>
            <p>{activity.summary}</p>
            <small>
              {activity.status} · {new Date(activity.startedAt).toLocaleString()}
            </small>
          </article>
        ))}
      </div>
    </section>
  );
}
