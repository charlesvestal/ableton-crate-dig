/** archive.org: build search and metadata URLs, and parse their responses. Pure. */

import type { ArchiveFilters, DigRecord } from "../model.js";
import { archiveCrate, archiveStyle, decadeRange } from "./filters.js";
import { formatDuration } from "./freesound.js";
import { licenseName } from "./license.js";

const BASE = "https://archive.org";
const FIELDS = ["identifier", "title", "creator", "year", "date", "publisher"];

/**
 * advancedsearch.php URL for the filters. `page` counts from 1, in pages of `rows`.
 * `sort` is an optional sort such as "identifier desc". A crate that no longer exists
 * searches Great 78; a style counts only in the 78s crates. `subjects` match any of them;
 * `words` must all appear.
 */
export function archiveSearchUrl(filters: ArchiveFilters, page: number, rows: number, sort?: string): string {
  const terms: string[] = [];
  const crate = archiveCrate(filters.collection);
  terms.push(crate.query ?? `collection:${crate.id}`);
  terms.push("mediatype:audio");
  if (filters.publicDomain) terms.push(PUBLIC_DOMAIN);
  const range = decadeRange(filters.decade);
  if (range) terms.push(`year:[${range[0]} TO ${range[1]}]`);
  const style = archiveStyle(filters);
  if (style) terms.push(`(${style.terms.map((t) => `subject:"${t}"`).join(" OR ")})`);
  const subjects = (filters.subjects ?? []).map(clean).filter(Boolean);
  if (subjects.length) terms.push(`(${subjects.map((t) => `subject:"${t}"`).join(" OR ")})`);
  const word = clean(filters.word);
  if (word) terms.push(`(subject:"${word}" OR title:"${word}")`);
  // A quoted phrase with no field searches the item's title, creator, subject and description.
  for (const w of (filters.words ?? []).map(clean).filter(Boolean)) terms.push(`"${w}"`);

  const parts = [`q=${encodeURIComponent(terms.join(" AND "))}`];
  for (const f of FIELDS) parts.push(`${encodeURIComponent("fl[]")}=${f}`);
  parts.push(`rows=${rows}`, `page=${page}`);
  if (sort) parts.push(`${encodeURIComponent("sort[]")}=${encodeURIComponent(sort)}`);
  parts.push("output=json");
  return `${BASE}/advancedsearch.php?${parts.join("&")}`;
}

/** Items whose licence URL is CC0 or the Public Domain Mark (http or https). */
const PUBLIC_DOMAIN = "licenseurl:(*publicdomain\\/zero* OR *publicdomain\\/mark*)";

