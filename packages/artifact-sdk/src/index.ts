import { z } from "zod";
import { type ArtifactRecord, createId, nowIso } from "@zaru/shared";

export const markdownArtifactDataSchema = z.object({
  markdown: z.string()
});

export const checklistArtifactDataSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      done: z.boolean()
    })
  )
});

export const tableArtifactDataSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(z.string()))
});

export const codeArtifactDataSchema = z.object({
  language: z.string(),
  filename: z.string().optional(),
  code: z.string()
});

export const mermaidArtifactDataSchema = z.object({
  source: z.string()
});

export const progressArtifactDataSchema = z.object({
  currentStep: z.string(),
  completedSteps: z.array(z.string()),
  pendingSteps: z.array(z.string())
});

export const permissionArtifactDataSchema = z.object({
  requestId: z.string(),
  action: z.string(),
  reason: z.string(),
  risk: z.enum(["safe", "confirm", "restricted"]),
  dataLeavingDevice: z.boolean(),
  exactSteps: z.array(z.string())
});

export const searchResultsArtifactDataSchema = z.object({
  query: z.string(),
  demo: z.boolean(),
  sources: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      url: z.string().url(),
      domain: z.string(),
      excerpt: z.string(),
      accessedAt: z.string()
    })
  )
});

export const imageBoardArtifactDataSchema = z.object({
  projectId: z.string(),
  generations: z.array(
    z.object({
      id: z.string(),
      generationNumber: z.number(),
      prompt: z.string(),
      favourite: z.boolean(),
      placeholder: z.string()
    })
  )
});

export type MarkdownArtifactData = z.infer<typeof markdownArtifactDataSchema>;
export type ChecklistArtifactData = z.infer<typeof checklistArtifactDataSchema>;
export type TableArtifactData = z.infer<typeof tableArtifactDataSchema>;
export type CodeArtifactData = z.infer<typeof codeArtifactDataSchema>;
export type MermaidArtifactData = z.infer<typeof mermaidArtifactDataSchema>;

export function createDemoArtifacts(conversationId: string): ArtifactRecord[] {
  const timestamp = nowIso();
  return [
    {
      id: createId("artifact"),
      conversationId,
      type: "markdown",
      title: "AI Study Assistant Launch Plan",
      version: 1,
      status: "complete",
      data: {
        markdown:
          "# AI Study Assistant Launch Plan\n\n## Positioning\nA focused study partner for students who need better recall, planning and feedback.\n\n## Launch Phases\n1. Validate with 12 learners.\n2. Ship a private beta.\n3. Publish three proof-based case studies.\n4. Expand into creator-led study communities.\n\n## Risk Controls\n- Keep student data local by default.\n- Mark generated study material clearly.\n- Ask before saving long-term memories."
      },
      createdAt: timestamp,
      updatedAt: timestamp
    },
    {
      id: createId("artifact"),
      conversationId,
      type: "checklist",
      title: "Launch Checklist",
      version: 1,
      status: "complete",
      data: {
        items: [
          { id: "item_research", text: "Interview first 12 target users", done: true },
          { id: "item_beta", text: "Prepare beta onboarding script", done: false },
          { id: "item_metrics", text: "Define activation and retention metrics", done: false },
          { id: "item_privacy", text: "Write privacy explanation in plain language", done: false }
        ]
      },
      createdAt: timestamp,
      updatedAt: timestamp
    },
    {
      id: createId("artifact"),
      conversationId,
      type: "mermaid",
      title: "Roadmap",
      version: 1,
      status: "complete",
      data: {
        source:
          "flowchart LR\n  A[Discovery] --> B[Private beta]\n  B --> C[Case studies]\n  C --> D[Community launch]\n  D --> E[Provider integrations]"
      },
      createdAt: timestamp,
      updatedAt: timestamp
    },
    {
      id: createId("artifact"),
      conversationId,
      type: "permission",
      title: "Suggested Memory Permission",
      version: 1,
      status: "draft",
      data: {
        requestId: createId("permission"),
        action: "Save a project memory",
        reason: "Zaru noticed a recurring project context that may help future conversations.",
        risk: "confirm",
        dataLeavingDevice: false,
        exactSteps: ["Create a Markdown memory in the local Brain", "Link it to this conversation"]
      },
      createdAt: timestamp,
      updatedAt: timestamp
    }
  ];
}

export function artifactToText(artifact: ArtifactRecord): string {
  if (artifact.type === "markdown" || artifact.type === "note") {
    const parsed = markdownArtifactDataSchema.safeParse(artifact.data);
    return parsed.success ? parsed.data.markdown : JSON.stringify(artifact.data, null, 2);
  }
  if (artifact.type === "checklist") {
    const parsed = checklistArtifactDataSchema.safeParse(artifact.data);
    return parsed.success
      ? parsed.data.items.map((item) => `${item.done ? "[x]" : "[ ]"} ${item.text}`).join("\n")
      : JSON.stringify(artifact.data, null, 2);
  }
  if (artifact.type === "table") {
    const parsed = tableArtifactDataSchema.safeParse(artifact.data);
    return parsed.success
      ? [parsed.data.columns.join(","), ...parsed.data.rows.map((row) => row.join(","))].join("\n")
      : JSON.stringify(artifact.data, null, 2);
  }
  if (artifact.type === "code") {
    const parsed = codeArtifactDataSchema.safeParse(artifact.data);
    return parsed.success ? parsed.data.code : JSON.stringify(artifact.data, null, 2);
  }
  if (artifact.type === "mermaid") {
    const parsed = mermaidArtifactDataSchema.safeParse(artifact.data);
    return parsed.success ? parsed.data.source : JSON.stringify(artifact.data, null, 2);
  }
  return JSON.stringify(artifact.data, null, 2);
}
