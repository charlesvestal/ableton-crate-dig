/**
 * Digging: one record from one source (the building blocks), and one from a combined crate.
 * Runs in the page and in tests.
 */

import type { ArchiveFilters, CrateSource, DigRecord, DiscogsFilters, EuropeanaFilters, Fetch, FreesoundAuth, FreesoundFilters, Settings, WikimediaFilters } from "./model.js";
import { archiveSearchUrl, metadataUrl, parseArchiveItem, parseArchiveSearch } from "./sources/archive.js";
import { MODE_NAMES, MODE_SOURCES, setFilterLabels, sizeKey, SOURCE_LABELS, sourceQuery, takesPart, type SourceQuery } from "./sources/combined.js";
import { authHeaders, discogsSearchUrl, masterUrl, parseDiscogsMaster, parseDiscogsSearch, pickPage } from "./sources/discogs.js";
import { europeanaSearchUrl, parseEuropeanaItem, parseEuropeanaSearch } from "./sources/europeana.js";
import { archiveCrate } from "./sources/filters.js";
import { freesoundSearchUrl, parseFreesoundSearch, parseFreesoundSound } from "./sources/freesound.js";
import { bearerHeaders, LOGGED_OUT } from "./sources/freesound-auth.js";
import { networkErrorMessage, OFFLINE_MESSAGE, searchErrorMessage, serverDownMessage } from "./errors.js";
import { parseWikimediaFile, parseWikimediaSearch, WIKIMEDIA_HEADERS, wikimediaSearchUrl } from "./sources/wikimedia.js";

type Random = () => number;

/** A record, and the number of records in the search it was drawn from. */
export interface Dig {
  record: DigRecord;
  total: number;
}

/** A source's search found nothing for these filters. */
export class NoMatchError extends Error {
  constructor(message = "No records match these filters.") {
    super(message);
    this.name = "NoMatchError";
  }
}

/**
 * A source failed. `kind` says how: "network" (no connection), "server" (a server error or
 * a reply that makes no sense) or "refused" (the key, token or login). Any other error
 * from a source means it answered (an error in its reply, nothing playable).
 */
export class SourceError extends Error {
  constructor(
    message: string,
    readonly kind: "network" | "server" | "refused",
    /** It took longer than the time limit: a second try would likely hang too. */
    readonly timedOut = false,
  ) {
    super(message);
    this.name = "SourceError";
  }
}

/** The keys and token the sources need. With a Freesound login, Freesound uses it instead of the key. */
export interface Keys {
  discogsToken: string;
  europeanaKey: string;
  freesoundKey: string;
  freesoundAuth?: FreesoundAuth;
}

/** Items tried per archive.org shuffle before giving up. */
const ARCHIVE_TRIES = 3;
/** Items tried when only short files will do: most sound effects items hold one file, often a long one. */
const ARCHIVE_SHORT_TRIES = 6;
/** archive.org search won't page past this many results. */
const ARCHIVE_MAX_RESULTS = 10000;
/**
 * Sort orders used to reach past the first 10,000 results of big collections:
 * each order puts a different 10,000 within reach.
 */
const ARCHIVE_SORTS = [
  "identifier asc",
  "identifier desc",
  "publicdate asc",
  "publicdate desc",
  "titleSorter asc",
  "titleSorter desc",
];

/**
 * Europeana items asked for per shuffle; the first with audio wins. Europeana won't page
 * past result 1,000, so the search uses a random sort with a new seed instead of a random
 * start: that reaches every match in one request.
 */
const EUROPEANA_ROWS = 3;

/** Freesound search won't page past about this many results. */
const FREESOUND_MAX_RESULTS = 10000;
const FREESOUND_PER_PAGE = 15;
/** Sounds tried per Freesound page before giving up. */
const FREESOUND_TRIES = 3;
/** Sort orders used to reach past the first 10,000 results, as for archive.org. */
const FREESOUND_SORTS = ["created_desc", "created_asc", "downloads_desc", "downloads_asc"];

/** Wikimedia Commons files asked for per search; the first that is playable (and public domain, if asked) wins. */
const WIKIMEDIA_ROWS = 5;
/** Searches per Wikimedia Commons dig before giving up. */
const WIKIMEDIA_TRIES = 2;

const DISCOGS_PER_PAGE = 5;
const DISCOGS_MASTERS_PER_PAGE = 3;
const DISCOGS_PAGES = 2;

