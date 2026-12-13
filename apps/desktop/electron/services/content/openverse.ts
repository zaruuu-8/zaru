import fs from "node:fs/promises";
import path from "node:path";

/**
 * Openly licensed photos from Openverse (Flickr, Wikimedia and other archives).
 * Only licences that allow adapting the image (text overlays, crops) are used:
 * CC0, Public Domain Mark, CC BY, CC BY-SA. ND and NC licences are excluded.
 */
export interface OpenPhoto {
  id: string;
  title: string;
  creator: string;
  license: string;
  licenseVersion: string;
  width: number;
  height: number;
  url: string;
  thumbnail: string;
  landingUrl: string;
  /** Ready-made credit line ("Photo by X, CC BY 2.0, via Flickr"). */
  attribution: string;
}

const ALLOWED_LICENSES = "cc0,pdm,by,by-sa";
const API = "https://api.openverse.org/v1/images/";

interface OpenverseResult {
  id: string;
  title?: string;
  creator?: string;
  license?: string;
  license_version?: string;
  width?: number;
  height?: number;
  url?: string;
  thumbnail?: string;
  foreign_landing_url?: string;
  attribution?: string;
  provider?: string;
}

export async function searchPhotos(
  query: string,
  options: { limit?: number; minHeight?: number; minWidth?: number } = {}
): Promise<OpenPhoto[]> {
  const words = query.trim().split(/\s+/);
  // Openverse matches strictly; a long query often returns nothing, so also try shorter ones.
  const variants = [...new Set([query, words.slice(0, 2).join(" "), words.slice(-2).join(" ")])].filter(Boolean);
  const results: OpenverseResult[] = [];
  for (const variant of variants) {
    const params = new URLSearchParams({ q: variant, license: ALLOWED_LICENSES, page_size: "40", mature: "false" });
    const response = await fetch(`${API}?${params}`, { headers: { Accept: "application/json" } }).catch(() => undefined);
    if (!response?.ok) continue;
    const data = (await response.json()) as { results?: OpenverseResult[] };
    for (const item of data.results ?? []) if (!results.some((known) => known.id === item.id)) results.push(item);
    if (results.length >= (options.limit ?? 8) * 4) break;
  }
  const minHeight = options.minHeight ?? 1000;
  const minWidth = options.minWidth ?? 700;
  return results
    .filter((item) => item.url && item.thumbnail && (item.width ?? 0) >= minWidth && (item.height ?? 0) >= minHeight)
    .slice(0, options.limit ?? 8)
    .map((item) => ({
      id: item.id,
      title: item.title ?? "",
      creator: item.creator ?? "unknown",
      license: item.license ?? "",
      licenseVersion: item.license_version ?? "",
      width: item.width ?? 0,
      height: item.height ?? 0,
      url: item.url!,
      thumbnail: item.thumbnail!,
      landingUrl: item.foreign_landing_url ?? item.url!,
      attribution:
        item.attribution ??
        `"${item.title ?? "Photo"}" by ${item.creator ?? "unknown"}, ${(item.license ?? "").toUpperCase()} ${item.license_version ?? ""}, via ${item.provider ?? "Openverse"}`
    }));
}

/** Downloads a photo (full size, falling back to the thumbnail) and returns the local path. */
export async function downloadPhoto(photo: OpenPhoto, dir: string, name: string, thumbnail = false): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, `${name}.jpg`);
  for (const url of thumbnail ? [photo.thumbnail] : [photo.url, photo.thumbnail]) {
    try {
      const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 5_000) continue;
      await fs.writeFile(target, bytes);
      return target;
    } catch {
      // try the next source
    }
  }
  throw new Error(`Could not download photo ${photo.id}.`);
}
