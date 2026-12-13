import { Clapperboard, GraduationCap, LayoutGrid, Link2, ScanSearch, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { ContentStatus } from "@zaru/shared";
import { zaruApi } from "../../app/zaruApi";

const POLL_MS = 5_000;
const mark: Record<string, string> = { pending: "○", done: "✓", failed: "!" };

export function ContentView(props: { onActivityChanged: () => Promise<void> }) {
  const [status, setStatus] = useState<ContentStatus>();
  const [link, setLink] = useState("");
  const [idea, setIdea] = useState("");
  const [styleUrl, setStyleUrl] = useState("");
  const [styleName, setStyleName] = useState("");
  const [channel, setChannel] = useState<string>();
  const [carouselStyle, setCarouselStyle] = useState("");
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  async function refresh() {
    const next = await zaruApi.content.status();
    setStatus(next);
    setChannel((current) => current ?? next.channels[0]?.slug);
  }

  useEffect(() => {
    void refresh();
  }, []);

  // A job runs in the background; poll until it finishes.
  useEffect(() => {
    if (!status?.busy) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [status?.busy]);

  async function act(action: () => Promise<string | boolean>) {
    setError(undefined);
    try {
      const result = await action();
      if (typeof result === "string") setMessage(result);
      await refresh();
      await props.onActivityChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Content action failed.");
    }
  }

  const pending = status?.inbox.filter((item) => item.status === "pending").length ?? 0;

  return (
    <section className="content-view">
      <header>
        <p className="eyebrow">Content · Zaru AI/Content in Obsidian</p>
        <h1>Content pipeline</h1>
        <p className="muted">
          Strategist analyses references and plans the week; Creator drafts carousels. Everything
          lands in Content/Review for you to approve — Zaru never publishes.
        </p>
      </header>
      {error && <div className="operation-error">{error}</div>}
      {status?.busy && <div className="operation-output">⏳ Working: {status.busy}…</div>}
      {message && !status?.busy && <p className="muted">{message}</p>}

      <section className="operation-band">
        <div className="section-heading">
          <Link2 size={18} />
          <div>
            <p className="eyebrow">Inbox · {pending} new</p>
            <h2>References</h2>
          </div>
        </div>
        <form
          className="night-add"
          onSubmit={(event) => {
            event.preventDefault();
            if (!link.trim()) return;
            void act(() => zaruApi.content.addLink(link.trim())).then(() => setLink(""));
          }}
        >
          <input
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder="https://www.instagram.com/reel/…"
            aria-label="Reference link"
          />
          <button type="submit" disabled={!link.trim()}>
            Add
          </button>
        </form>
        {!status?.downloader && (
          <p className="muted">
            Link downloads need yt-dlp (<code>brew install yt-dlp</code>). Without it, save videos into
            Content/Inbox in Obsidian.
          </p>
        )}
        <ul className="night-queue">
          {status?.inbox.map((item) => (
            <li key={item.source} className={`night-${item.status}`}>
              {mark[item.status] ?? "○"} {item.source}
              {item.note ? ` — ${item.note}` : ""}
            </li>
          ))}
        </ul>
        <div className="routine-actions">
          <button disabled={Boolean(status?.busy) || !pending} onClick={() => void act(() => zaruApi.content.run("analyze"))}>
            <ScanSearch size={15} /> Analyse new
          </button>
          <button disabled={Boolean(status?.busy)} onClick={() => void act(() => zaruApi.content.run("plan"))}>
            <LayoutGrid size={15} /> Weekly plan
          </button>
        </div>
      </section>

      <section className="operation-band">
        <div className="section-heading">
          <GraduationCap size={18} />
          <div>
            <p className="eyebrow">Style skills · Zaru AI/Skills</p>
            <h2>Learn a style from a reference</h2>
          </div>
        </div>
        <form
          className="night-add"
          onSubmit={(event) => {
            event.preventDefault();
            if (!styleUrl.trim()) return;
            void act(() =>
              zaruApi.content.run("study", {
                url: styleUrl.trim(),
                ...(styleName.trim() ? { style: styleName.trim() } : {})
              })
            ).then(() => setStyleUrl(""));
          }}
        >
          <input
            value={styleUrl}
            onChange={(event) => setStyleUrl(event.target.value)}
            placeholder="YouTube / Shorts / Reels link"
            aria-label="Reference video link"
          />
          <input
            value={styleName}
            onChange={(event) => setStyleName(event.target.value)}
            placeholder="style name (same name = adds to that style)"
            aria-label="Style name"
          />
          <button type="submit" disabled={Boolean(status?.busy) || !styleUrl.trim()}>
            Learn
          </button>
        </form>
        <p className="muted">
          Downloads the video, measures cuts and speech pace, has Opus break it down, then builds or
          updates the style skill. More references of the same style make the skill sharper.
        </p>
      </section>

      <section className="operation-band">
        <div className="section-heading">
          <Sparkles size={18} />
          <div>
            <p className="eyebrow">Creator</p>
            <h2>Carousel from an idea</h2>
          </div>
        </div>
        <select value={channel} onChange={(event) => setChannel(event.target.value)} aria-label="Channel">
          {status?.channels.map((item) => (
            <option key={item.slug} value={item.slug}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          value={carouselStyle}
          onChange={(event) => setCarouselStyle(event.target.value)}
          aria-label="Carousel style"
        >
          <option value="">Simple template</option>
          {status?.styles?.map((name) => (
            <option key={name} value={name}>
              Style: {name}
            </option>
          ))}
        </select>
        <textarea
          rows={2}
          value={idea}
          onChange={(event) => setIdea(event.target.value)}
          placeholder="5 AI-инструментов, которые экономят студенту-инженеру 10 часов в неделю"
          aria-label="Carousel idea"
        />
        <button
          disabled={Boolean(status?.busy) || idea.trim().length < 5}
          onClick={() =>
            void act(() =>
              zaruApi.content.run("carousel", {
                idea: idea.trim(),
                ...(channel ? { channel } : {}),
                ...(carouselStyle ? { style: carouselStyle } : {})
              })
            ).then(() => setIdea(""))
          }
        >
          <Clapperboard size={15} /> Create carousel
        </button>
      </section>

      <section className="operation-band">
        <div className="section-heading">
          <Clapperboard size={18} />
          <div>
            <p className="eyebrow">Ready for your review</p>
            <h2>Drafts</h2>
          </div>
        </div>
        {!status?.review.length && <p className="muted">No drafts yet.</p>}
        <ul className="night-queue">
          {status?.review.map((folder) => (
            <li key={folder} className="path-value">
              {folder}
            </li>
          ))}
        </ul>
        <p className="muted">
          Channels: {status?.channels.map((item) => item.name).join(", ") || "—"} · edit profiles in
          Content/Channels.
        </p>
      </section>
    </section>
  );
}
