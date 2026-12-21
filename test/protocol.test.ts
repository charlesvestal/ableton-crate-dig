import { describe, expect, it } from "vitest";
import { CRATE_SOURCES, defaultSettings, HISTORY_LIMIT, SAVED_LIMIT, type DigRecord, type Settings } from "../src/model.js";
import { isDigRecord, normalizeHistory, normalizeSaved, normalizeSettings, parseDialogResult } from "../src/protocol.js";

const record: DigRecord = {
  source: "archive",
  id: "78_test",
  artist: "Artist",
  title: "Title",
  year: "1931",
  label: "Victor",
  pageUrl: "https://archive.org/details/78_test",
  audioUrl: "https://archive.org/download/78_test/a.mp3",
};

const fallback: Settings = { ...defaultSettings(), discogsToken: "saved" };

describe("normalizeSettings", () => {
  it("returns defaults for anything that is not an object", () => {
    expect(normalizeSettings(null)).toEqual(defaultSettings());
    expect(normalizeSettings("x")).toEqual(defaultSettings());
    expect(normalizeSettings([])).toEqual(defaultSettings());
  });
  it("keeps valid fields and fills missing ones", () => {
    const settings = normalizeSettings({ mode: "sounds", records: { genre: "Jazz" }, ytDlpPath: "/x/yt-dlp" });
    expect(settings).toEqual({
      ...defaultSettings(),
      mode: "sounds",
      records: { ...defaultSettings().records, genre: "Jazz" },
      ytDlpPath: "/x/yt-dlp",
    });
  });
  it("drops fields of the wrong type and an unknown mode", () => {
    const settings = normalizeSettings({ mode: "spotify", records: { decade: "1930s", country: 5 }, discogsToken: 3 });
    expect(settings.mode).toBe("records");
    expect(settings.records).toEqual({ ...defaultSettings().records, decade: "1930s" });
    expect(settings.discogsToken).toBe("");
  });
  it("turns every source on by default and keeps the switches", () => {
    expect(Object.values(defaultSettings().sources).every(Boolean)).toBe(true);
    const settings = normalizeSettings({ records: {}, sources: { discogs: false, radio: "no", nasa: false } });
    expect(settings.sources).toEqual({ ...defaultSettings().sources, discogs: false });
    expect(Object.keys(settings.sources)).not.toContain("nasa");
  });
  it("reads the Sounds filters, falling back to any licence for an unknown one", () => {
    const settings = normalizeSettings({ sounds: { terms: "snare", maxSeconds: "30", license: "pd" } });
    expect(settings.sounds).toEqual({ terms: "snare", maxSeconds: "30", license: "pd" });
    expect(normalizeSettings({ sounds: { license: "cc-by" } }).sounds.license).toBe("");
  });
  it("trims the token and the yt-dlp path", () => {
    const settings = normalizeSettings({ discogsToken: "  abc \n", ytDlpPath: " /a/b " });
    expect(settings.discogsToken).toBe("abc");
    expect(settings.ytDlpPath).toBe("/a/b");
  });
  it("trims the keys", () => {
    const settings = normalizeSettings({ europeanaKey: " eu \n", freesoundKey: "\tfs " });
    expect(settings.europeanaKey).toBe("eu");
    expect(settings.freesoundKey).toBe("fs");
  });
  it("ignores extra fields", () => {
    expect(normalizeSettings({ extra: 1 })).toEqual(defaultSettings());
  });
  it("keeps a volume from 0 to 1, and otherwise full volume", () => {
    expect(normalizeSettings({ volume: 0 }).volume).toBe(0);
    expect(normalizeSettings({ volume: 0.4 }).volume).toBe(0.4);
    for (const volume of [-1, 2, "0.5", null, undefined]) expect(normalizeSettings({ volume }).volume).toBe(1);
  });
  it("auto-plays by default and keeps a boolean autoplay", () => {
    expect(defaultSettings().autoplay).toBe(true);
    expect(normalizeSettings({}).autoplay).toBe(true);
    expect(normalizeSettings({ autoplay: false }).autoplay).toBe(false);
    expect(normalizeSettings({ autoplay: true }).autoplay).toBe(true);
  });
  it("saves WAV by default and keeps a boolean wav", () => {
    expect(defaultSettings().wav).toBe(true);
    expect(normalizeSettings({}).wav).toBe(true);
    expect(normalizeSettings({ wav: false }).wav).toBe(false);
    expect(normalizeSettings({ wav: "no" }).wav).toBe(true);
  });
  it("has no filters set by default", () => {
    expect(defaultSettings().mode).toBe("records");
    expect(defaultSettings().records).toEqual({ decade: "", genre: "", country: "", terms: "" });
    expect(defaultSettings().sounds).toEqual({ terms: "", maxSeconds: "", license: "" });
  });

  it("keeps Used's This project switch, off by default", () => {
    expect(defaultSettings().usedThisProject).toBe(false);
    expect(normalizeSettings({}).usedThisProject).toBe(false);
    expect(normalizeSettings({ usedThisProject: true }).usedThisProject).toBe(true);
    expect(normalizeSettings({ usedThisProject: "yes" }).usedThisProject).toBe(false);
  });

  it("downloads Freesound originals by default and keeps a boolean freesoundOriginals", () => {
    expect(defaultSettings().freesoundOriginals).toBe(true);
    expect(normalizeSettings({}).freesoundOriginals).toBe(true);
    expect(normalizeSettings({ freesoundOriginals: false }).freesoundOriginals).toBe(false);
    expect(normalizeSettings({ freesoundOriginals: "no" }).freesoundOriginals).toBe(true);
  });

  it("keeps a valid Freesound login, and has none by default", () => {
    const auth = { accessToken: "a", refreshToken: "r", expiresAt: 1_700_000_000_000, username: "tom" };
    expect(defaultSettings()).not.toHaveProperty("freesoundAuth");
    expect(normalizeSettings({})).not.toHaveProperty("freesoundAuth");
    expect(normalizeSettings({ freesoundAuth: { ...auth, extra: 1 } }).freesoundAuth).toEqual(auth);
    expect(normalizeSettings({ freesoundAuth: { ...auth, username: undefined } }).freesoundAuth).toEqual({ ...auth, username: "" });
  });

  it("drops a Freesound login that is broken", () => {
    const auth = { accessToken: "a", refreshToken: "r", expiresAt: 1, username: "tom" };
    for (const bad of [
      "token",
      { ...auth, accessToken: "" },
      { ...auth, refreshToken: 3 },
      { ...auth, expiresAt: "soon" },
      { ...auth, expiresAt: Number.NaN },
    ]) {
      expect(normalizeSettings({ freesoundAuth: bad })).not.toHaveProperty("freesoundAuth");
    }
  });

  it("falls back to the default autoplay for a non-boolean", () => {
    expect(normalizeSettings({ autoplay: "false" }).autoplay).toBe(true);
    expect(normalizeSettings({ autoplay: 0 }).autoplay).toBe(true);
    expect(normalizeSettings({ autoplay: null }).autoplay).toBe(true);
  });
});

