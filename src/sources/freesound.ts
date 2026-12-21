/** Freesound: build the search URL and parse its response. Pure. */

import type { DigRecord, FreesoundFilters } from "../model.js";
import { licenseName } from "./license.js";

const SEARCH = "https://freesound.org/apiv2/search/text/";
const FIELDS = "id,name,username,license,duration,previews,images,url,tags,type,filesize";
const SOUNDS = "https://freesound.org/apiv2/sounds/";
/** Previews in order of preference. They are public: fetching them needs no token. */
const PREVIEWS = ["preview-hq-mp3", "preview-lq-mp3", "preview-hq-ogg", "preview-lq-ogg"];

/**
 * search/text URL. `page` counts from 1. The key goes in the `token` parameter; with no key
 * (logged in), it is left out and the login goes in the Authorization header.
 */
export function freesoundSearchUrl(
  filters: FreesoundFilters,
  key: string,
  page: number,
  pageSize: number,
  sort?: string,
): string {
  const params: [string, string][] = [["query", filters.word.trim()]];
  const filter: string[] = [];
  const max = filters.maxSeconds.trim();
  if (/^\d+(\.\d+)?$/.test(max)) filter.push(`duration:[0 TO ${max}]`);
  if (filters.license === "cc0") filter.push('license:"Creative Commons 0"');
  if (filter.length) params.push(["filter", filter.join(" ")]);
  params.push(["fields", FIELDS], ["page_size", String(pageSize)], ["page", String(page)]);
  if (sort) params.push(["sort", sort]);
  if (key) params.push(["token", key]);
  return `${SEARCH}?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/** The number of matches and the raw results on this page. */
export function parseFreesoundSearch(json: unknown): { count: number; results: unknown[] } {
  const root = obj(json);
  return {
    count: typeof root.count === "number" ? root.count : 0,
    results: Array.isArray(root.results) ? root.results : [],
  };
}

/** 83.75 -> "1:24". */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Tags that say a sound is a loop: "loop", "loops", "looped", "drum-loop", "seamless-loop". */
const LOOP_TAG = /^(.+-)?loop(s|ed|able|ing)?$/i;

/** A record from one search result, or null if it has no id or no preview. */
export function parseFreesoundSound(json: unknown): DigRecord | null {
  const s = obj(json);
  if (typeof s.id !== "number" && !(typeof s.id === "string" && s.id)) return null;
  const id = String(s.id);
  const previews = obj(s.previews);
  const audioUrl = PREVIEWS.map((k) => str(previews[k])).find(Boolean);
  if (!audioUrl) return null;

  const license = str(s.license);
  const duration = typeof s.duration === "number" ? formatDuration(s.duration) : "";
  const cover = str(obj(s.images).waveform_m);
  const record: DigRecord = {
    source: "freesound",
    id,
    artist: str(s.username),
    title: str(s.name).trim().replace(/\.(wav|aiff?|flac|mp3|ogg|m4a)$/i, ""),
    year: "",
    label: "Freesound",
    detail: [licenseName(license), duration].filter(Boolean).join(" · "),
    license,
    pageUrl: str(s.url) || `https://freesound.org/s/${id}/`,
    audioUrl,
  };
  if (cover) record.cover = cover;
  const type = str(s.type).trim().toLowerCase();
  if (type) record.fileType = type;
  if (typeof s.filesize === "number" && Number.isFinite(s.filesize)) record.fileSize = s.filesize;
  const tags = Array.isArray(s.tags) ? s.tags : [];
  if (tags.some((t) => typeof t === "string" && LOOP_TAG.test(t))) record.loop = true;
  return record;
}

/** Where a logged-in user downloads a sound's original file. Freesound redirects to the file. */
export function freesoundOriginalUrl(id: string): string {
  return `${SOUNDS}${encodeURIComponent(id)}/download/`;
}

const ORIGINAL_EXTENSIONS: Record<string, string> = {
  wav: ".wav",
  aif: ".aif",
  aiff: ".aif",
  flac: ".flac",
  mp3: ".mp3",
  ogg: ".ogg",
  m4a: ".m4a",
};

/** The file extension for a sound's `type`, or null for a type Crate Dig doesn't download. */
export function originalExtension(type: string | undefined): string | null {
  return ORIGINAL_EXTENSIONS[(type ?? "").trim().toLowerCase()] ?? null;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
