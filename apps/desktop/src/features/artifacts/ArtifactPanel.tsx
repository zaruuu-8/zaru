import ReactMarkdown from "react-markdown";
import { Download, PanelRightClose, Save } from "lucide-react";
import {
  checklistArtifactDataSchema,
  codeArtifactDataSchema,
  imageBoardArtifactDataSchema,
  markdownArtifactDataSchema,
  mermaidArtifactDataSchema,
  permissionArtifactDataSchema,
  tableArtifactDataSchema
} from "@zaru/artifact-sdk";
import type { ArtifactRecord } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

export function ArtifactPanel(props: {
  artifact: ArtifactRecord | undefined;
  artifacts: ArtifactRecord[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <aside className="artifact-panel">
      <header>
        <div>
          <p className="eyebrow">Artifact Panel</p>
          <h2>{props.artifact?.title ?? "No artifacts"}</h2>
        </div>
        <button onClick={props.onClose} aria-label="Close artifact panel">
          <PanelRightClose size={18} />
        </button>
      </header>
      <div className="artifact-tabs">
        {props.artifacts.slice(0, 6).map((artifact) => (
          <button
            key={artifact.id}
            className={artifact.id === props.artifact?.id ? "active" : ""}
            title={artifact.title}
            onClick={() => props.onSelect(artifact.id)}
          >
            {artifact.title}
          </button>
        ))}
      </div>
      {props.artifact ? (
        <ArtifactBody artifact={props.artifact} />
      ) : (
        <div className="empty-state">
          Visual results, notes, diagrams and images will appear here.
        </div>
      )}
      {props.artifact && (
        <footer>
          <button
            onClick={() =>
              void zaruApi.artifacts.export({ artifactId: props.artifact!.id, format: "json" })
            }
          >
            <Download size={16} />
            Export
          </button>
          <button
            onClick={() =>
              void zaruApi.memory.create({
                title: props.artifact!.title,
                type: "generalKnowledge",
                markdown: `Saved artifact: ${props.artifact!.title}\n\n\`\`\`json\n${JSON.stringify(props.artifact!.data, null, 2)}\n\`\`\``,
                folder: "00 Inbox",
                status: "active",
                sources: [{ type: "artifact", id: props.artifact!.id }]
              })
            }
          >
            <Save size={16} />
            Save to Brain
          </button>
        </footer>
      )}
    </aside>
  );
}

function ArtifactBody({ artifact }: { artifact: ArtifactRecord }) {
  if (artifact.type === "markdown" || artifact.type === "note") {
    const parsed = markdownArtifactDataSchema.safeParse(artifact.data);
    return (
      <div className="artifact-body markdown">
        {parsed.success ? (
          <ReactMarkdown>{parsed.data.markdown}</ReactMarkdown>
        ) : (
          "Invalid markdown artifact."
        )}
      </div>
    );
  }
  if (artifact.type === "checklist") {
    const parsed = checklistArtifactDataSchema.safeParse(artifact.data);
    return (
      <div className="artifact-body">
        {parsed.success
          ? parsed.data.items.map((item) => (
              <label key={item.id} className="check-row">
                <input type="checkbox" checked={item.done} readOnly />
                {item.text}
              </label>
            ))
          : "Invalid checklist."}
      </div>
    );
  }
  if (artifact.type === "table") {
    const parsed = tableArtifactDataSchema.safeParse(artifact.data);
    return parsed.success ? (
      <div className="artifact-body table-wrap">
        <table>
          <thead>
            <tr>
              {parsed.data.columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parsed.data.rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="artifact-body">Invalid table.</div>
    );
  }
  if (artifact.type === "code") {
    const parsed = codeArtifactDataSchema.safeParse(artifact.data);
    return (
      <pre className="artifact-body code-block">
        <code>{parsed.success ? parsed.data.code : "Invalid code artifact."}</code>
      </pre>
    );
  }
  if (artifact.type === "mermaid") {
    const parsed = mermaidArtifactDataSchema.safeParse(artifact.data);
    return (
      <pre className="artifact-body code-block">
        <code>{parsed.success ? parsed.data.source : "Invalid Mermaid artifact."}</code>
      </pre>
    );
  }
  if (artifact.type === "permission") {
    const parsed = permissionArtifactDataSchema.safeParse(artifact.data);
    return parsed.success ? (
      <div className="artifact-body permission-card">
        <strong>{parsed.data.action}</strong>
        <p>{parsed.data.reason}</p>
        <ul>
          {parsed.data.exactSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
        <small>
          {parsed.data.dataLeavingDevice ? "Data may leave device" : "No data leaves device"}
        </small>
      </div>
    ) : (
      <div className="artifact-body">Invalid permission artifact.</div>
    );
  }
  if (artifact.type === "imageBoard") {
    const parsed = imageBoardArtifactDataSchema.safeParse(artifact.data);
    return (
      <div className="artifact-body image-board">
        {parsed.success
          ? parsed.data.generations.map((item) => (
              <div key={item.id} className="image-tile">
                <span>{item.generationNumber}</span>
                <p>{item.placeholder}</p>
              </div>
            ))
          : "Invalid image board."}
      </div>
    );
  }
  return <pre className="artifact-body code-block">{JSON.stringify(artifact.data, null, 2)}</pre>;
}