describe("normalizeSettings with settings saved before the Records and Sounds crates", () => {
  const keys = { discogsToken: "tok", europeanaKey: "eu", freesoundKey: "fs", ytDlpPath: "/y", autoplay: false, wav: false };
  const old = (source: string, filters: Record<string, unknown>) => normalizeSettings({ source, ...filters, ...keys });

  it("keeps the keys and preferences", () => {
    const settings = old("archive", {});
    expect(settings).toMatchObject(keys);
    expect(settings).not.toHaveProperty("source");
    expect(settings).not.toHaveProperty("archive");
  });

  it("loads Archive, Europeana, Discogs and Wikimedia settings into Records", () => {
    expect(old("archive", { archive: { collection: "georgeblood", decade: "1930s", word: "blues", style: "Jazz" } })).toMatchObject({
      mode: "records",
      records: { decade: "1930s", genre: "", country: "", terms: "blues" },
    });
    expect(old("archive", { archive: { collection: "oldtimeradio", decade: "1940s" } }).records).toEqual({
      decade: "1940s", genre: "Radio", country: "", terms: "",
    });
    expect(old("europeana", { europeana: { decade: "1960s", country: "Romania", word: "hora" } }).records).toEqual({
      decade: "1960s", genre: "", country: "Romania", terms: "hora",
    });
    expect(old("discogs", { discogs: { genre: "Funk / Soul", style: "P.Funk", decade: "1970s", country: "Brazil" } })).toMatchObject({
      mode: "records",
      records: { decade: "1970s", genre: "Funk/Soul", country: "Brazil", terms: "" },
    });
    // Discogs genres the shared list doesn't have are dropped.
    expect(old("discogs", { discogs: { genre: "Non-Music" } }).records.genre).toBe("");
    expect(old("wikimedia", { wikimedia: { word: "rain", license: "any" } }).records.terms).toBe("rain");
  });

  it("loads Freesound settings into Sounds", () => {
    expect(old("freesound", { freesound: { word: "snare", maxSeconds: "5", license: "cc0" } })).toMatchObject({
      mode: "sounds",
      sounds: { terms: "snare", maxSeconds: "5", license: "pd" },
    });
  });

  it("loads NASA settings, now that NASA is gone, into Sounds", () => {
    const settings = old("nasa", { nasa: { word: "liftoff" } });
    expect(settings.mode).toBe("sounds");
    expect(settings.sounds.terms).toBe("liftoff");
    expect(JSON.stringify(settings)).not.toMatch(/nasa/i);
  });

  it("reads an unknown or missing source as Records with no filters", () => {
    expect(normalizeSettings({ source: "spotify" })).toEqual(defaultSettings());
    expect(normalizeSettings({ archive: 5, discogs: "x" })).toEqual(defaultSettings());
  });
});

