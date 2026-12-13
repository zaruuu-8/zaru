import { useState } from "react";
import { ExternalLink, FilePlus, LockKeyhole, Search, Trash2 } from "lucide-react";
import type { MemoryDocument, MemorySearchResult } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";
import { ProjectsPanel } from "./ProjectsPanel";

export function BrainView(props: {
  initialResults: MemorySearchResult[];
  onSearch: (query: string) => Promise<void>;
}) {
  const [query, setQuery] = useState("study assistant");
  const [results, setResults] = useState<MemorySearchResult[]>(props.initialResults);
  const [selected, setSelected] = useState<MemoryDocument | undefined>();
  const [draft, setDraft] = useState("Zaru's Brain is ready. This note was created locally.");

  async function runSearch(nextQuery = query) {
    const found = await zaruApi.memory.search({ query: nextQuery, limit: 12 });
    setResults(found);
    await props.onSearch(nextQuery);
  }

  async function createNote() {
    const note = await zaruApi.memory.create({
      title: `Local note ${new Date().toLocaleTimeString()}`,
      type: "generalKnowledge",
      markdown: draft,
      folder: "Inbox",
      status: "active",
      sources: [{ type: "manual", id: "brain-view", label: "Brain view" }]
    });
    setSelected(note);
    await runSearch(note.title);
  }

  async function openMemory(path: string) {
    setSelected(await zaruApi.memory.read(path));
  }

  async function deleteSelected() {
    if (!selected) return;
    await zaruApi.memory.remove(selected.path);
    setSelected(undefined);
    await runSearch(query);
  }

  return (
    <section className="content-view brain-view">
      <header>
        <p className="eyebrow">Obsidian-compatible Brain</p>
        <h1>User-owned memory</h1>
        <p className="muted">
          Markdown notes use frontmatter, safe local paths, searchable excerpts and source metadata.
        </p>
      </header>
      <ProjectsPanel />
      <div className="brain-grid">
        <div className="brain-search">
          <form
            className="search-box"
            onSubmit={(event) => {
              event.preventDefault();
              void runSearch();
            }}
          >
            <Search size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search your Brain..."
            />
            <button type="submit">Search</button>
          </form>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="New Brain note text"
          />
          <button className="primary-action" onClick={createNote}>
            <FilePlus size={16} />
            Create local note
          </button>
          <div className="result-list">
            {results.length ? (
              results.map((result) => (
                <button key={result.path} onClick={() => void openMemory(result.path)}>
                  <strong>{result.title}</strong>
                  <span>{result.excerpt}</span>
                  <small>
                    {result.sensitive && (
                      <>
                        <LockKeyhole size={11} /> private ·{" "}
                      </>
                    )}
                    {result.matchedBy} · score {result.score.toFixed(2)}
                  </small>
                </button>
              ))
            ) : (
              <div className="empty-state">No matching memories were found.</div>
            )}
          </div>
        </div>
        <article className="memory-detail">
          {selected ? (
            <>
              <header>
                <div>
                  <p className="eyebrow">Memory Detail</p>
                  <h2>{selected.title}</h2>
                </div>
                <div className="button-row">
                  <button
                    onClick={() => void zaruApi.vault.openMemory(selected.path)}
                    aria-label="Open selected memory in Obsidian"
                    title="Open in Obsidian"
                  >
                    <ExternalLink size={16} />
                  </button>
                  {selected.path.startsWith("Zaru AI/") && (
                    <button
                      onClick={deleteSelected}
                      aria-label="Move selected Zaru memory to trash"
                      title="Move to Zaru AI trash"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </header>
              <pre>{selected.markdown}</pre>
            </>
          ) : (
            <div className="empty-state">
              Select a memory to inspect source, confidence and editable Markdown.
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
