import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultSettings, HISTORY_LIMIT, type DigRecord, type SavedRecord } from "../src/model.js";
import { loadState, putFirstInHistory, saveState } from "../src/state.js";

const record: DigRecord = {
  source: "discogs",
  id: "123",
  artist: "A",
  title: "T",
  year: "",
  label: "",
  pageUrl: "https://www.discogs.com/release/123",
  youtubeId: "abc",
};

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "crate-dig-state-"));
}

describe("loadState", () => {
  it("returns defaults without logging when the file is missing", () => {
    const logs: string[] = [];
    expect(loadState(join(tempDir(), "state.json"), (m) => logs.push(m))).toEqual({ settings: defaultSettings(), history: [], saved: [], used: [] });
    expect(logs).toEqual([]);
  });
  it("returns defaults and logs once when the file is unreadable", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, "{not json");
    const logs: string[] = [];
    expect(loadState(path, (m) => logs.push(m))).toEqual({ settings: defaultSettings(), history: [], saved: [], used: [] });
    expect(logs).toHaveLength(1);
  });
  it("returns defaults and logs when the file holds something other than an object", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, "[1,2]");
    const logs: string[] = [];
    expect(loadState(path, (m) => logs.push(m))).toEqual({ settings: defaultSettings(), history: [], saved: [], used: [] });
    expect(logs).toHaveLength(1);
  });
  it("fills missing settings and drops bad history entries", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, JSON.stringify({ settings: { mode: "sounds" }, history: [record, { nope: 1 }] }));
    expect(loadState(path)).toEqual({ settings: { ...defaultSettings(), mode: "sounds" }, history: [record], saved: [], used: [] });
  });
  it("loads a state.json saved before the Records and Sounds crates, NASA included", () => {
    const path = join(tempDir(), "state.json");
    const nasa = { ...record, source: "nasa", id: "KSC-1" };
    const settings = { source: "nasa", nasa: { word: "launch" }, archive: { collection: "georgeblood" }, discogsToken: "t", europeanaKey: "e" };
    writeFileSync(path, JSON.stringify({ settings, history: [nasa, record] }));
    const state = loadState(path);
    expect(state.settings).toEqual({ ...defaultSettings(), mode: "sounds", sounds: { terms: "launch", maxSeconds: "", license: "" }, discogsToken: "t", europeanaKey: "e" });
    expect(state.history).toEqual([record]);
  });
  it("caps the history", () => {
    const path = join(tempDir(), "state.json");
    const history = Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => ({ ...record, id: String(i) }));
    writeFileSync(path, JSON.stringify({ settings: {}, history }));
    expect(loadState(path).history).toHaveLength(HISTORY_LIMIT);
  });
});

describe("loadState and saved records", () => {
  it("loads no saved records from a state.json saved before My Crate", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, JSON.stringify({ settings: {}, history: [record] }));
    expect(loadState(path).saved).toEqual([]);
  });
  it("loads valid saved records and drops the rest", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, JSON.stringify({ settings: {}, history: [], saved: [{ record, savedAt: 1, note: "n" }, { record: { id: 1 } }] }));
    expect(loadState(path).saved).toEqual([{ record, savedAt: 1, note: "n" }]);
  });
});

