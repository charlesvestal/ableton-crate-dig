/** Freesound: build the search URL and parse its response. Pure. */

import type { DigRecord, FreesoundFilters } from "../model.js";
import { licenseName } from "./license.js";

const SEARCH = "https://freesound.org/apiv2/search/text/";
const FIELDS = "id,name,username,license,duration,previews,images,url,tags";
/** Previews in order of preference. They are public: fetching them needs no token. */
const PREVIEWS = ["preview-hq-mp3", "preview-lq-mp3", "preview-hq-ogg", "preview-lq-ogg"];

/** search/text URL. `page` counts from 1. The key goes in the `token` parameter. */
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
  params.push(["token", key]);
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
  const tags = Array.isArray(s.tags) ? s.tags : [];
  if (tags.some((t) => typeof t === "string" && t.toLowerCase() === "loop")) record.loop = true;
  return record;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
