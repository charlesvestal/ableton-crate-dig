/**
 * Discogs: build search and master URLs, pick a page, parse responses. Pure.
 *
 * We search masters, not releases. A release is one pressing, and its country is where
 * that pressing was made, so a US album pressed in Brazil shows up under "Brazil". A
 * master groups every pressing of one album; a master search gives the country of its
 * main release, usually the original. Records with no master (often singles) are left out.
 */

import type { DigRecord, DiscogsFilters } from "../model.js";
import { decadeRange } from "./filters.js";

const BASE = "https://api.discogs.com";

/** Discogs serves only the first 10,000 results: 2,000 pages of 5. */
export const MAX_PAGES = 2000;

/**
 * database/search URL for masters matching the filters. `query` is free text: it matches
 * titles, artists, labels and style tags.
 */
export function discogsSearchUrl(filters: DiscogsFilters, page: number, perPage: number): string {
  const params: [string, string][] = [
    ["type", "master"],
    ["per_page", String(perPage)],
  ];
  const query = filters.query?.trim();
  if (query) params.push(["q", query]);
  if (filters.genre) params.push(["genre", filters.genre]);
  if (filters.style) params.push(["style", filters.style]);
  if (filters.country) params.push(["country", filters.country]);
  const range = decadeRange(filters.decade);
  if (range) params.push(["year", `${range[0]}-${range[1]}`]);
  params.push(["page", String(page)]);
  return `${BASE}/database/search?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/** Every Discogs call needs the token. Browsers don't let us set User-Agent, so we don't. */
export function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Discogs token=${token}` };
}

/** A random page from 1 to min(totalPages, 2000); 0 if there are none. */
export function pickPage(totalPages: number, random: () => number): number {
  const pages = Math.min(Math.max(0, Math.floor(totalPages)), MAX_PAGES);
  if (pages === 0) return 0;
  return Math.min(pages, Math.floor(random() * pages) + 1);
}

/** What a master search result gives that the master itself doesn't. */
export interface DiscogsResult {
  /** The master id. */
  id: string;
  /** The first label; "" if none. */
  label: string;
  /** The main release's country; "" if unknown. */
  country: string;
}

/** The number of matching masters, and the masters on this page. */
export function parseDiscogsSearch(json: unknown): { total: number; results: DiscogsResult[] } {
  const root = obj(json);
  const items = obj(root.pagination).items;
  const results = (Array.isArray(root.results) ? root.results : [])
    .map(obj)
    .filter((r) => typeof r.id === "number" || (typeof r.id === "string" && r.id !== ""))
    .map((r) => ({
      id: String(r.id),
      label: str(Array.isArray(r.label) ? r.label[0] : undefined),
      country: str(r.country),
    }));
  return { total: typeof items === "number" ? items : 0, results };
}

export function masterUrl(id: string): string {
  return `${BASE}/masters/${encodeURIComponent(id)}`;
}

const YT_ID = "([A-Za-z0-9_-]{11})(?=$|[?&#/])";
const YT_PATTERNS = [
  new RegExp(`^https?://(?:www\\.|m\\.|music\\.)?youtube\\.com/watch\\?(?:[^#]*&)?v=${YT_ID}`),
  new RegExp(`^https?://(?:www\\.)?youtube(?:-nocookie)?\\.com/embed/${YT_ID}`),
  new RegExp(`^https?://youtu\\.be/${YT_ID}`),
];

/** The video id from a YouTube watch, youtu.be or embed URL; null otherwise. */
export function youtubeId(uri: string): string | null {
  for (const re of YT_PATTERNS) {
    const m = re.exec(uri);
    if (m) return m[1];
  }
  return null;
}

/**
 * A record from a /masters/{id} response with a random YouTube video, or null if it has
 * none. A master has no label or country, so those come from its search result.
 */
export function parseDiscogsMaster(json: unknown, result: DiscogsResult, random: () => number): DigRecord | null {
  const r = obj(json);
  if (r.id === undefined || r.id === null) return null;
  const id = String(r.id);

  const videoIds = (Array.isArray(r.videos) ? r.videos : [])
    .map((v) => obj(v).uri)
    .map((uri) => (typeof uri === "string" ? youtubeId(uri) : null))
    .filter((v): v is string => v !== null);
  if (videoIds.length === 0) return null;
  const pick = videoIds[Math.min(videoIds.length - 1, Math.floor(random() * videoIds.length))];

  const artists = (Array.isArray(r.artists) ? r.artists : [])
    .map((a) => obj(a).name)
    .filter((n): n is string => typeof n === "string")
    .map((n) => n.replace(/\s*\(\d+\)$/, "").trim())
    .filter(Boolean);
  const images = Array.isArray(r.images) ? r.images : [];
  const image = obj(images[0]).uri;
  const cover = typeof image === "string" && image ? image : undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
  // "Funk / Soul · P.Funk": genres, then styles. Genres can hold commas ("Folk, World, & Country").
  const detail = [...list(r.genres), ...list(r.styles)].join(" · ");

  const record: DigRecord = {
    source: "discogs",
    id,
    artist: artists.join(", "),
    title: typeof r.title === "string" ? r.title : "",
    year: Number(r.year) > 0 ? String(Number(r.year)) : "",
    label: result.label,
    pageUrl: typeof r.uri === "string" && r.uri ? r.uri : `https://www.discogs.com/master/${id}`,
    youtubeId: pick,
  };
  if (result.country) record.country = result.country;
  if (detail) record.detail = detail;
  if (cover) record.cover = cover;
  return record;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