/**
 * Digs one record from one source with its own filters. Throws NoMatchError when the
 * search finds nothing, and an Error with a message for the user otherwise.
 *
 * `knownTotal` is the number of matches from an earlier dig with the same filters. With
 * it, archive.org, Discogs and Freesound skip the search that only counts. Europeana and
 * Wikimedia Commons count in the same search that finds the record, so they ignore it.
 */
export async function digSource(query: SourceQuery, keys: Keys, fetch: Fetch, random: Random = Math.random, knownTotal?: number): Promise<Dig> {
  const known = knownTotal !== undefined && knownTotal > 0 ? knownTotal : undefined;
  switch (query.api) {
    case "discogs":
      return digDiscogs(query.filters, keys.discogsToken, fetch, random, known);
    case "europeana":
      return digEuropeana(query.filters, keys.europeanaKey, fetch, random);
    case "freesound":
      return digFreesound(query.filters, keys.freesoundKey, fetch, random, known, keys.freesoundAuth?.accessToken);
    case "wikimedia":
      return digWikimedia(query.filters, fetch, random);
    case "archive":
      return digArchive(query.filters, fetch, random, known);
  }
}

/**
 * How long one request may take, headers and body, before its source counts as not
 * answering. A dig from archive.org makes two or three requests, some of several seconds.
 */
export const REQUEST_LIMIT_MS = 15_000;

/** A request took longer than its time limit. */
class TimeLimitError extends Error {}

/** `fetch` with a time limit on each request, also stopped when `stop` fires. */
function limitedFetch(fetch: Fetch, ms: number, stop?: AbortSignal): Fetch {
  return async (url, init) => {
    if (stop?.aborted) throw stoppedError();
    const limit = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new TimeLimitError());
        limit.abort();
      }, ms);
    });
    expired.catch(() => undefined); // it may expire with nobody waiting
    const signal = stop ? AbortSignal.any([stop, limit.signal]) : limit.signal;
    try {
      const res = await Promise.race([fetch(url, { ...init, signal }), expired]);
      if (!res.ok) clearTimeout(timer);
      const json = async () => {
        try {
          return await Promise.race([res.json(), expired]);
        } finally {
          clearTimeout(timer);
        }
      };
      return { ok: res.ok, status: res.status, json };
    } catch (error) {
      clearTimeout(timer);
      throw error;
    }
  };
}

/** The error of a dig that was stopped. */
function stoppedError(): Error {
  const error = new Error("Stopped");
  error.name = "AbortError";
  return error;
}

/** A record from a combined crate, and the source it came from. */
export interface CombinedDig extends Dig {
  source: CrateSource;
}

/**
 * A provider a crate dig is about to search. `previous` is the one it searched before and
 * why it moved on: "none" (no match, or nothing playable), "error" (it didn't answer:
 * no connection or a server error) or "refused" (it refused the key, token or login).
 */
export interface DigStep {
  source: CrateSource;
  previous?: { source: CrateSource; outcome: "none" | "error" | "refused" };
}

/**
 * Digs one record from the settings' crate (Records or Sounds). `available` lists the
 * sources that are on and set up. Of those that take part with these filters, one is picked
 * at random with equal odds; if it fails (finds nothing, an error, or no answer within the
 * time limit), the rest are tried in random order. `sizes` caches each source's number of
 * matches by source and filters.
 *
 * When a source finds nothing, throws NoMatchError naming the filters and the sources that
 * failed. When every source failed, throws the first error. When `limits.signal` fires, its
 * requests are aborted, no other source is tried and it throws an AbortError.
 */
