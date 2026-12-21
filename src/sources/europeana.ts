/** Europeana: build the search URL and parse its response. Pure. */

import type { DigRecord, EuropeanaFilters } from "../model.js";
import { decadeRange } from "./filters.js";
import { licenseName } from "./license.js";

const SEARCH = "https://api.europeana.eu/record/v2/search.json";

/**
 * search.json URL for openly licensed MP3 sound items matching the filters. With `music`,
 * only items in Europeana's Music collection (theme=music): about 15,000 of the 29,000
 * open MP3 sound items, leaving out bird song and soundscapes. `start`
 * counts from 1. Europeana won't page past result 1,000, so callers pass a sort such
 * as "random_42" to reach the rest.
 */
/**
 * Providers whose audio servers refuse automated downloads (403 from Cloudflare or
 * similar, checked 2026-12-20): left out of every search, about 8,000 of 37,000 items.
 */
export const BLOCKED_PROVIDERS = ["National Library of France", "National Library of Latvia", "National Library of Finland"];

export function europeanaSearchUrl(
  filters: EuropeanaFilters,
  key: string,
  rows: number,
  start: number,
  sort?: string,
): string {
  const params: [string, string][] = [
    ["wskey", key],
    ["query", europeanaQuery(filters)],
    ["qf", "TYPE:SOUND"],
    ["qf", "MIME_TYPE:audio/mpeg"],
    ...BLOCKED_PROVIDERS.map((provider): [string, string] => ["qf", `-DATA_PROVIDER:"${provider}"`]),
  ];
  const range = decadeRange(filters.decade);
  if (range) params.push(["qf", `YEAR:[${range[0]} TO ${range[1]}]`]);
  const country = filters.country.replace(/"/g, "").trim();
  if (country) params.push(["qf", `COUNTRY:"${country}"`]);
  // Europeana ORs repeated filters on one field.
  for (const provider of filters.providers ?? []) params.push(["qf", `DATA_PROVIDER:"${provider.replace(/"/g, "")}"`]);
  if (filters.publicDomain) params.push(["qf", "RIGHTS:*publicdomain*"]);
  if (filters.music) params.push(["theme", "music"]);
  params.push(["reusability", "open"], ["media", "true"], ["profile", "rich"]);
  params.push(["rows", String(rows)], ["start", String(start)]);
  if (sort) params.push(["sort", sort]);
  return `${SEARCH}?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/**
 * The query text: the word, then each of `words` quoted (all must match; Europeana ANDs
 * terms). "*" when there is nothing to search for.
 */
export function europeanaQuery(filters: EuropeanaFilters): string {
  const parts = [filters.word.trim()];
  for (const w of filters.words ?? []) {
    const word = w.replace(/"/g, "").trim();
    if (word) parts.push(`"${word}"`);
  }
  return parts.filter(Boolean).join(" ") || "*";
}

/** The number of matches and the raw items on this page. */
export function parseEuropeanaSearch(json: unknown): { total: number; items: unknown[] } {
  const root = obj(json);
  const total = typeof root.totalResults === "number" ? root.totalResults : 0;
  const items = Array.isArray(root.items) ? root.items : [];
  return { total, items };
}

/**
 * A record from one search item, or null if it has no id or no audio. With a `crate`
 * ("sounds"), the record carries it as its collection, and a second title (a species'
 * common name) goes in the detail.
 */
export function parseEuropeanaItem(json: unknown, crate?: string): DigRecord | null {
  const item = obj(json);
  const id = typeof item.id === "string" ? item.id : "";
  const audioUrl = first(item.edmIsShownBy);
  if (!id || !audioUrl) return null;

  const provider = first(item.dataProvider);
  const rights = first(item.rights);
  const country = first(item.country);
  const year = first(item.year);
  const cover = first(item.edmPreview);
  const guid = typeof item.guid === "string" && item.guid ? item.guid : `https://www.europeana.eu/item${id}`;

  const record: DigRecord = {
    source: "europeana",
    id,
    artist: creator(item) || provider,
    title: cleanTitle(first(item.title)),
    year: /^\d{4}$/.test(year) ? year : "",
    label: provider,
    detail: [crate ? (strings(item.title)[1] ?? "") : "", country, licenseName(rights)].filter(Boolean).join(" · "),
    license: rights,
    pageUrl: stripUtm(guid),
    audioUrl,
  };
  if (cover) record.cover = cover;
  if (crate) record.collection = crate;
  return record;
}

/**
 * Nature and soundscape providers for Europeana sounds: 13,424 open MP3 items in December
 * 2026 (Naturalis 7,891, Natural History Museum Berlin 3,939, Sounds of Changes 1,594). The
 * other providers outside theme=music are mostly speech, folk song and radio.
 */
export const EUROPEANA_SOUND_PROVIDERS = ["Naturalis Biodiversity Center", "Natural History Museum, Berlin", "Sounds of Changes"];

/**
 * A creator as a readable name: "Bruant, Aristide (1851-1925). Compositeur" ->
 * "Aristide Bruant". A URI gives "".
 */
export function creatorName(raw: string): string {
  let name = raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (/^[a-z]+:\/\//i.test(name)) return "";
  name = name.replace(/\s*\(.*$/, ""); // dates or a role in brackets, and anything after
  name = name.replace(/,\s*\d{3,4}\s*-\s*(\d{3,4})?\s*$/, ""); // ", 1813-1883"
  name = name.replace(/[.,;\s]+$/, "");
  const parts = name.split(",").map((p) => p.trim());
  if (parts.length === 2 && parts[0] && parts[1] && !/\d/.test(name)) name = `${parts[1]} ${parts[0]}`;
  return name;
}

/** The first creator that is a name, from dcCreatorLangAware ("def" first) or dcCreator. */
function creator(item: Record<string, unknown>): string {
  const lang = obj(item.dcCreatorLangAware);
  const keys = Object.keys(lang).sort((a, b) => (a === "def" ? -1 : b === "def" ? 1 : 0));
  const candidates = [...keys.flatMap((k) => strings(lang[k])), ...strings(item.dcCreator)];
  for (const c of candidates) {
    const name = creatorName(c);
    if (name) return name;
  }
  return "";
}

/** "Serrez vos rangs / Aristide Bruant, comp. ; ..." -> "Serrez vos rangs"; drops "[Grabación sonora]". */
function cleanTitle(title: string): string {
  let t = title.replace(/\s*\[(?:grabación sonora|sound recording|enregistrement sonore)\]\s*/gi, " ").trim();
  const cut = t.indexOf(" / ");
  if (cut > 0) t = t.slice(0, cut).trim();
  return t;
}

/** Drops utm_* parameters from a URL's query. */
function stripUtm(url: string): string {
  const [base, query = ""] = url.split("?", 2);
  const kept = query.split("&").filter((p) => p && !/^utm_/i.test(p));
  return kept.length ? `${base}?${kept.join("&")}` : base;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function strings(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [v];
  return list.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean);
}

function first(v: unknown): string {
  return strings(v)[0] ?? "";
}
