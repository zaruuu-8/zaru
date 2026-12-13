import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BrowserWindow } from "electron";

/**
 * Renders self-contained HTML pages (carousel slides) to PNG with an invisible,
 * offscreen window: no network, no scripts, exact pixel size.
 */
export async function renderHtmlToPng(pages: string[], width = 1080, height = 1350): Promise<Buffer[]> {
  const window = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: { offscreen: true, javascript: false, sandbox: true, contextIsolation: true }
  });
  // Pages are loaded from a temp file: data: URLs stop at ~2 MB, and slides embed photos.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-render-"));
  try {
    const images: Buffer[] = [];
    for (const [index, html] of pages.entries()) {
      const file = path.join(dir, `slide-${index + 1}.html`);
      await fs.writeFile(file, html, "utf8");
      await window.loadFile(file);
      // Let fonts settle before capturing.
      await new Promise((resolve) => setTimeout(resolve, 150));
      let image = await window.webContents.capturePage({ x: 0, y: 0, width, height });
      if (image.getSize().width !== width) image = image.resize({ width, height, quality: "best" });
      images.push(image.toPNG());
    }
    return images;
  } finally {
    window.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
