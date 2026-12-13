import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BrowserWindow } from "electron";

/** Prints a self-contained HTML page (a CV) to an A4 PDF with an invisible window: no network, no scripts. */
export async function renderHtmlToPdf(html: string): Promise<Buffer> {
  const window = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-pdf-"));
  try {
    const file = path.join(dir, "page.html");
    await fs.writeFile(file, html, "utf8");
    await window.loadFile(file);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return await window.webContents.printToPDF({ pageSize: "A4", printBackground: true, preferCSSPageSize: true });
  } finally {
    window.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