describe("isDigRecord", () => {
  it("accepts a full archive record and a Discogs record", () => {
    expect(isDigRecord(record)).toBe(true);
    expect(isDigRecord({ ...record, source: "discogs", audioUrl: undefined, youtubeId: "abc", cover: "https://c" })).toBe(true);
  });
  it("needs the audio URL for archive and the video id for Discogs", () => {
    expect(isDigRecord({ ...record, audioUrl: undefined })).toBe(false);
    expect(isDigRecord({ ...record, source: "discogs", audioUrl: undefined })).toBe(false);
  });
  it("accepts Europeana and Freesound records with an audio URL", () => {
    const europeana = { ...record, source: "europeana", detail: "Romania · CC0", license: "http://creativecommons.org/publicdomain/zero/1.0/" };
    expect(isDigRecord(europeana)).toBe(true);
    expect(isDigRecord({ ...europeana, source: "freesound" })).toBe(true);
    expect(isDigRecord({ ...europeana, audioUrl: undefined })).toBe(false);
    expect(isDigRecord({ ...europeana, source: "freesound", audioUrl: "" })).toBe(false);
    expect(isDigRecord({ ...europeana, detail: 3 })).toBe(false);
    expect(isDigRecord({ ...europeana, license: null })).toBe(false);
  });
  it("accepts Wikimedia Commons records with an audio URL and an archive record's crate, but no NASA records any more", () => {
    expect(isDigRecord({ ...record, source: "wikimedia" })).toBe(true);
    expect(isDigRecord({ ...record, source: "nasa" })).toBe(false);
    expect(isDigRecord({ ...record, collection: "netlabels" })).toBe(true);
    expect(isDigRecord({ ...record, collection: 3 })).toBe(false);
  });
  it("accepts a Freesound file type and size, which must be a string and a number", () => {
    const fs = { ...record, source: "freesound", fileType: "wav", fileSize: 1000 };
    expect(isDigRecord(fs)).toBe(true);
    expect(isDigRecord({ ...fs, fileType: 3 })).toBe(false);
    expect(isDigRecord({ ...fs, fileSize: "1000" })).toBe(false);
    expect(normalizeHistory([fs])[0]).toMatchObject({ fileType: "wav", fileSize: 1000 });
  });
  it("accepts a loop flag, which must be a boolean", () => {
    expect(isDigRecord({ ...record, source: "freesound", loop: true })).toBe(true);
    expect(isDigRecord({ ...record, source: "freesound", loop: "yes" })).toBe(false);
  });
  it("rejects missing or wrong-typed fields", () => {
    expect(isDigRecord({ ...record, title: 3 })).toBe(false);
    expect(isDigRecord({ ...record, source: "x" })).toBe(false);
    expect(isDigRecord({ ...record, cover: 1 })).toBe(false);
    const { year: _year, ...noYear } = record;
    expect(isDigRecord(noYear)).toBe(false);
  });
});

