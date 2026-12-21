import { describe, expect, it } from "vitest";
import { defaultSettings, type ArchiveFilters, type CrateSource, type DiscogsFilters, type EuropeanaFilters, type Fetch, type FreesoundFilters, type Settings, type WikimediaFilters } from "../src/model.js";
import type { SourceQuery } from "../src/sources/combined.js";
import { digCombined, digSource, NoMatchError, type Keys } from "../src/shuffle.js";
import { fixture } from "./fixtures.js";

type Reply = { status: number; body?: unknown } | "offline";
type Route = [RegExp, Reply | ((url: string) => Reply)];
interface Call {
  url: string;
  headers?: Record<string, string>;
}

/** A Fetch that answers by URL pattern (first match wins) and records each call. */
function fakeFetch(routes: Route[]): Fetch & { calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers });
    const route = routes.find(([re]) => re.test(url));
    if (!route) throw new Error(`unexpected fetch: ${url}`);
    const reply = typeof route[1] === "function" ? route[1](url) : route[1];
    if (reply === "offline") throw new TypeError("Failed to fetch");
    return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => reply.body };
  }) as Fetch & { calls: Call[] };
  f.calls = calls;
  return f;
}

const ok = (body: unknown): Reply => ({ status: 200, body });

/** Returns the given numbers in turn, then 0. */
function seq(...values: number[]): () => number {
  let i = 0;
  return () => (i < values.length ? values[i++] : 0);
}

function query(url: string): string {
  const m = /[?&]q=([^&]*)/.exec(url);
  return m ? decodeURIComponent(m[1]) : "";
}
function param(url: string, name: string): string | undefined {
  const m = new RegExp(`[?&]${name}=([^&]*)`).exec(url);
  return m ? decodeURIComponent(m[1]) : undefined;
}

/** One source's query and the keys to dig it with. */
interface Case {
  query: SourceQuery;
  keys: Keys;
}

const KEYS: Keys = { discogsToken: "tok123", europeanaKey: "eukey", freesoundKey: "fskey" };

/** One dig from one source, as the combined crates do it. */
function shuffle(c: Case, fetch: Fetch, random: () => number, knownTotal?: number) {
  return digSource(c.query, c.keys, fetch, random, knownTotal);
}

function archiveSettings(over: Partial<ArchiveFilters> = {}): Case {
  return { query: { api: "archive", filters: { collection: "georgeblood", decade: "", word: "", style: "", ...over } }, keys: KEYS };
}
function discogsSettings(token = "tok123", over: Partial<DiscogsFilters> = {}): Case {
  return { query: { api: "discogs", filters: { genre: "", style: "", decade: "", country: "", ...over } }, keys: { ...KEYS, discogsToken: token } };
}

const ARCHIVE_ID = "78_play-to-me-gypsy_troise-and-his-mandoliers-kennedy-vacek_gbia0538276a";
const noMp3 = { metadata: { identifier: "nomp3", title: "Silent" }, files: [{ name: "a.flac", format: "Flac" }] };

function searchReply(total: number, ids: string[]): Reply {
  return ok({ response: { numFound: total, start: 0, docs: ids.map((identifier) => ({ identifier })) } });
}

