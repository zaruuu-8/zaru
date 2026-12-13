import { ExternalLink, FolderPlus, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { ProjectInfo } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const AREA_ORDER = ["work", "study", "startup", "side", "personal", "other"];

/**
 * The project map from the Vault (Zaru AI/Projects): every project by area, with its status and
 * one-line summary. Connecting a folder makes a card; cards are refreshed at night.
 */
export function ProjectsPanel() {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [busy, setBusy] = useState<"connect" | "refresh">();
  const [note, setNote] = useState<string>();
  const [showArchive, setShowArchive] = useState(false);

  useEffect(() => {
    void zaruApi.projects.list().then(setProjects).catch(() => undefined);
  }, []);

  async function run(kind: "connect" | "refresh") {
    setBusy(kind);
    setNote(undefined);
    try {
      const result = await (kind === "connect" ? zaruApi.projects.connect() : zaruApi.projects.refresh());
      setProjects(result.projects);
      if (result.message) setNote(result.message.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1"));
    } catch (reason) {
      setNote(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(undefined);
    }
  }

  const active = projects.filter((project) => !project.archived);
  const archived = projects.filter((project) => project.archived);
  const groups = AREA_ORDER.map((area) => ({
    area,
    label: active.find((project) => project.area === area)?.areaLabel ?? area,
    items: active.filter((project) => project.area === area)
  })).filter((group) => group.items.length);

  return (
    <section className="projects-panel" aria-label="Projects">
      <header>
        <div>
          <p className="eyebrow">Second Brain</p>
          <h2>Projects</h2>
          <p className="muted">
            One card per project in Zaru AI/Projects, a map of all of them by area. Say «подключи папку ~/… как
            проект …», «что по проекту …», «запомни по проекту …: …».
          </p>
        </div>
        <div className="projects-actions">
          <button className="icon-button" disabled={Boolean(busy)} onClick={() => void run("connect")}>
            {busy === "connect" ? <Loader2 size={15} className="spin" /> : <FolderPlus size={15} />} Connect folder
          </button>
          <button className="icon-button" disabled={Boolean(busy) || !active.length} onClick={() => void run("refresh")}>
            {busy === "refresh" ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} Check for changes
          </button>
        </div>
      </header>
      {busy === "connect" && <p className="muted">Reading the folder and writing the card… about a minute.</p>}
      {note && <p className="projects-note">{note}</p>}
      {!projects.length && !busy && (
        <p className="muted">No projects yet. Connect a project folder, or say «добавь проект …» in the chat.</p>
      )}
      {groups.map((group) => (
        <div key={group.area} className="projects-group">
          <h3>{group.label}</h3>
          <ul>
            {group.items.map((project) => (
              <ProjectRow key={project.slug} project={project} />
            ))}
          </ul>
        </div>
      ))}
      {archived.length > 0 && (
        <div className="projects-group">
          <button className="link-button" onClick={() => setShowArchive((value) => !value)}>
            Archive ({archived.length}) {showArchive ? "▴" : "▾"}
          </button>
          {showArchive && (
            <ul>
              {archived.map((project) => (
                <ProjectRow key={project.slug} project={project} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function ProjectRow(props: { project: ProjectInfo }) {
  const { project } = props;
  return (
    <li className="project-row">
      <div className="project-main">
        <strong>{project.name}</strong>
        <span className={`project-status ${project.status}`}>{project.statusLabel}</span>
        <p>{project.summary || "No description yet."}</p>
        {project.folders.length > 0 && <small className="path-value">{project.folders.join(" · ")}</small>}
      </div>
      <button
        className="icon-button"
        title="Open the card in Obsidian"
        aria-label={`Open ${project.name} in Obsidian`}
        onClick={() => void zaruApi.vault.openMemory(project.path)}
      >
        <ExternalLink size={14} />
      </button>
    </li>
  );
}
