/** Wikimedia Commons: build the search URL and parse its response. Pure. */

import { VERSION, type DigRecord, type WikimediaFilters } from "../model.js";
import { formatDuration } from "./freesound.js";

const API = "https://commons.wikimedia.org/w/api.php";

/**
 * Wikimedia asks API clients to name themselves. A browser can't set User-Agent, so the
 * page sends Api-User-Agent, which Commons allows from other sites.
 */
export const WIKIMEDIA_HEADERS: Readonly<Record<string, string>> = {
  "Api-User-Agent": `CrateDig/${VERSION} (https://github.com/charlesvestal)`,
};

/**
 * Audio files, without MIDI, and without Lingua Libre's word recordings or files of 100 KB
 * or less: about a million single-word pronunciations would otherwise fill most digs.
 */
const AUDIO = "filetype:audio -filemime:audio/midi -hastemplate:Lingua_Libre_record filesize:>100";

/**
 * Public domain or CC0, from the files' structured data: copyright status "public domain"
 * (P6216 = Q19652) or licence CC0 (P275 = Q6938433).
 */
const PUBLIC_DOMAIN = "haswbstatement:P6216=Q19652|P275=Q6938433";

const METADATA = ["LicenseShortName", "LicenseUrl", "Artist", "DateTimeOriginal", "ObjectName", "ImageDescription"];

/** MIME types a browser or Live can play. Commons gives Ogg files as application/ogg. */
const AUDIO_TYPES = new Set([
  "audio/ogg",
  "application/ogg",
  "audio/x-wav",
  "audio/wav",
  "audio/flac",
  "audio/x-flac",
  "audio/mpeg",
  "audio/webm",
]);

/** Music: the "Audio files of music" category and its subcategories (about 16,000 public domain files). */
const MUSIC = 'deepcategory:"Audio files of music"';

/**
 * The search text for the filters. Anything but "any" counts as public domain only. A
 * genre's category tree, if given, replaces the music tree it sits under (Commons allows
 * only a few deepcategory searches in one query, and none with "or"). A decade searches the "Audio files of the 1920s" category tree (thin: Commons dates few
 * files this way). Each of `words` must match; a phrase is quoted.
 */
export function wikimediaQuery(filters: WikimediaFilters): string {
  const parts = [AUDIO];
  if (filters.license !== "any") parts.push(PUBLIC_DOMAIN);
  const category = filters.category?.replace(/"/g, "").trim();
  if (category) parts.push(`deepcategory:"${category}"`);
  else if (filters.music) parts.push(MUSIC);
  const decade = /^\d{3}0s$/.test(filters.decade ?? "") ? filters.decade : "";
  if (decade) parts.push(`deepcategory:"Audio files of the ${decade}"`);
  const word = filters.word.replace(/"/g, "").trim();
  if (word) parts.push(word);
  for (const w of filters.words ?? []) {
    const text = w.replace(/"/g, "").trim();
    if (text) parts.push(/\s/.test(text) ? `"${text}"` : text);
  }
  return parts.join(" ");
}

/**
 * One request that finds `limit` random matching files, with their file info and the number
 * of matches. A random sort reaches every match, so there is no offset to pick (search
 * stops at offset 10,000). Commons' cache answers a repeated URL with the same files, so
 * `requestId` should differ for each search.
 */
export function wikimediaSearchUrl(filters: WikimediaFilters, limit: number, requestId: string): string {
  const params: [string, string][] = [
    ["action", "query"],
    ["format", "json"],
    ["formatversion", "2"],
    ["origin", "*"],
    ["generator", "search"],
    ["gsrnamespace", "6"],
    ["gsrsearch", wikimediaQuery(filters)],
    ["gsrlimit", String(limit)],
    ["gsrsort", "random"],
    ["gsrinfo", "totalhits"],
    ["prop", "imageinfo"],
    ["iiprop", "url|mime|size|extmetadata"],
    ["iiextmetadatafilter", METADATA.join("|")],
    ["requestid", requestId],
  ];
  return `${API}?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/** The number of matches and the file pages, in search order. */
export function parseWikimediaSearch(json: unknown): { total: number; files: any[] } {
  const query = obj(obj(json).query);
  const info = obj(query.searchinfo);
  const total = typeof info.totalhits === "number" ? info.totalhits : 0;
  const pages = Array.isArray(query.pages) ? query.pages.filter((p) => p && typeof p === "object") : [];
  const index = (p: unknown) => (typeof obj(p).index === "number" ? (obj(p).index as number) : 0);
  return { total, files: [...pages].sort((a, b) => index(a) - index(b)) };
}

/** Text from Commons' HTML: no tags, entities decoded, spaces tidied. */
export function stripHtml(html: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === "#") {
        const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
      }
      return named[code.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether a Commons licence name is public domain or CC0 ("Public domain", "PD-US", "CC0"). */
export function isPublicDomain(licenseShortName: string): boolean {
  return /^(public domain|pd\b|pd-|cc0|cc-zero)/i.test(licenseShortName.trim());
}

/**
 * A record from one file page, or null if it isn't playable audio (MIDI, video) or, with
 * `publicDomainOnly`, its licence isn't public domain or CC0.
 */
export function parseWikimediaFile(page: unknown, publicDomainOnly = false): DigRecord | null {
  const p = obj(page);
  const info = obj(Array.isArray(p.imageinfo) ? p.imageinfo[0] : undefined);
  const mime = str(info.mime).split(";")[0].trim().toLowerCase();
  const url = str(info.url);
  if (!AUDIO_TYPES.has(mime) || !/^https:\/\//.test(url)) return null;
  const meta = obj(info.extmetadata);
  const field = (name: string) => stripHtml(str(obj(meta[name]).value));

  const licenseShort = field("LicenseShortName");
  if (publicDomainOnly && !isPublicDomain(licenseShort)) return null;
  const licenseUrl = str(obj(meta.LicenseUrl).value).trim();
  const fileName = str(p.title).replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "");
  const duration = typeof info.duration === "number" ? formatDuration(info.duration) : "";
  const id = typeof p.pageid === "number" ? String(p.pageid) : str(p.title);

  const record: DigRecord = {
    source: "wikimedia",
    id,
    artist: field("Artist"),
    title: field("ObjectName") || fileName,
    year: /\b(\d{4})\b/.exec(field("DateTimeOriginal"))?.[1] ?? "",
    label: "Wikimedia Commons",
    detail: [licenseShort, duration].filter(Boolean).join(" · "),
    pageUrl: str(info.descriptionurl) || `https://commons.wikimedia.org/wiki/${encodeURIComponent(str(p.title))}`,
    // Drop Commons' tracking parameters.
    audioUrl: url.split("?")[0],
  };
  const license = licenseUrl || licenseShort;
  if (license) record.license = license;
  return record;
}

function obj(v: unknown): Record<string, any> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