describe("shuffle: archive.org", () => {
  it("searches with the style and picks a random track in a Netlabels album", async () => {
    const f = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(77500, ["first"])],
      [/advancedsearch/, searchReply(77500, ["AthmosfearSoundcontrolTheDogAteMyGuitar"])],
      [/\/metadata\//, ok(fixture("archive-netlabels.json"))],
    ]);
    const { record: r } = await shuffle(archiveSettings({ collection: "netlabels" }), f, seq(0.5, 0.5, 0.99));
    expect(r.title).toBe("Feartone");
    expect(r.collection).toBe("netlabels");
    expect(query(f.calls[0].url)).toBe("collection:netlabels AND mediatype:audio");

    const g = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(7135, ["first"])],
      [/advancedsearch/, searchReply(7135, [ARCHIVE_ID])],
      [/\/metadata\//, ok(fixture("archive-metadata.json"))],
    ]);
    const jazz = await shuffle(archiveSettings({ style: "Jazz" }), g, seq(0.5));
    expect(query(g.calls[0].url)).toBe(
      'collection:georgeblood AND mediatype:audio AND (subject:"jazz" OR subject:"dixieland" OR subject:"ragtime")',
    );
    expect(jazz.record.collection).toBe("georgeblood");
  });

  it("digs in Great 78 when the saved crate no longer exists", async () => {
    const f = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(100, ["first"])],
      [/advancedsearch/, searchReply(100, [ARCHIVE_ID])],
      [/\/metadata\//, ok(fixture("archive-metadata.json"))],
    ]);
    await shuffle(archiveSettings({ collection: "78rpm_bostonpubliclibrary" }), f, seq(0.5));
    expect(query(f.calls[0].url)).toBe("collection:georgeblood AND mediatype:audio");
  });

  it("finds a record", async () => {
    const f = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(7490, ["first"])],
      [/advancedsearch/, searchReply(7490, [ARCHIVE_ID])],
      [/\/metadata\//, ok(fixture("archive-metadata.json"))],
    ]);
    const { record: r, total } = await shuffle(archiveSettings({ decade: "1930s", word: "gypsy" }), f, seq(0.5));
    expect(total).toBe(7490);
    expect(r.source).toBe("archive");
    expect(r.id).toBe(ARCHIVE_ID);
    expect(r.audioUrl).toMatch(/\.mp3$/);

    expect(f.calls).toHaveLength(3);
    const [count, pick, meta] = f.calls.map((c) => c.url);
    expect(query(count)).toBe(
      'collection:georgeblood AND mediatype:audio AND year:[1930 TO 1939] AND (subject:"gypsy" OR title:"gypsy")',
    );
    expect(param(count, "rows")).toBe("1");
    expect(query(pick)).toBe(query(count));
    // index floor(0.5 * 7490) = 3745 -> page 3746 with rows=1
    expect(param(pick, "page")).toBe("3746");
    expect(param(pick, "rows")).toBe("1");
    expect(meta).toBe(`https://archive.org/metadata/${ARCHIVE_ID}`);
    // archive.org gets no Discogs token
    expect(f.calls.every((c) => !c.headers?.Authorization)).toBe(true);
  });

  it("stays within archive.org's 10,000-result limit and varies the sort on big collections", async () => {
    const f = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(187034, ["first"])],
      [/advancedsearch/, searchReply(187034, [ARCHIVE_ID])],
      [/\/metadata\//, ok(fixture("archive-metadata.json"))],
    ]);
    await shuffle(archiveSettings(), f, seq(0.9999, 0.9999));
    const pick = f.calls[1].url;
    expect(Number(param(pick, "page"))).toBeLessThanOrEqual(10000);
    expect(pick).toMatch(/sort%5B%5D=(identifier|publicdate|titleSorter)%20(asc|desc)/);
  });

  it("says when nothing matches, with a NoMatchError", async () => {
    const f = fakeFetch([[/advancedsearch/, searchReply(0, [])]]);
    const dig = shuffle(archiveSettings({ word: "zzz" }), f, seq());
    await expect(dig).rejects.toThrow("No records in Great 78 Project match these filters.");
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
    expect(f.calls).toHaveLength(1);
    await expect(shuffle(archiveSettings({ collection: "netlabels" }), f, seq())).rejects.toThrow(
      "No records in Netlabels (CC) match these filters.",
    );
  });

  it("adds subject tags (any of them) and words (all of them) to the query", async () => {
    const f = fakeFetch([[/advancedsearch/, searchReply(0, [])]]);
    await shuffle(archiveSettings({ subjects: ["jazz", "dixieland"], words: ["Brazil", "hip hop"] }), f, seq()).catch(() => null);
    expect(query(f.calls[0].url)).toBe(
      'collection:georgeblood AND mediatype:audio AND (subject:"jazz" OR subject:"dixieland") AND "Brazil" AND "hip hop"',
    );
  });

  it("tries another record when the first has no MP3", async () => {
    let picks = 0;
    const f = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(100, ["first"])],
      [/advancedsearch/, () => searchReply(100, [++picks === 1 ? "nomp3" : ARCHIVE_ID])],
      [/\/metadata\/nomp3/, ok(noMp3)],
      [/\/metadata\//, ok(fixture("archive-metadata.json"))],
    ]);
    const { record: r } = await shuffle(archiveSettings(), f, seq(0.5, 0.7));
    expect(r.id).toBe(ARCHIVE_ID);
    expect(f.calls.map((c) => c.url).filter((u) => u.includes("/metadata/"))).toHaveLength(2);
  });

  it("gives up after 3 records without an MP3", async () => {
    const f = fakeFetch([
      [/advancedsearch.*page=1&/, searchReply(100, ["first"])],
      [/advancedsearch/, searchReply(100, ["nomp3"])],
      [/\/metadata\//, ok(noMp3)],
    ]);
    await expect(shuffle(archiveSettings(), f, seq(0.5))).rejects.toThrow(/playable/);
    expect(f.calls.filter((c) => c.url.includes("/metadata/"))).toHaveLength(3);
  });

  it("reports HTTP errors and no connection", async () => {
    await expect(shuffle(archiveSettings(), fakeFetch([[/./, { status: 503 }]]), seq())).rejects.toThrow(
      "archive.org isn't answering right now. Try again in a minute.",
    );
    await expect(shuffle(archiveSettings(), fakeFetch([[/./, "offline"]]), seq())).rejects.toThrow(
      "Can't reach archive.org. Check your connection and try again.",
    );
  });

  it("reports an error archive.org puts in the body", async () => {
    const f = fakeFetch([[/./, ok({ error: "[DEEP_PAGING] too deep" })]]);
    await expect(shuffle(archiveSettings(), f, seq())).rejects.toThrow("archive.org: [DEEP_PAGING] too deep");
  });
});

/** The saved master, as master `id`, with or without its videos. */
function master(id: string, withVideo: boolean): unknown {
  const m = fixture("discogs-master.json");
  m.id = Number(id);
  if (!withVideo) delete m.videos;
  return m;
}

const countReply = (items: number): Reply =>
  ok({ pagination: { page: 1, pages: items, per_page: 1, items }, results: [] });