describe("parseDialogResult", () => {
  const cancel = { action: "cancel", settings: fallback, history: [] };

  it("cancels with the fallback for empty, non-JSON or odd input", () => {
    expect(parseDialogResult("", fallback)).toEqual(cancel);
    expect(parseDialogResult("not json", fallback)).toEqual(cancel);
    expect(parseDialogResult("42", fallback)).toEqual(cancel);
    expect(parseDialogResult("null", fallback)).toEqual(cancel);
    expect(parseDialogResult(JSON.stringify({ action: "explode", settings: {}, history: [] }), fallback)).toEqual(cancel);
  });
  it("parses a use result", () => {
    const text = JSON.stringify({ action: "use", record, settings: { mode: "sounds" }, history: [record] });
    expect(parseDialogResult(text, fallback)).toEqual({
      action: "use",
      record,
      settings: { ...defaultSettings(), mode: "sounds" },
      history: [record],
    });
  });
  it("parses a cancel result with settings and history", () => {
    const text = JSON.stringify({ action: "cancel", settings: { discogsToken: "t" }, history: [record] });
    expect(parseDialogResult(text, fallback)).toEqual({
      action: "cancel",
      settings: { ...defaultSettings(), discogsToken: "t" },
      history: [record],
    });
  });
  it("cancels when a use result has no valid record, keeping the page's settings, History, Saved and Used", () => {
    // A record the page sent that doesn't pass (here a fileSize of null) must not wipe History or drop settings changes.
    const saved = [{ record, savedAt: 5 }];
    const used = [{ record, usedAt: 6, target: "Slot 1-Audio", project: "P", projectPath: "/p" }];
    const page = { settings: { autoplay: false }, history: [record], saved, used };
    for (const bad of [undefined, { id: 1 }, { ...record, fileSize: null }]) {
      expect(parseDialogResult(JSON.stringify({ action: "use", record: bad, ...page }), fallback)).toEqual({
        action: "cancel",
        settings: { ...defaultSettings(), autoplay: false },
        history: [record],
        saved,
        used,
      });
    }
  });
  it("uses the fallback settings when settings are missing", () => {
    expect(parseDialogResult(JSON.stringify({ action: "cancel", history: [record] }), fallback)).toEqual({
      action: "cancel",
      settings: fallback,
      history: [record],
    });
  });
  it("drops invalid history entries and caps the history", () => {
    const history = [record, { bad: true }, ...Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => ({ ...record, id: `r${i}` }))];
    const result = parseDialogResult(JSON.stringify({ action: "cancel", settings: {}, history }), fallback);
    expect(result.history).toHaveLength(HISTORY_LIMIT);
    expect(result.history[0]).toEqual(record);
    expect(result.history[1].id).toBe("r0");
  });
  it("treats a non-array history as empty", () => {
    expect(parseDialogResult(JSON.stringify({ action: "cancel", settings: {}, history: "x" }), fallback).history).toEqual([]);
  });
  it("keeps detail and license", () => {
    const fs: DigRecord = { ...record, source: "freesound", label: "Freesound", year: "", detail: "CC0 · 0:02", license: "https://creativecommons.org/publicdomain/zero/1.0/" };
    const result = parseDialogResult(JSON.stringify({ action: "use", record: fs, settings: {}, history: [fs] }), fallback);
    expect(result.action === "use" && result.record).toEqual(fs);
    expect(result.history).toEqual([fs]);
  });
  it("keeps a Discogs record's country", () => {
    const dc: DigRecord = { ...record, source: "discogs", youtubeId: "OFT54grpRZE", country: "Brazil", detail: "Funk / Soul · Funk" };
    const result = parseDialogResult(JSON.stringify({ action: "use", record: dc, settings: {}, history: [dc] }), fallback);
    expect(result.action === "use" && result.record).toEqual(dc);
    expect(result.history).toEqual([dc]);
  });
  it("keeps an archive record's crate", () => {
    const net: DigRecord = { ...record, collection: "netlabels", detail: "Album · CC BY 4.0", license: "https://creativecommons.org/licenses/by/4.0/" };
    const result = parseDialogResult(JSON.stringify({ action: "use", record: net, settings: {}, history: [net] }), fallback);
    expect(result.action === "use" && result.record).toEqual(net);
  });
  it("keeps a Freesound record's loop flag", () => {
    const loop: DigRecord = { ...record, source: "freesound", loop: true };
    const result = parseDialogResult(JSON.stringify({ action: "use", record: loop, settings: {}, history: [] }), fallback);
    expect(result.action === "use" && result.record).toEqual(loop);
  });
  it("reads the saved records when the page sends them, and leaves them out when it doesn't", () => {
    const saved = [{ record, savedAt: 5, note: "breaks" }];
    expect(parseDialogResult(JSON.stringify({ action: "cancel", settings: {}, history: [], saved }), fallback).saved).toEqual(saved);
    expect(parseDialogResult(JSON.stringify({ action: "cancel", settings: {}, history: [] }), fallback)).not.toHaveProperty("saved");
    expect(parseDialogResult(JSON.stringify({ action: "use", record, settings: {}, history: [], saved: [] }), fallback).saved).toEqual([]);
  });
  it("keeps only known record fields", () => {
    const text = JSON.stringify({ action: "use", record: { ...record, extra: "x" }, settings: {}, history: [] });
    const result = parseDialogResult(text, fallback);
    expect(result.action === "use" && result.record).toEqual(record);
  });
});