export async function digCombined(
  settings: Settings,
  available: readonly CrateSource[],
  fetch: Fetch,
  random: Random = Math.random,
  sizes: Map<string, number> = new Map(),
  onProgress?: (step: DigStep) => void,
  limits: { signal?: AbortSignal; requestMs?: number } = {},
): Promise<CombinedDig> {
  const { signal } = limits;
  const limited = limitedFetch(fetch, limits.requestMs ?? REQUEST_LIMIT_MS, signal);
  const eligible = available.filter((s) => takesPart(s, settings));
  if (eligible.length === 0) throw new Error(noSourceMessage(settings, available));

  const order: CrateSource[] = [];
  const left = [...eligible];
  while (left.length) order.push(...left.splice(randomIndex(left.length, random), 1));

  let failure: Error | null = null;
  let noMatch = 0;
  const silent: CrateSource[] = [];
  const refused: CrateSource[] = [];
  let offline = 0;
  let previous: DigStep["previous"];
  for (const source of order) {
    if (signal?.aborted) throw stoppedError();
    onProgress?.(previous ? { source, previous } : { source });
    const query = sourceQuery(source, settings);
    const key = sizeKey(source, query);
    try {
      const dig = await digSource(query, settings, limited, random, sizes.get(key));
      sizes.set(key, dig.total);
      return { ...dig, source };
    } catch (error) {
      if (signal?.aborted) throw stoppedError();
      if (error instanceof NoMatchError) {
        noMatch++;
        previous = { source, outcome: "none" };
        continue;
      }
      failure ??= error instanceof Error ? error : new Error(String(error));
      const kind = error instanceof SourceError ? error.kind : null;
      if (kind === "network") offline++;
      if (kind === "network" || kind === "server") silent.push(source);
      if (kind === "refused") refused.push(source);
      previous = { source, outcome: kind === "refused" ? "refused" : kind ? "error" : "none" };
    }
  }
  // No provider could be reached: most likely the computer is offline.
  if (offline === order.length) throw new Error(OFFLINE_MESSAGE);
  // Every provider failed: the first error says more than "no match" would.
  if (failure && noMatch === 0) throw failure;
  throw new NoMatchError(noMatchMessage(settings, eligible.length, silent, refused));
}

/**
 * "No records match 1960s, Jazz. Searched 4 of 5 providers." The count is of providers that
 * could dig with these filters, so switched-off or unset providers show as unsearched. It
 * names providers that didn't answer or refused their key, and ends with what to try.
 */