describe("shuffle: Discogs", () => {
  it("asks for a token first", async () => {
    const f = fakeFetch([]);
    await expect(shuffle(discogsSettings(""), f, seq())).rejects.toThrow(
      "Add your Discogs token in Settings (free: discogs.com → Settings → Developers).",
    );
    expect(f.calls).toHaveLength(0);
  });

  it("finds a master, sending the token and the filters", async () => {
    const f = fakeFetch([
      [/database\/search.*per_page=1&/, countReply(2480)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\/2587145$/, ok(master("2587145", true))],
    ]);
    const s = discogsSettings("tok123", { genre: "Funk / Soul", style: "Funk", decade: "1970s", country: "Brazil" });
    // page: floor(0.5 * 496) + 1 = 249; then the 2nd of 5 results; then the first video
    const { record: r, total } = await shuffle(s, f, seq(0.5, 0.2, 0));
    expect(total).toBe(2480);
    expect(r).toMatchObject({
      source: "discogs",
      id: "2587145",
      artist: "Funkadelic",
      title: "(Not Just) Knee Deep",
      label: "Tapecar",
      country: "Brazil",
      detail: "Funk / Soul · P.Funk",
      pageUrl: "https://www.discogs.com/master/16216-Funkadelic-Not-Just-Knee-Deep",
      youtubeId: "zg_-872I_Cs",
    });

    expect(f.calls.map((c) => c.url)).toHaveLength(3);
    for (const c of f.calls) expect(c.headers).toEqual({ Authorization: "Discogs token=tok123" });
    const [count, page, one] = f.calls.map((c) => c.url);
    for (const u of [count, page]) {
      expect(param(u, "genre")).toBe("Funk / Soul");
      expect(param(u, "style")).toBe("Funk");
      expect(param(u, "year")).toBe("1970-1979");
      expect(param(u, "country")).toBe("Brazil");
      expect(param(u, "type")).toBe("master");
    }
    expect(param(count, "per_page")).toBe("1");
    expect(param(page, "per_page")).toBe("5");
    // 2480 results -> 496 pages of 5
    expect(param(page, "page")).toBe("249");
    expect(one).toBe("https://api.discogs.com/masters/2587145");
  });

  it("moves on to the next master when one has no videos", async () => {
    const f = fakeFetch([
      [/database\/search.*per_page=1&/, countReply(2480)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\/3643764$/, ok(fixture("discogs-master-novideos.json"))],
      [/\/masters\/2587145$/, ok(master("2587145", true))],
    ]);
    const { record: r } = await shuffle(discogsSettings(), f, seq());
    expect(r.id).toBe("2587145");
    expect(r.label).toBe("Tapecar");
    expect(f.calls.filter((c) => c.url.includes("/masters/"))).toHaveLength(2);
  });

  it("tries 3 masters on a page, then a second page, then gives up", async () => {
    const f = fakeFetch([
      [/database\/search.*per_page=1&/, countReply(2480)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\/(\d+)$/, (url) => ok(master(url.split("/").pop()!, false))],
    ]);
    await expect(shuffle(discogsSettings(), f, seq())).rejects.toThrow(/YouTube/);
    expect(f.calls.filter((c) => c.url.includes("/masters/"))).toHaveLength(6);
    expect(f.calls.filter((c) => c.url.includes("per_page=5"))).toHaveLength(2);
    expect(f.calls.some((c) => c.url.includes("/releases/"))).toBe(false);
  });

  it("stays within Discogs's first 10,000 results", async () => {
    const f = fakeFetch([
      [/database\/search.*per_page=1&/, countReply(26146)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\//, ok(master("1", true))],
    ]);
    const { total } = await shuffle(discogsSettings(), f, seq(0.9999999));
    expect(total).toBe(26146);
    expect(param(f.calls[1].url, "page")).toBe("2000");
  });

  it("skips a master that is gone", async () => {
    const f = fakeFetch([
      [/database\/search.*per_page=1&/, countReply(2480)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\/3643764$/, { status: 404 }],
      [/\/masters\/2587145$/, ok(master("2587145", true))],
    ]);
    expect((await shuffle(discogsSettings(), f, seq())).record.id).toBe("2587145");
  });

  it("says when nothing matches, with a NoMatchError", async () => {
    const f = fakeFetch([[/database\/search/, countReply(0)]]);
    const dig = shuffle(discogsSettings("tok", { genre: "Hip Hop", decade: "1950s", country: "Japan" }), f, seq());
    await expect(dig).rejects.toThrow("No Discogs records match these filters.");
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
  });

  it("sends free text as q", async () => {
    const f = fakeFetch([[/database\/search/, countReply(0)]]);
    await shuffle(discogsSettings("tok", { query: "ska" }), f, seq()).catch(() => null);
    expect(param(f.calls[0].url, "q")).toBe("ska");
  });

  it.each([
    [401, "Discogs refused the token. Check it in Settings."],
    [429, "Discogs is busy. Wait a minute and try again."],
    [500, "Discogs isn't answering right now. Try again in a minute."],
  ])("reports HTTP %i", async (status, message) => {
    await expect(shuffle(discogsSettings(), fakeFetch([[/./, { status }]]), seq())).rejects.toThrow(message);
  });

  it("reports HTTP errors on a master too", async () => {
    const f = fakeFetch([
      [/database\/search.*per_page=1&/, countReply(2480)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\//, { status: 429 }],
    ]);
    await expect(shuffle(discogsSettings(), f, seq())).rejects.toThrow("Discogs is busy. Wait a minute and try again.");
  });

  it("reports no connection", async () => {
    await expect(shuffle(discogsSettings(), fakeFetch([[/./, "offline"]]), seq())).rejects.toThrow(
      "Can't reach Discogs. Check your connection and try again.",
    );
  });
});

function europeanaSettings(key = "eukey", over: Partial<EuropeanaFilters> = {}): Case {
  return { query: { api: "europeana", filters: { decade: "", country: "", word: "", ...over } }, keys: { ...KEYS, europeanaKey: key } };
}
function qfs(url: string): string[] {
  return [...url.matchAll(/[?&]qf=([^&]*)/g)].map((m) => decodeURIComponent(m[1]));
}

describe("shuffle: Europeana", () => {
  it("asks for a key first", async () => {
    const f = fakeFetch([]);
    await expect(shuffle(europeanaSettings(" "), f, seq())).rejects.toThrow(
      "Add your Europeana API key in Settings (free: pro.europeana.eu → Get an API key).",
    );
    expect(f.calls).toHaveLength(0);
  });

  it("finds a record with one randomly sorted search", async () => {
    const f = fakeFetch([[/api\.europeana\.eu\/record\/v2\/search\.json/, ok(fixture("europeana-search.json"))]]);
    const { record: r, total } = await shuffle(europeanaSettings("eukey", { decade: "1930s", country: "Romania", word: "hora" }), f, seq(0.5));
    expect(total).toBe(fixture("europeana-search.json").totalResults);
    expect(total).toBeGreaterThan(0);
    expect(r).toMatchObject({ source: "europeana", title: "Sârba și Hora din Teiș", detail: "Romania · CC BY-SA 4.0" });

    expect(f.calls).toHaveLength(1);
    const url = f.calls[0].url;
    expect(param(url, "wskey")).toBe("eukey");
    expect(param(url, "query")).toBe("hora");
    expect(qfs(url)).toEqual([
      "TYPE:SOUND",
      "MIME_TYPE:audio/mpeg",
      '-DATA_PROVIDER:"National Library of France"',
      '-DATA_PROVIDER:"National Library of Latvia"',
      '-DATA_PROVIDER:"National Library of Finland"',
      "YEAR:[1930 TO 1939]",
      'COUNTRY:"Romania"',
    ]);
    // A random sort reaches every match; plain paging stops at 1,000.
    expect(param(url, "sort")).toBe("random_500000000");
    expect(param(url, "start")).toBe("1");
    expect(param(url, "rows")).toBe("3");
    expect(f.calls[0].headers).toBeUndefined();
  });

  it("uses a new sort seed each time", async () => {
    const f = fakeFetch([[/search\.json/, ok(fixture("europeana-search.json"))]]);
    await shuffle(europeanaSettings(), f, seq(0.1));
    await shuffle(europeanaSettings(), f, seq(0.2));
    expect(param(f.calls[0].url, "sort")).not.toBe(param(f.calls[1].url, "sort"));
  });

  it("moves on to the next item when one has no audio", async () => {
    const body = fixture("europeana-search.json");
    delete body.items[0].edmIsShownBy;
    const f = fakeFetch([[/search\.json/, ok(body)]]);
    const { record: r } = await shuffle(europeanaSettings(), f, seq());
    expect(r.title).toBe("Hora lui Teișanu");
  });

  it("gives up after 3 items without audio", async () => {
    const body = fixture("europeana-search.json");
    for (const item of body.items) delete item.edmIsShownBy;
    const f = fakeFetch([[/search\.json/, ok(body)]]);
    await expect(shuffle(europeanaSettings(), f, seq())).rejects.toThrow(/playable record on Europeana/);
    expect(f.calls).toHaveLength(1);
  });

  it("says when nothing matches, with a NoMatchError", async () => {
    const f = fakeFetch([[/search\.json/, ok({ success: true, itemsCount: 0, totalResults: 0, items: [] })]]);
    const dig = shuffle(europeanaSettings("eukey", { decade: "1930s", country: "Finland", word: "hora" }), f, seq());
    await expect(dig).rejects.toThrow("No Europeana recordings match these filters.");
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
  });

  it("keeps to the Music collection and quotes each word when asked", async () => {
    const f = fakeFetch([[/search\.json/, ok(fixture("europeana-search.json"))]]);
    await shuffle(europeanaSettings("eukey", { words: ["jazz", "hip hop"], music: true }), f, seq());
    expect(param(f.calls[0].url, "theme")).toBe("music");
    expect(param(f.calls[0].url, "query")).toBe('"jazz" "hip hop"');
  });

  it.each([
    [401, "Europeana refused the key. Check it in Settings."],
    [403, "Europeana refused the key. Check it in Settings."],
    [429, "Europeana is busy. Wait a minute and try again."],
    [500, "Europeana isn't answering right now. Try again in a minute."],
  ])("reports HTTP %i", async (status, message) => {
    await expect(shuffle(europeanaSettings(), fakeFetch([[/./, { status }]]), seq())).rejects.toThrow(message);
  });

  it("reports an error Europeana puts in the body", async () => {
    const f = fakeFetch([[/./, ok({ success: false, error: "Invalid query" })]]);
    await expect(shuffle(europeanaSettings(), f, seq())).rejects.toThrow("Europeana: Invalid query");
  });

  it("reports no connection", async () => {
    await expect(shuffle(europeanaSettings(), fakeFetch([[/./, "offline"]]), seq())).rejects.toThrow(
      "Can't reach Europeana. Check your connection and try again.",
    );
  });
});

function freesoundSettings(key = "fskey", over: Partial<FreesoundFilters> = {}): Case {
  return { query: { api: "freesound", filters: { word: "", maxSeconds: "", license: "", ...over } }, keys: { ...KEYS, freesoundKey: key } };
}

describe("shuffle: Freesound", () => {
  it("asks for a key first", async () => {
    const f = fakeFetch([]);
    await expect(shuffle(freesoundSettings(""), f, seq())).rejects.toThrow(
      "Add your Freesound API key in Settings (free: freesound.org/apiv2/apply).",
    );
    expect(f.calls).toHaveLength(0);
  });

  it("counts, then picks a random page and a sound on it", async () => {
    const f = fakeFetch([
      [/page_size=1&/, ok({ count: 4821, next: null, previous: null, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ]);
    const s = freesoundSettings("fskey", { word: "drum", maxSeconds: "30", license: "cc0" });
    const { record: r, total } = await shuffle(s, f, seq(0.5, 0));
    expect(total).toBe(4821);
    expect(r).toMatchObject({ source: "freesound", id: "188046", label: "Freesound" });

    expect(f.calls).toHaveLength(2);
    const [count, page] = f.calls.map((c) => c.url);
    for (const u of [count, page]) {
      expect(param(u, "token")).toBe("fskey");
      expect(param(u, "query")).toBe("drum");
      expect(param(u, "filter")).toBe('duration:[0 TO 30] license:"Creative Commons 0"');
      expect(param(u, "sort")).toBeUndefined();
    }
    expect(param(page, "page_size")).toBe("15");
    // 4821 results -> 322 pages of 15; floor(0.5 * 322) + 1 = 162
    expect(param(page, "page")).toBe("162");
    expect(f.calls.every((c) => !c.headers)).toBe(true);
  });

  it("searches with the login in a Bearer header, and no token, when logged in", async () => {
    const f = fakeFetch([
      [/page_size=1&/, ok({ count: 30, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ]);
    const auth = { accessToken: "acc", refreshToken: "ref", expiresAt: Date.now() + 86_400_000, username: "tom" };
    const c: Case = { ...freesoundSettings("fskey"), keys: { ...KEYS, freesoundKey: "fskey", freesoundAuth: auth } };
    await shuffle(c, f, seq(0, 0));
    expect(f.calls).toHaveLength(2);
    for (const call of f.calls) {
      expect(param(call.url, "token")).toBeUndefined();
      expect(call.headers).toEqual({ Authorization: "Bearer acc" });
    }
  });

  it("needs no key when logged in", async () => {
    const f = fakeFetch([[/search\/text/, ok({ count: 0, results: [] })]]);
    const auth = { accessToken: "acc", refreshToken: "ref", expiresAt: 0, username: "" };
    const c: Case = { ...freesoundSettings(""), keys: { ...KEYS, freesoundKey: "", freesoundAuth: auth } };
    await expect(shuffle(c, f, seq())).rejects.toBeInstanceOf(NoMatchError);
  });

  it("says to log in again when Freesound refuses the login", async () => {
    const f = fakeFetch([[/search\/text/, { status: 401 }]]);
    const auth = { accessToken: "acc", refreshToken: "ref", expiresAt: 0, username: "" };
    const c: Case = { ...freesoundSettings(""), keys: { ...KEYS, freesoundAuth: auth } };
    await expect(shuffle(c, f, seq())).rejects.toThrow("Freesound refused the login. Log in to Freesound again in Settings.");
  });

  it("stays within Freesound's 10,000 results and varies the sort on big searches", async () => {
    const f = fakeFetch([
      [/page_size=1&/, ok({ count: 612345, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ]);
    await shuffle(freesoundSettings(), f, seq(0.9999, 0.9999, 0));
    const page = f.calls[1].url;
    expect(Number(param(page, "page")) * 15).toBeLessThanOrEqual(10000 + 14);
    expect(param(page, "sort")).toMatch(/^(created|downloads)_(asc|desc)$/);
  });

  it("tries other sounds on the page when one has no preview", async () => {
    const f = fakeFetch([
      [/page_size=1&/, ok({ count: 3, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ]);
    // Page 1; the first pick is the sound without previews (index 2).
    const { record: r } = await shuffle(freesoundSettings(), f, seq(0, 0.99, 0));
    expect(r.id).toBe("188046");
  });

  it("gives up when no sound on the page has a preview", async () => {
    const body = fixture("freesound-search.json");
    for (const s of body.results) s.previews = {};
    const f = fakeFetch([
      [/page_size=1&/, ok({ count: 3, results: [] })],
      [/search\/text/, ok(body)],
    ]);
    await expect(shuffle(freesoundSettings(), f, seq())).rejects.toThrow(/playable sound on Freesound/);
  });

  it("says when nothing matches, with a NoMatchError", async () => {
    const f = fakeFetch([[/search\/text/, ok({ count: 0, results: [] })]]);
    const dig = shuffle(freesoundSettings("fskey", { word: "zzz", maxSeconds: "30", license: "cc0" }), f, seq());
    await expect(dig).rejects.toThrow("No Freesound sounds match these filters.");
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
  });

  it.each([
    [401, "Freesound refused the key. Check it in Settings."],
    [403, "Freesound refused the key. Check it in Settings."],
    [429, "Freesound is busy. Wait a minute and try again."],
    [500, "Freesound isn't answering right now. Try again in a minute."],
  ])("reports HTTP %i", async (status, message) => {
    await expect(shuffle(freesoundSettings(), fakeFetch([[/./, { status }]]), seq())).rejects.toThrow(message);
  });

  it("reports no connection", async () => {
    await expect(shuffle(freesoundSettings(), fakeFetch([[/./, "offline"]]), seq())).rejects.toThrow(
      "Can't reach Freesound. Check your connection and try again.",
    );
  });
});

describe("shuffle with a known crate size", () => {
  // The page remembers each crate's size, so the next dig can skip the request that only counts.
  async function calls(settings: Case, routes: Route[], knownTotal?: number) {
    const f = fakeFetch(routes);
    const dig = await shuffle(settings, f, seq(0.5, 0.2, 0), knownTotal);
    return { count: f.calls.length, urls: f.calls.map((c) => c.url), total: dig.total };
  }

  it("archive.org skips the count search", async () => {
    const routes: Route[] = [
      [/advancedsearch.*page=1&/, searchReply(7490, ["first"])],
      [/advancedsearch/, searchReply(7490, [ARCHIVE_ID])],
      [/\/metadata\//, ok(fixture("archive-metadata.json"))],
    ];
    const fresh = await calls(archiveSettings(), routes);
    const known = await calls(archiveSettings(), routes, 7490);
    expect(known.count).toBe(fresh.count - 1);
    expect(known.total).toBe(7490);
    // The pick still lands inside the known size: floor(0.5 * 7490) + 1 = 3746.
    expect(param(known.urls[0], "page")).toBe("3746");
  });

  it("Discogs skips the count search", async () => {
    const routes: Route[] = [
      [/database\/search.*per_page=1&/, countReply(2480)],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\/\d+$/, (url) => ok(master(url.split("/").pop()!, true))],
    ];
    const fresh = await calls(discogsSettings(), routes);
    const known = await calls(discogsSettings(), routes, 2480);
    expect(known.count).toBe(fresh.count - 1);
    expect(known.total).toBe(2480);
    expect(known.urls.some((u) => param(u, "per_page") === "1")).toBe(false);
  });

  it("Freesound skips the count search", async () => {
    const routes: Route[] = [
      [/page_size=1&/, ok({ count: 4821, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ];
    const fresh = await calls(freesoundSettings(), routes);
    const known = await calls(freesoundSettings(), routes, 4821);
    expect(known.count).toBe(fresh.count - 1);
    expect(known.total).toBe(4821);
    expect(param(known.urls[0], "page_size")).toBe("15");
  });

  it("Europeana has no count search: one request either way, and the fresh total wins", async () => {
    const routes: Route[] = [[/search\.json/, ok(fixture("europeana-search.json"))]];
    const known = await calls(europeanaSettings(), routes, 5);
    expect(known.count).toBe(1);
    expect(known.total).toBe(fixture("europeana-search.json").totalResults);
  });

  it("counts again when the known size is 0 or missing", async () => {
    const routes: Route[] = [
      [/page_size=1&/, ok({ count: 4821, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ];
    expect((await calls(freesoundSettings(), routes, 0)).count).toBe(2);
    expect((await calls(freesoundSettings(), routes, undefined)).count).toBe(2);
  });
});

function wikimediaSettings(over: Partial<WikimediaFilters> = {}): Case {
  return { query: { api: "wikimedia", filters: { word: "", license: "pd", ...over } }, keys: KEYS };
}

describe("shuffle: Wikimedia Commons", () => {
  it("finds a file and counts in one request, sending Api-User-Agent", async () => {
    const f = fakeFetch([[/commons\.wikimedia\.org\/w\/api\.php/, ok(fixture("wikimedia-search.json"))]]);
    const { record: r, total } = await shuffle(wikimediaSettings({ word: "koral" }), f, seq(0.25));
    expect(total).toBe(68916);
    expect(r.source).toBe("wikimedia");
    expect(r.title).toBe("Gud trefaldig, statt oss bi");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].headers).toEqual({ "Api-User-Agent": expect.stringMatching(/^CrateDig\/\d+\.\d+\.\d+ \(https:\/\/github\.com\/charlesvestal\)$/) });
    expect(param(f.calls[0].url, "gsrsearch")).toMatch(/haswbstatement:P6216=Q19652\|P275=Q6938433 koral$/);
    expect(param(f.calls[0].url, "gsrsort")).toBe("random");
    expect(param(f.calls[0].url, "requestid")).toBe("250000000");
  });

  it("skips files that aren't real audio, or (public domain only) aren't public domain", async () => {
    const reply = fixture("wikimedia-search-any.json");
    reply.query.pages.find((p: any) => p.index === 1).imageinfo[0].mime = "audio/midi";
    const f = fakeFetch([[/api\.php/, ok(reply)]]);
    const pd = await shuffle(wikimediaSettings(), f, seq());
    // 1 is MIDI now, 2 and 3 are CC BY: 5 (a public domain Reagan recording) is the first that fits.
    expect(pd.record.title).toMatch(/^Remarks by President Ronald Reagan/);
    const any = await shuffle(wikimediaSettings({ license: "any" }), f, seq());
    expect(any.record.title).toBe("Nocturne in D-flat Major, Op. 27, No. 2 xo");
  });

  it("searches again once, then gives up, when no file fits", async () => {
    const reply = fixture("wikimedia-search.json");
    for (const p of reply.query.pages) p.imageinfo[0].mime = "audio/midi";
    const f = fakeFetch([[/api\.php/, ok(reply)]]);
    await expect(shuffle(wikimediaSettings(), f, seq(0.1, 0.2))).rejects.toThrow(
      "Couldn't find a playable file on Wikimedia Commons. Dig again.",
    );
    expect(f.calls).toHaveLength(2);
    expect(f.calls.map((c) => param(c.url, "requestid"))).toEqual(["100000000", "200000000"]);
  });

  it("says when nothing matches, with a NoMatchError", async () => {
    const f = fakeFetch([[/api\.php/, ok({ batchcomplete: true, query: { searchinfo: { totalhits: 0 } } })]]);
    const dig = shuffle(wikimediaSettings({ word: "zzqx" }), f, seq());
    await expect(dig).rejects.toThrow("No Wikimedia Commons files match these filters.");
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
  });

  it("searches a genre's category in place of the music category", async () => {
    const f = fakeFetch([[/api\.php/, ok(fixture("wikimedia-search.json"))]]);
    await shuffle(wikimediaSettings({ music: true, category: "Audio files of jazz music" }), f, seq());
    const search = param(f.calls[0].url, "gsrsearch")!;
    expect(search).toMatch(/ deepcategory:"Audio files of jazz music"$/);
    expect(search).not.toContain("Audio files of music");
  });

  it("keeps to music and a decade's category, and quotes phrases", async () => {
    const f = fakeFetch([[/api\.php/, ok(fixture("wikimedia-search.json"))]]);
    await shuffle(wikimediaSettings({ music: true, decade: "1920s", words: ["jazz", "hip hop"] }), f, seq());
    expect(param(f.calls[0].url, "gsrsearch")).toMatch(
      /haswbstatement:P6216=Q19652\|P275=Q6938433 deepcategory:"Audio files of music" deepcategory:"Audio files of the 1920s" jazz "hip hop"$/,
    );
  });

  it("reports an error object in the body, HTTP errors and no connection", async () => {
    const f = fakeFetch([[/api\.php/, ok(fixture("wikimedia-offset-error.json"))]]);
    await expect(shuffle(wikimediaSettings(), f, seq())).rejects.toThrow(
      /^Wikimedia Commons: Could not retrieve results\. Up to 10000 search results are supported/,
    );
    await expect(shuffle(wikimediaSettings(), fakeFetch([[/./, { status: 503 }]]), seq())).rejects.toThrow(
      "Wikimedia Commons isn't answering right now. Try again in a minute.",
    );
    await expect(shuffle(wikimediaSettings(), fakeFetch([[/./, "offline"]]), seq())).rejects.toThrow(
      "Can't reach Wikimedia Commons. Check your connection and try again.",
    );
  });

  it("tries once more when Commons fails or is too busy", async () => {
    let n = 0;
    const busy = { error: { code: "cirrussearch-too-busy", info: "Search is currently too busy. Please try again later." } };
    const f = fakeFetch([[/api\.php/, () => (n++ === 0 ? ok(busy) : ok(fixture("wikimedia-search.json")))]]);
    const dig = await shuffle(wikimediaSettings(), f, seq());
    expect(dig.record.source).toBe("wikimedia");
    expect(f.calls).toHaveLength(2);
    n = 0;
    const g = fakeFetch([[/api\.php/, () => (n++ === 0 ? { status: 503 } : ok(fixture("wikimedia-search.json")))]]);
    expect((await shuffle(wikimediaSettings(), g, seq())).record.source).toBe("wikimedia");
  });

  it("ignores a known crate size: it counts in the same request", async () => {
    const f = fakeFetch([[/api\.php/, ok(fixture("wikimedia-search.json"))]]);
    const dig = await shuffle(wikimediaSettings(), f, seq(), 5);
    expect(f.calls).toHaveLength(1);
    expect(dig.total).toBe(68916);
  });
});

describe("digCombined", () => {
  const RECORDS: CrateSource[] = ["archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio"];

  function settings(over: Partial<Settings["records"]> = {}, mode: Settings["mode"] = "records"): Settings {
    const s = defaultSettings();
    s.mode = mode;
    s.records = { ...s.records, ...over };
    s.discogsToken = "tok";
    s.europeanaKey = "eu";
    s.freesoundKey = "fs";
    return s;
  }

  /**
   * Every source finds a record, except those in `none` (no match), `broken` (HTTP 503),
   * `offline` (no connection) and `refused` (HTTP 401).
   */
  function world(none: string[] = [], broken: string[] = [], offline: string[] = [], refused: string[] = []): Fetch & { calls: Call[] } {
    const reply = (name: string, found: Reply): Reply =>
      broken.includes(name) ? { status: 503 } : offline.includes(name) ? "offline" : refused.includes(name) ? { status: 401 } : found;
    const archive = (url: string): Reply => {
      const crate = /collection:(\w+)/.exec(query(url))?.[1] ?? "";
      if (none.includes(crate)) return reply(crate, searchReply(0, []));
      return reply(crate, searchReply(100, [`${crate}-item`]));
    };
    const metadata = (url: string): Reply => {
      const m = fixture("archive-metadata.json");
      m.metadata.identifier = url.split("/").pop();
      return ok(m);
    };
    return fakeFetch([
      [/advancedsearch/, archive],
      [/\/metadata\//, metadata],
      [/search\.json/, () => reply("europeana", none.includes("europeana") ? ok({ totalResults: 0, items: [] }) : ok(fixture("europeana-search.json")))],
      [/database\/search.*per_page=1&/, () => reply("discogs", countReply(none.includes("discogs") ? 0 : 2480))],
      [/database\/search/, ok(fixture("discogs-master-search.json"))],
      [/\/masters\/\d+$/, (url) => ok(master(url.split("/").pop()!, true))],
      [/api\.php/, () => reply("wikimedia", none.includes("wikimedia") ? ok({ query: { searchinfo: { totalhits: 0 } } }) : ok(fixture("wikimedia-search.json")))],
      [/search\/text.*page_size=1&/, () => reply("freesound", ok({ count: none.includes("freesound") ? 0 : 4821, results: [] }))],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ]);
  }

  it("picks each source that takes part with equal odds", async () => {
    // Genre Any: five sources take part (not Old-time radio), so 0, 0.2, … 0.8 pick each in turn.
    const picked: string[] = [];
    for (const r of [0, 0.2, 0.4, 0.6, 0.8]) {
      picked.push((await digCombined(settings(), RECORDS, world(), seq(r))).source);
    }
    expect(picked).toEqual(["archive78", "netlabels", "europeana", "discogs", "wikimedia"]);
  });

  it("digs only the sources it is given (on and set up)", async () => {
    const f = world();
    const dig = await digCombined(settings(), ["wikimedia"], f, seq(0.9));
    expect(dig.source).toBe("wikimedia");
    expect(f.calls.every((c) => c.url.includes("commons.wikimedia.org"))).toBe(true);
  });

  it("tries the other sources when the picked one finds nothing", async () => {
    const f = world(["georgeblood"]);
    const dig = await digCombined(settings(), ["archive78", "wikimedia"], f, seq(0));
    expect(dig.source).toBe("wikimedia");
    expect(f.calls[0].url).toContain("archive.org");
  });

  it("names the filters when no source finds anything", async () => {
    const all = ["georgeblood", "netlabels", "europeana", "discogs", "wikimedia"];
    const dig = digCombined(settings({ decade: "1950s", genre: "Jazz", terms: "ska" }), RECORDS, world(all), seq());
    await expect(dig).rejects.toThrow('No records match 1950s, Jazz, "ska". Searched 5 of 5 providers. Try different filters.');
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
    await expect(digCombined(settings(), RECORDS, world(all), seq())).rejects.toThrow("No records found. Searched 5 of 5 providers. Try different filters.");
  });

  it("says how many of the providers that could dig were searched", async () => {
    // Discogs is off or not set up: four of the five Records providers are searched.
    const all = ["georgeblood", "netlabels", "europeana", "wikimedia"];
    const on = RECORDS.filter((s) => s !== "discogs");
    await expect(digCombined(settings({ decade: "1960s", genre: "Jazz" }), on, world(all), seq())).rejects.toThrow(
      "No records match 1960s, Jazz. Searched 4 of 5 providers. Few open-archive recordings are from after the 1950s. Try different filters, or enable additional sources in Settings.",
    );
  });

  it("reports no match, naming providers that didn't answer, when the others find nothing", async () => {
    const f = world(["netlabels", "europeana", "discogs"], ["georgeblood", "wikimedia"]);
    const dig = digCombined(settings({ genre: "Jazz" }), RECORDS, f, seq());
    await expect(dig).rejects.toThrow("No records match Jazz. Searched 5 of 5 providers; Archive 78s and Wikimedia Commons didn't answer. Try different filters.");
    await expect(dig).rejects.toBeInstanceOf(NoMatchError);
  });

  it("reports each provider it tries, and why it left the one before", async () => {
    const steps: unknown[] = [];
    const f = world(["georgeblood"], ["netlabels"]);
    // seq(0) tries the sources in order: Archive 78s (no match), Netlabels (503), then Europeana.
    const dig = await digCombined(settings(), RECORDS, f, seq(0), new Map(), (step) => steps.push(step));
    expect(dig.source).toBe("europeana");
    expect(steps).toEqual([
      { source: "archive78" },
      { source: "netlabels", previous: { source: "archive78", outcome: "none" } },
      { source: "europeana", previous: { source: "netlabels", outcome: "error" } },
    ]);
  });

  it("says the internet can't be reached when no provider could be reached", async () => {
    const all = ["georgeblood", "netlabels", "europeana", "discogs", "wikimedia"];
    await expect(digCombined(settings(), RECORDS, world([], [], all), seq())).rejects.toThrow(
      "Can't reach the internet. Check your connection and press “Dig!” again.",
    );
  });

  it("counts a provider that answered without a playable record, or refused the key, as answered", async () => {
    const f = world(["netlabels", "discogs", "wikimedia"], [], [], ["europeana"]);
    const noMp3 = fixture("archive-metadata.json");
    noMp3.files = [];
    const g = ((url: string, init?: { headers?: Record<string, string> }) =>
      /\/metadata\//.test(url) ? Promise.resolve({ ok: true, status: 200, json: async () => noMp3 }) : f(url, init)) as Fetch;
    const dig = digCombined(settings({ genre: "Jazz" }), RECORDS, g, seq());
    await expect(dig).rejects.toThrow("No records match Jazz. Searched 5 of 5 providers; Europeana refused the key. Try different filters.");
  });

  it("tells the toast a refused key apart from a provider that didn't answer", async () => {
    const steps: unknown[] = [];
    // seq(0) tries Archive 78s (no match), Netlabels (503), Europeana (key refused), then Discogs.
    const f = world(["georgeblood"], ["netlabels"], [], ["europeana"]);
    await digCombined(settings(), RECORDS, f, seq(0), new Map(), (step) => steps.push(step));
    expect(steps.slice(2, 4)).toEqual([
      { source: "europeana", previous: { source: "netlabels", outcome: "error" } },
      { source: "discogs", previous: { source: "europeana", outcome: "refused" } },
    ]);
  });

  it("mentions the 1950s only for a decade from the 1960s on, and additional sources only when some weren't searched", async () => {
    const all = ["georgeblood", "netlabels", "europeana", "discogs", "wikimedia"];
    await expect(digCombined(settings({ decade: "1970s" }), RECORDS, world(all), seq())).rejects.toThrow(
      "No records match 1970s. Searched 5 of 5 providers. Few open-archive recordings are from after the 1950s. Try different filters.",
    );
    await expect(digCombined(settings({ decade: "1930s" }), RECORDS.filter((s) => s !== "discogs"), world(all), seq())).rejects.toThrow(
      "No records match 1930s. Searched 4 of 5 providers. Try different filters, or enable additional sources in Settings.",
    );
  });

  it("digs without a progress callback", async () => {
    expect((await digCombined(settings(), ["wikimedia"], world(), seq(0))).source).toBe("wikimedia");
  });

  it("reports the error when no provider answered", async () => {
    const f = world([], ["georgeblood"]);
    await expect(digCombined(settings(), ["archive78"], f, seq())).rejects.toThrow("archive.org isn't answering right now. Try again in a minute.");
    // A failing source doesn't stop the others.
    const g = world([], ["georgeblood"]);
    expect((await digCombined(settings(), ["archive78", "wikimedia"], g, seq(0))).source).toBe("wikimedia");
  });

  it("digs only Old-time radio with Genre Radio, and never with any other genre", async () => {
    const f = world();
    const radio = await digCombined(settings({ genre: "Radio", decade: "1940s" }), RECORDS, f, seq(0.99));
    expect(radio.source).toBe("radio");
    expect(f.calls.every((c) => c.url.includes("archive.org"))).toBe(true);
    expect(query(f.calls[0].url)).toBe("collection:oldtimeradio AND mediatype:audio AND year:[1940 TO 1949]");

    for (const genre of ["", "Jazz", "Rock", "Stage & Screen"]) {
      for (const r of [0, 0.5, 0.99]) {
        const g = world();
        const dig = await digCombined(settings({ genre }), RECORDS, g, seq(r));
        expect(dig.source).not.toBe("radio");
        expect(g.calls.some((c) => c.url.includes("oldtimeradio"))).toBe(false);
      }
    }
  });

  it("says why when no source takes part", async () => {
    await expect(digCombined(settings({ genre: "Radio" }), ["archive78", "discogs"], world(), seq())).rejects.toThrow(
      "Genre Radio digs Old-time radio, which is off: turn it on in Settings.",
    );
    await expect(digCombined(settings(), [], world(), seq())).rejects.toThrow("No Records provider is on and set up. See Settings.");
  });

  it("remembers each source's number of matches by source and filters, and skips the count next time", async () => {
    const sizes = new Map<string, number>();
    const f = world();
    await digCombined(settings({ genre: "Jazz" }), ["discogs"], f, seq(), sizes);
    expect([...sizes.values()]).toEqual([2480]);
    const counts = () => f.calls.filter((c) => /per_page=1&/.test(c.url)).length;
    expect(counts()).toBe(1);
    await digCombined(settings({ genre: "Jazz" }), ["discogs"], f, seq(), sizes);
    expect(counts()).toBe(1);
    // Other filters are another search.
    await digCombined(settings({ genre: "Rock" }), ["discogs"], f, seq(), sizes);
    expect(counts()).toBe(2);
    expect(sizes.size).toBe(2);
  });

  it("digs Sounds from Freesound, which keeps to CC0 under public domain only", async () => {
    const s = settings({}, "sounds");
    s.sounds = { terms: "drum", maxSeconds: "30", license: "pd" };
    const f = world();
    const dig = await digCombined(s, ["freesound"], f, seq());
    expect(dig.source).toBe("freesound");
    expect(param(f.calls[0].url, "query")).toBe("drum");
    expect(param(f.calls[0].url, "filter")).toBe('duration:[0 TO 30] license:"Creative Commons 0"');
    // Records sources take no part in Sounds.
    await expect(digCombined(s, ["discogs", "wikimedia"], f, seq())).rejects.toThrow("No Sounds provider can dig with these filters.");
  });

  const SOUNDS: CrateSource[] = ["freesound", "archivesfx", "europeanasounds"];

  /** Freesound, Archive sound effects and Europeana sounds, each finding a sound. */
  function soundsWorld(): Fetch & { calls: Call[] } {
    return fakeFetch([
      [/advancedsearch/, searchReply(92721, ["aporee_16532_19634"])],
      [/\/metadata\//, ok(fixture("archive-sfx-aporee.json"))],
      [/search\.json/, ok(fixture("europeana-sounds.json"))],
      [/search\/text.*page_size=1&/, ok({ count: 4821, results: [] })],
      [/search\/text/, ok(fixture("freesound-search.json"))],
    ]);
  }

  it("digs Sounds from Freesound, Archive sound effects and Europeana sounds with equal odds", async () => {
    const s = settings({}, "sounds");
    const picked: string[] = [];
    for (const r of [0, 0.34, 0.67]) picked.push((await digCombined(s, SOUNDS, soundsWorld(), seq(r))).source);
    expect(picked).toEqual(["freesound", "archivesfx", "europeanasounds"]);
  });

  it("digs Archive sound effects across archive.org, marking the record with its crate", async () => {
    const s = settings({}, "sounds");
    s.sounds.terms = "rain";
    const f = soundsWorld();
    const dig = await digCombined(s, ["archivesfx"], f, seq());
    expect(dig.record).toMatchObject({ id: "aporee_16532_19634", collection: "soundeffects" });
    expect(query(f.calls[0].url)).toContain('subject:"field recording"');
    expect(query(f.calls[0].url)).toContain('"rain"');
    expect(query(f.calls[0].url)).not.toContain("licenseurl");
  });

  it("digs Europeana sounds from the nature and soundscape providers with the Europeana key", async () => {
    const s = settings({}, "sounds");
    const f = soundsWorld();
    const dig = await digCombined(s, ["europeanasounds"], f, seq());
    expect(dig.record).toMatchObject({ source: "europeana", collection: "sounds" });
    expect(dig.total).toBe(13424);
    expect(param(f.calls[0].url, "wskey")).toBe("eu");
    expect(qfs(f.calls[0].url)).toContain('DATA_PROVIDER:"Sounds of Changes"');
    expect(param(f.calls[0].url, "theme")).toBeUndefined();
  });

  it("under public domain only, digs Archive sound effects with its licence filter and never Europeana sounds", async () => {
    const s = settings({}, "sounds");
    s.sounds.license = "pd";
    for (const r of [0, 0.5, 0.99]) {
      const f = soundsWorld();
      const dig = await digCombined(s, SOUNDS, f, seq(r));
      expect(dig.source).not.toBe("europeanasounds");
      expect(f.calls.some((c) => c.url.includes("europeana"))).toBe(false);
      for (const c of f.calls.filter((c) => c.url.includes("advancedsearch"))) expect(query(c.url)).toContain("licenseurl:");
    }
  });

  it("with a Length of 2 minutes, tries more archive.org items for a short enough file", async () => {
    const s = settings({}, "sounds");
    s.sounds.maxSeconds = "120";
    const long = fixture("archive-sfx-aporee.json");
    long.files = long.files.map((file: Record<string, unknown>) => ({ ...file, length: "300" }));
    let n = 0;
    const f = fakeFetch([
      [/advancedsearch/, searchReply(500, ["item"])],
      [/\/metadata\//, () => (++n < 5 ? ok(long) : ok(fixture("archive-sfx-aporee.json")))],
    ]);
    const dig = await digCombined(s, ["archivesfx"], f, seq());
    expect(dig.record.detail).toContain("0:31");
    expect(n).toBe(5);

    const never = fakeFetch([
      [/advancedsearch/, searchReply(500, ["item"])],
      [/\/metadata\//, ok(long)],
    ]);
    await expect(digCombined(s, ["archivesfx"], never, seq())).rejects.toThrow("Couldn't find a sound short enough on archive.org. Dig again.");
    expect(never.calls.filter((c) => c.url.includes("/metadata/"))).toHaveLength(6);
  });

  it("with a Length under 2 minutes, digs only Freesound", async () => {
    const s = settings({}, "sounds");
    s.sounds.maxSeconds = "30";
    await expect(digCombined(s, ["archivesfx", "europeanasounds"], soundsWorld(), seq())).rejects.toThrow(
      "No Sounds provider can dig with these filters. Try removing one.",
    );
    expect((await digCombined(s, SOUNDS, soundsWorld(), seq(0.99))).source).toBe("freesound");
  });
});