describe("saveState", () => {
  it("round-trips and creates the folder", () => {
    const path = join(tempDir(), "sub", "state.json");
    const state = { settings: { ...defaultSettings(), discogsToken: "t" }, history: [record], saved: [{ record, savedAt: 9, note: "breaks" }], used: [] };
    saveState(path, state);
    expect(loadState(path)).toEqual(state);
  });
  it("keeps the saved records already in the file when given none (an extension that doesn't pass them)", () => {
    const path = join(tempDir(), "state.json");
    const saved: SavedRecord[] = [{ record, savedAt: 9 }];
    saveState(path, { settings: defaultSettings(), history: [], saved });
    saveState(path, { settings: defaultSettings(), history: [record] });
    expect(loadState(path)).toMatchObject({ history: [record], saved });
    // An empty list is a list: it clears them.
    saveState(path, { settings: defaultSettings(), history: [], saved: [], used: [] });
    expect(loadState(path).saved).toEqual([]);
  });
  it("leaves no temp file behind and overwrites the old file", () => {
    const dir = tempDir();
    const path = join(dir, "state.json");
    saveState(path, { settings: defaultSettings(), history: [] });
    saveState(path, { settings: { ...defaultSettings(), mode: "sounds" }, history: [] });
    expect(readdirSync(dir)).toEqual(["state.json"]);
    expect(JSON.parse(readFileSync(path, "utf8")).settings.mode).toBe("sounds");
  });
  it("caps the history it writes", () => {
    const path = join(tempDir(), "state.json");
    const history = Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => ({ ...record, id: String(i) }));
    saveState(path, { settings: defaultSettings(), history });
    expect(JSON.parse(readFileSync(path, "utf8")).history).toHaveLength(HISTORY_LIMIT);
  });
});

describe("a state file that can't be read", () => {
  it("is moved aside before anything can save over it, and logged", () => {
    const dir = tempDir();
    const path = join(dir, "state.json");
    writeFileSync(path, "{not json");
    const logs: string[] = [];
    expect(loadState(path, (m) => logs.push(m), () => 1766336400000)).toEqual({ settings: defaultSettings(), history: [], saved: [], used: [] });
    const files = readdirSync(dir).sort();
    expect(files).toEqual(["state.json.bad-2025-12-21T17-00-00-000Z"]);
    expect(readFileSync(join(dir, files[0]), "utf8")).toBe("{not json");
    expect(logs.join("\n")).toContain("state.json.bad-2025-12-21T17-00-00-000Z");
    saveState(path, { settings: defaultSettings(), history: [record] });
    expect(readdirSync(dir).sort()).toEqual(["state.json", "state.json.bad-2025-12-21T17-00-00-000Z"]);
  });
  it("is moved aside when it holds something other than an object", () => {
    const dir = tempDir();
    const path = join(dir, "state.json");
    writeFileSync(path, "[1,2]");
    loadState(path, () => {});
    expect(readdirSync(dir).some((f) => f.startsWith("state.json.bad-"))).toBe(true);
    expect(readdirSync(dir)).not.toContain("state.json");
  });
  it("is moved aside when it can't be read at all (a folder in its place)", () => {
    const dir = tempDir();
    const path = join(dir, "state.json");
    mkdirSync(path);
    const logs: string[] = [];
    expect(loadState(path, (m) => logs.push(m)).history).toEqual([]);
    expect(readdirSync(dir).some((f) => f.startsWith("state.json.bad-"))).toBe(true);
    expect(logs.length).toBeGreaterThan(0);
  });
  it("leaves a missing file alone", () => {
    const dir = tempDir();
    loadState(join(dir, "state.json"), () => {});
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("putFirstInHistory", () => {
  it("puts a record first in History, once, keeping everything else", () => {
    const path = join(tempDir(), "state.json");
    const other: DigRecord = { ...record, id: "other" };
    const saved: SavedRecord[] = [{ record: other, savedAt: 5 }];
    saveState(path, { settings: { ...defaultSettings(), autoplay: false }, history: [other, record], saved, used: [] });
    putFirstInHistory(path, record);
    const state = loadState(path);
    expect(state.history.map((r) => r.id)).toEqual(["123", "other"]);
    expect(state.saved).toEqual(saved);
    expect(state.settings.autoplay).toBe(false);
  });
});

describe("a login refreshed while downloading", () => {
  it("is saved with the settings, keeping History, Saved and Used", () => {
    const path = join(tempDir(), "state.json");
    const saved: SavedRecord[] = [{ record, savedAt: 1 }];
    saveState(path, { settings: defaultSettings(), history: [record], saved, used: [] });
    const auth = { accessToken: "new", refreshToken: "r2", expiresAt: 99, username: "tom" };
    saveState(path, { settings: { ...defaultSettings(), freesoundAuth: auth }, history: [record] });
    const state = loadState(path);
    expect(state.settings.freesoundAuth).toEqual(auth);
    expect(state.saved).toEqual(saved);
  });
});