function noMatchMessage(settings: Settings, searched: number, silent: readonly CrateSource[], refused: readonly CrateSource[]): string {
  const noun = MODE_NAMES[settings.mode].noun;
  const set = setFilterLabels(settings);
  const possible = MODE_SOURCES[settings.mode].filter((s) => takesPart(s, settings)).length;
  const head = set.length ? `No ${noun} match ${set.join(", ")}.` : `No ${noun} found.`;
  const and = (sources: readonly CrateSource[]) => {
    const names = sources.map((s) => SOURCE_LABELS[s]);
    return [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");
  };
  const quiet = silent.length ? `; ${and(silent)} didn't answer` : "";
  const keys = refused.length ? `; ${and(refused)} refused the key` : "";
  const decade = settings.mode === "records" ? Number.parseInt(settings.records.decade, 10) : Number.NaN;
  const late = decade >= 1960 ? " Few open-archive recordings are from after the 1950s." : "";
  const next = searched < possible ? "Try different filters, or enable additional sources in Settings." : "Try different filters.";
  return `${head} Searched ${searched} of ${possible} providers${quiet}${keys}.${late} ${next}`;
}

/** Why no source can dig: none is on and set up, or none takes part with these filters (Genre Radio). */
function noSourceMessage(settings: Settings, available: readonly CrateSource[]): string {
  const mode = MODE_NAMES[settings.mode].name;
  if (settings.mode === "records" && settings.records.genre === "Radio") {
    return `Genre Radio digs ${SOURCE_LABELS.radio}, which is off: turn it on in Settings.`;
  }
  if (available.length === 0) return `No ${mode} provider is on and set up. See Settings.`;
  return `No ${mode} provider can dig with these filters. Try removing one.`;
}

export async function digArchive(filters: ArchiveFilters, fetch: Fetch, random: Random = Math.random, known?: number): Promise<Dig> {
  const get = (url: string) => getJson(fetch, url, undefined, "archive.org", archiveError);

  const crate = archiveCrate(filters.collection);
  const total = known ?? parseArchiveSearch(await get(archiveSearchUrl(filters, 1, 1))).total;
  if (total <= 0) throw new NoMatchError(`No records in ${crate.label} match these filters.`);

  const reach = Math.min(total, ARCHIVE_MAX_RESULTS);
  const short = filters.maxSeconds !== undefined;
  for (let i = 0; i < (short ? ARCHIVE_SHORT_TRIES : ARCHIVE_TRIES); i++) {
    const sort = total > ARCHIVE_MAX_RESULTS ? ARCHIVE_SORTS[randomIndex(ARCHIVE_SORTS.length, random)] : undefined;
    const index = randomIndex(reach, random);
    const { identifiers } = parseArchiveSearch(await get(archiveSearchUrl(filters, index + 1, 1, sort)));
    if (identifiers.length === 0) continue;
    const options = { collection: crate.id, random, ...(short ? { maxSeconds: filters.maxSeconds } : {}) };
    const record = parseArchiveItem(await get(metadataUrl(identifiers[0])), options);
    if (record) return { record, total };
  }
  if (short) throw new Error("Couldn't find a sound short enough on archive.org. Dig again.");
  throw new Error("Couldn't find a playable record on archive.org. Dig again.");
}

export async function digEuropeana(filters: EuropeanaFilters, key: string, fetch: Fetch, random: Random = Math.random): Promise<Dig> {
  const k = key.trim();
  if (!k) throw new Error("Add your Europeana API key in Settings (free: pro.europeana.eu → Get an API key).");
  const seed = Math.floor(random() * 1e9);
  const url = europeanaSearchUrl(filters, k, EUROPEANA_ROWS, 1, `random_${seed}`);
  const { total, items } = parseEuropeanaSearch(await getJson(fetch, url, undefined, "Europeana", keyedError("Europeana")));
  if (total <= 0) throw new NoMatchError("No Europeana recordings match these filters.");
  for (const item of items.slice(0, EUROPEANA_ROWS)) {
    const record = parseEuropeanaItem(item, filters.crate);
    if (record) return { record, total };
  }
  throw new Error("Couldn't find a playable record on Europeana. Dig again.");
}

/**
 * With `accessToken` (logged in), searches with it in a Bearer header and no key;
 * otherwise with the key in the URL. The page refreshes the login before it digs.
 */
export async function digFreesound(
  filters: FreesoundFilters,
  key: string,
  fetch: Fetch,
  random: Random = Math.random,
  known?: number,
  accessToken?: string,
): Promise<Dig> {
  const k = accessToken ? "" : key.trim();
  if (!accessToken && !k) throw new Error("Add your Freesound API key in Settings (free: freesound.org/apiv2/apply).");
  const headers = accessToken ? bearerHeaders(accessToken) : undefined;
  const httpError = accessToken ? loginError : keyedError("Freesound");
  const get = (url: string) => getJson(fetch, url, headers, "Freesound", httpError);

  const count = known ?? parseFreesoundSearch(await get(freesoundSearchUrl(filters, k, 1, 1))).count;
  if (count <= 0) throw new NoMatchError("No Freesound sounds match these filters.");

  const sort = count > FREESOUND_MAX_RESULTS ? FREESOUND_SORTS[randomIndex(FREESOUND_SORTS.length, random)] : undefined;
  const pages = Math.ceil(Math.min(count, FREESOUND_MAX_RESULTS) / FREESOUND_PER_PAGE);
  const page = randomIndex(pages, random) + 1;
  const { results } = parseFreesoundSearch(await get(freesoundSearchUrl(filters, k, page, FREESOUND_PER_PAGE, sort)));
  for (let i = 0; i < FREESOUND_TRIES && results.length > 0; i++) {
    const [result] = results.splice(randomIndex(results.length, random), 1);
    const record = parseFreesoundSound(result);
    if (record) return { record, total: count };
  }
  throw new Error("Couldn't find a playable sound on Freesound. Dig again.");
}

/** Commons' category search is slow and sometimes says it's too busy: one more try after a pause. */
const WIKIMEDIA_RETRY_MS = 500;

async function withOneRetry<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SourceError && error.timedOut) throw error;
    await new Promise((resolve) => setTimeout(resolve, WIKIMEDIA_RETRY_MS));
    return run();
  }
}

export async function digWikimedia(filters: WikimediaFilters, fetch: Fetch, random: Random = Math.random): Promise<Dig> {
  const publicDomainOnly = filters.license !== "any";
  for (let i = 0; i < WIKIMEDIA_TRIES; i++) {
    // The search sorts at random; a new request id keeps Commons' cache from answering with the last files.
    const url = wikimediaSearchUrl(filters, WIKIMEDIA_ROWS, String(Math.floor(random() * 1e9)));
    const json = await withOneRetry(() =>
      getJson(fetch, url, WIKIMEDIA_HEADERS, "Wikimedia Commons", httpErrorOf("Wikimedia Commons")),
    );
    const { total, files } = parseWikimediaSearch(json);
    if (total <= 0) throw new NoMatchError("No Wikimedia Commons files match these filters.");
    for (const file of files) {
      const record = parseWikimediaFile(file, publicDomainOnly);
      if (record) return { record, total };
    }
  }
  throw new Error("Couldn't find a playable file on Wikimedia Commons. Dig again.");
}