/** A word or phrase without quotes, which would end the phrase. */
function clean(text: string): string {
  return text.replace(/"/g, "").trim();
}

/** The number of matches and the identifiers on this page. */
export function parseArchiveSearch(json: unknown): { total: number; identifiers: string[] } {
  const response = obj(obj(json).response);
  const total = typeof response.numFound === "number" ? response.numFound : 0;
  const docs = Array.isArray(response.docs) ? response.docs : [];
  const identifiers = docs.map((d) => obj(d).identifier).filter((id): id is string => typeof id === "string");
  return { total, identifiers };
}

export function metadataUrl(id: string): string {
  return `${BASE}/metadata/${encodeURIComponent(id)}`;
}

/**
 * A record from a /metadata/{id} response, or null if the item has no MP3.
 *
 * In a 78s crate (or with no crate given) an item is one side: the first VBR MP3, with the
 * item's title. In other crates an item is an album or a series of shows, so `random`
 * picks one of its MP3s, and the file's title is the record's title, with the album or
 * series, the licence and the length as the detail. A file title without letters (a
 * code such as "130211_01") gives way to the item's title. With `maxSeconds`, only files
 * of a known length up to that many seconds are picked.
 */
export function parseArchiveItem(
  json: unknown,
  options: { collection?: string; random?: () => number; maxSeconds?: number } = {},
): DigRecord | null {
  const root = obj(json);
  const meta = obj(root.metadata);
  const id = first(meta.identifier);
  if (!id) return null;
  const files = (Array.isArray(root.files) ? root.files : []).map(obj);
  const name = (f: Record<string, unknown>) => (typeof f.name === "string" ? f.name : "");
  const multiTrack = options.collection !== undefined && !archiveCrate(options.collection).is78;

  let mp3: Record<string, unknown> | undefined;
  if (multiTrack) {
    const isMp3 = (f: Record<string, unknown>) => /\.mp3$/i.test(name(f));
    const vbr = files.filter((f) => f.format === "VBR MP3" && isMp3(f));
    const originals = files.filter((f) => f.source === "original" && isMp3(f));
    let choices = vbr.length ? vbr : originals.length ? originals : files.filter(isMp3);
    const max = options.maxSeconds;
    if (max !== undefined) {
      choices = choices.filter((f) => {
        const seconds = lengthSeconds(first(f.length));
        return seconds !== null && seconds > 0 && seconds <= max;
      });
    }
    if (choices.length) {
      const random = options.random ?? Math.random;
      mp3 = choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
    }
  } else {
    mp3 = files.find((f) => f.format === "VBR MP3" && name(f)) ?? files.find((f) => /\.mp3$/i.test(name(f)));
  }
  if (!mp3) return null;

  const download = (file: string) => `${BASE}/download/${id}/${encodeURIComponent(file)}`;
  const year = first(meta.year) || (/^\d{4}/.exec(first(meta.date))?.[0] ?? "");
  const hasThumb = files.some((f) => name(f) === "__ia_thumb.jpg");
  // Great 78 items list the performer first, then the songwriters.
  const artist = strings(meta.creator)[0] ?? "";
  const itemTitle = unquote(first(meta.title));

  const record: DigRecord = {
    source: "archive",
    id,
    artist,
    title: itemTitle,
    year,
    label: first(meta.publisher),
    cover: hasThumb ? download("__ia_thumb.jpg") : `${BASE}/services/img/${id}`,
    pageUrl: `${BASE}/details/${id}`,
    audioUrl: download(name(mp3)),
  };
  if (multiTrack) {
    const named = trackTitle(first(mp3.title), artist);
    const fileTitle = /\p{L}/u.test(named) ? named : "";
    const album = first(mp3.album) || itemTitle;
    const license = first(meta.licenseurl);
    const seconds = lengthSeconds(first(mp3.length));
    if (fileTitle) record.title = fileTitle;
    // The album only when it says more than the title (a one-track release repeats it); a length of 0 is unknown.
    const showAlbum = fileTitle && album.toLowerCase() !== fileTitle.toLowerCase();
    const detail = [showAlbum ? album : "", license ? licenseName(license) : "", seconds ? formatDuration(seconds) : ""];
    record.detail = detail.filter(Boolean).join(" · ");
    if (license) record.license = license;
  }
  if (options.collection !== undefined) record.collection = archiveCrate(options.collection).id;
  return record;
}

/** "1. Artist - Song" -> "Song": drops a leading track number and the item's artist. */
function trackTitle(title: string, artist: string): string {
  let t = title.replace(/^\s*\d{1,3}\s*[.)\-–]\s*/, "").trim();
  const a = artist.trim().toLowerCase();
  if (a && t.toLowerCase().startsWith(`${a} - `)) t = t.slice(a.length + 3).trim();
  return t;
}

/** A file's length: "180.5" seconds or "03:00"; null if neither. */
function lengthSeconds(length: string): number | null {
  if (/^\d+(\.\d+)?$/.test(length)) return Number(length);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(\.\d+)?$/.exec(length);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** archive.org fields can be a string, a number or an array of them. */
function strings(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [v];
  return list
    .filter((x) => typeof x === "string" || typeof x === "number")
    .map((x) => String(x).trim())
    .filter(Boolean);
}

function first(v: unknown): string {
  return strings(v)[0] ?? "";
}

/** Some catalogue titles are wrapped in quotes ("The Glory of the Yankee Navy March"). */
function unquote(title: string): string {
  const match = /^["“](.*)["”]$/.exec(title.trim());
  return match && !/["“”]/.test(match[1]) ? match[1].trim() : title;
}