describe("normalizeHistory", () => {
  it("drops NASA records saved before NASA was removed, and keeps the rest", () => {
    const nasa = { ...record, id: "KSC-1", source: "nasa", artist: "NASA Kennedy", label: "NASA" };
    expect(normalizeHistory([nasa, record, { ...record, id: "2", source: "wikimedia" }]).map((r) => r.id)).toEqual(["78_test", "2"]);
  });
});

describe("normalizeSettings with the Sounds providers added later", () => {
  it("turns Archive sound effects and Europeana sounds on when the saved switches don't name them", () => {
    const old = Object.fromEntries(CRATE_SOURCES.filter((s) => s !== "archivesfx" && s !== "europeanasounds").map((s) => [s, s !== "netlabels"]));
    const sources = normalizeSettings({ mode: "sounds", records: {}, sounds: {}, sources: old }).sources;
    expect(sources.archivesfx).toBe(true);
    expect(sources.europeanasounds).toBe(true);
    expect(sources.netlabels).toBe(false);
  });
});

describe("normalizeSaved", () => {
  it("treats anything but an array as no saved records", () => {
    expect(normalizeSaved(undefined)).toEqual([]);
    expect(normalizeSaved({ record })).toEqual([]);
  });

  it("keeps valid entries with their time and note, cleaning the record", () => {
    const saved = normalizeSaved([{ record: { ...record, extra: 1 }, savedAt: 1000, note: "snare at 1:15" }]);
    expect(saved).toEqual([{ record, savedAt: 1000, note: "snare at 1:15" }]);
  });

  it("drops entries whose record isn't valid, and a time or note of the wrong type", () => {
    const saved = normalizeSaved([
      { record: { ...record, source: "nasa" }, savedAt: 1 },
      { savedAt: 2 },
      "x",
      { record, savedAt: "soon", note: 7 },
    ]);
    expect(saved).toEqual([{ record, savedAt: 0 }]);
  });

  it("trims a note to 140 characters and drops an empty one", () => {
    const [long] = normalizeSaved([{ record, savedAt: 1, note: ` ${"x".repeat(200)} ` }]);
    expect(long.note).toHaveLength(140);
    expect(normalizeSaved([{ record, savedAt: 1, note: "  " }])[0]).not.toHaveProperty("note");
  });

  it("keeps the first of two entries for the same record (same source and id)", () => {
    const other = { ...record, source: "wikimedia" as const };
    const saved = normalizeSaved([
      { record, savedAt: 3, note: "first" },
      { record: { ...record, title: "Again" }, savedAt: 2 },
      { record: other, savedAt: 1 },
    ]);
    expect(saved.map((s) => [s.record.source, s.savedAt])).toEqual([["archive", 3], ["wikimedia", 1]]);
  });

  it("keeps at most SAVED_LIMIT", () => {
    const many = Array.from({ length: SAVED_LIMIT + 3 }, (_, i) => ({ record: { ...record, id: `r${i}` }, savedAt: i }));
    expect(normalizeSaved(many)).toHaveLength(SAVED_LIMIT);
    expect(SAVED_LIMIT).toBe(2000);
  });
});