export async function digDiscogs(filters: DiscogsFilters, token: string, fetch: Fetch, random: Random = Math.random, known?: number): Promise<Dig> {
  const t = token.trim();
  if (!t) throw new Error("Add your Discogs token in Settings (free: discogs.com → Settings → Developers).");
  const headers = authHeaders(t);
  const get = (url: string, allow404 = false) => getJson(fetch, url, headers, "Discogs", discogsError, allow404);

  const total = known ?? parseDiscogsSearch(await get(discogsSearchUrl(filters, 1, 1))).total;
  const pages = Math.ceil(total / DISCOGS_PER_PAGE);
  if (pages <= 0) throw new NoMatchError("No Discogs records match these filters.");

  for (let p = 0; p < DISCOGS_PAGES; p++) {
    const page = pickPage(pages, random);
    const { results } = parseDiscogsSearch(await get(discogsSearchUrl(filters, page, DISCOGS_PER_PAGE)));
    for (let n = 0; n < DISCOGS_MASTERS_PER_PAGE && results.length > 0; n++) {
      const [result] = results.splice(randomIndex(results.length, random), 1);
      const json = await get(masterUrl(result.id), true);
      if (json === undefined) continue; // master gone
      const record = parseDiscogsMaster(json, result, random);
      if (record) return { record, total };
    }
  }
  throw new Error("Couldn't find a Discogs record with a YouTube video. Dig again.");
}

/**
 * GETs JSON. Network failures, HTTP errors and replies that aren't JSON become a
 * SourceError with a message for the user (`httpError` words HTTP errors); an `error`
 * string in the body becomes "<name>: <error>". With `allow404`, a 404 returns undefined.
 */
async function getJson(
  fetch: Fetch,
  url: string,
  headers: Record<string, string> | undefined,
  name: string,
  httpError: (status: number) => SourceError,
  allow404 = false,
): Promise<unknown> {
  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await fetch(url, headers ? { headers } : undefined);
  } catch (error) {
    if (error instanceof TimeLimitError) throw new SourceError(serverDownMessage(name), "server", true);
    throw new SourceError(networkErrorMessage(name), "network");
  }
  if (allow404 && res.status === 404) return undefined;
  if (!res.ok) throw httpError(res.status);
  let json: unknown;
  try {
    json = await res.json();
  } catch (error) {
    throw new SourceError(serverDownMessage(name), "server", error instanceof TimeLimitError);
  }
  // archive.org and Europeana send an error string; MediaWiki sends { code, info }.
  const error = json && typeof json === "object" ? (json as { error?: unknown }).error : undefined;
  if (typeof error === "string" && error) throw new Error(`${name}: ${error}`);
  const info = error && typeof error === "object" ? (error as { info?: unknown }).info : undefined;
  if (typeof info === "string" && info) throw new Error(`${name}: ${info}`);
  return json;
}

/** An HTTP error from `name`; with `what`, a 401 or 403 means it refused that. */
function httpErrorOf(name: string, what?: "key" | "token" | "login"): (status: number) => SourceError {
  return (status) => {
    const refused = Boolean(what) && (status === 401 || status === 403);
    return new SourceError(searchErrorMessage(name, status, what), refused ? "refused" : "server");
  };
}

const archiveError = httpErrorOf("archive.org");
const discogsError = httpErrorOf("Discogs", "token");

/** HTTP errors for a source that needs an API key. */
function keyedError(name: string): (status: number) => SourceError {
  return httpErrorOf(name, "key");
}

/** HTTP errors for Freesound with a login. */
function loginError(status: number): SourceError {
  if (status === 401 || status === 403) return new SourceError(`Freesound refused the login. ${LOGGED_OUT}`, "refused");
  return keyedError("Freesound")(status);
}

function randomIndex(length: number, random: Random): number {
  return Math.min(length - 1, Math.floor(random() * length));
}
