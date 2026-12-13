import type { ChannelProfile } from "./contentVault.js";

export interface CarouselSlide {
  kind: "cover" | "content" | "cta";
  heading: string;
  body: string;
}

export interface CarouselSpec {
  title: string;
  slides: CarouselSlide[];
  caption: string;
  hashtags: string[];
}

export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1350;

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** **bold** in slide text becomes accent-coloured emphasis. */
function richText(text: string): string {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<em class="accent">$1</em>');
}

/**
 * One self-contained HTML page per slide (no network, system fonts), sized for a
 * 4:5 Instagram carousel and coloured from the channel profile.
 */
export function renderCarouselHtml(spec: CarouselSpec, channel: ChannelProfile): string[] {
  const { background, text, accent } = channel.colors;
  const total = spec.slides.length;
  const english = channel.language.toLowerCase().startsWith("en");
  return spec.slides.map((slide, index) => {
    const number = String(index + 1).padStart(2, "0");
    const headingSize =
      slide.kind === "cover" ? Math.max(84, 128 - slide.heading.length * 1.2) : Math.max(64, 92 - slide.heading.length * 0.7);
    return `<!doctype html>
<html lang="${escapeHtml(channel.language)}">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${SLIDE_WIDTH}px; height: ${SLIDE_HEIGHT}px; overflow: hidden; }
  body {
    background: ${background};
    color: ${text};
    font-family: -apple-system, "SF Pro Display", "Helvetica Neue", Inter, Arial, sans-serif;
    display: flex; flex-direction: column; padding: 96px 88px 80px;
    -webkit-font-smoothing: antialiased;
  }
  .top { display: flex; justify-content: space-between; align-items: center; font-size: 30px; opacity: 0.7; letter-spacing: 0.02em; }
  .bar { width: 120px; height: 10px; background: ${accent}; border-radius: 5px; margin: 72px 0 48px; }
  .main { flex: 1; display: flex; flex-direction: column; justify-content: center; padding-bottom: 60px; }
  h1 { font-size: ${Math.round(headingSize)}px; line-height: 1.06; font-weight: 800; letter-spacing: -0.02em; }
  p { font-size: ${slide.kind === "cover" ? 42 : 46}px; line-height: 1.38; margin-top: 44px; opacity: 0.9; white-space: pre-line; }
  .accent { color: ${accent}; font-style: normal; }
  .num { font-size: 34px; font-weight: 700; color: ${accent}; margin-bottom: 28px; }
  .bottom { display: flex; justify-content: space-between; align-items: center; font-size: 30px; opacity: 0.75; }
  .dots { display: flex; gap: 12px; }
  .dot { width: 14px; height: 14px; border-radius: 7px; background: ${text}; opacity: 0.25; }
  .dot.on { opacity: 1; background: ${accent}; }
  .swipe { color: ${accent}; font-weight: 600; }
  ${slide.kind === "cta" ? `.main { align-items: flex-start; } h1 { color: ${accent}; }` : ""}
</style>
</head>
<body>
  <div class="top"><span>${escapeHtml(channel.name)}</span><span>${number}/${String(total).padStart(2, "0")}</span></div>
  <div class="bar"></div>
  <div class="main">
    ${slide.kind === "content" ? `<div class="num">${number}</div>` : ""}
    <h1>${richText(slide.heading)}</h1>
    ${slide.body ? `<p>${richText(slide.body)}</p>` : ""}
  </div>
  <div class="bottom">
    <div class="dots">${spec.slides.map((_, dot) => `<span class="dot${dot === index ? " on" : ""}"></span>`).join("")}</div>
    <span class="swipe">${index < total - 1 ? (english ? "swipe →" : "листай →") : english ? "save ✦" : "сохрани ✦"}</span>
  </div>
</body>
</html>`;
  });
}
