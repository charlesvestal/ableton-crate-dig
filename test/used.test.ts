import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultSettings, PATH_MAX, TARGET_MAX, USED_LIMIT, type DigRecord, type UsedRecord } from "../src/model.js";
import { buildResult, filterUsed, formatUsedTime, inProject, removeUsed, sameProjectPath, usedDetail, usedLine, usedListText } from "../src/page/logic.js";
import { placementTarget, projectFromImportedPath, projectPathFromPath, projectPathOf } from "../src/place.js";
import { normalizeUsed, parseDialogResult } from "../src/protocol.js";
import { appendUsed, loadState, saveState } from "../src/state.js";

const record: DigRecord = {
  source: "archive",
  id: "x",
  artist: "Bessie Smith",
  title: "St. Louis Blues",
  year: "1925",
  label: "Columbia",
  pageUrl: "https://archive.org/details/x",
  audioUrl: "https://archive.org/download/x/a.mp3",
  collection: "netlabels",
  license: "http://creativecommons.org/licenses/by-nc/3.0/",
};
const entry: UsedRecord = { record, usedAt: 5, target: "Clip in 1-Audio, scene 3", project: "My Song Project", projectPath: "/Users/me/Music/My Song Project" };

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "crate-dig-used-"));
}

describe("normalizeUsed", () => {
  it("gives [] for anything but an array (state saved before Used)", () => {
    expect(normalizeUsed(undefined)).toEqual([]);
    expect(normalizeUsed({})).toEqual([]);
  });
  it("keeps valid entries in order, duplicates included, and drops the rest", () => {
    expect(normalizeUsed([entry, { record: { id: 1 } }, "x", entry])).toEqual([entry, entry]);
  });
  it("fixes a bad time, target or project", () => {
    expect(normalizeUsed([{ record, usedAt: "soon", target: 3 }])).toEqual([{ record, usedAt: 0, target: "", project: "", projectPath: "" }]);
    expect(normalizeUsed([{ record, usedAt: Infinity, target: "  x  ", project: " P ", projectPath: 7 }])).toEqual([{ record, usedAt: 0, target: "x", project: "P", projectPath: "" }]);
  });
  it("loads entries saved before projectPath with \"\", and keeps a path as it is", () => {
    const { projectPath: _p, ...old } = entry;
    expect(normalizeUsed([old])[0].projectPath).toBe("");
    expect(normalizeUsed([entry])[0].projectPath).toBe("/Users/me/Music/My Song Project");
  });
  it("cuts long text and keeps at most USED_LIMIT", () => {
    const long = normalizeUsed([{ ...entry, target: "t".repeat(500), project: "p".repeat(500) }])[0];
    expect(long.target).toHaveLength(TARGET_MAX);
    expect(long.project).toHaveLength(TARGET_MAX);
    expect(normalizeUsed([{ ...entry, projectPath: "/p".repeat(1000) }])[0].projectPath).toHaveLength(PATH_MAX);
    expect(normalizeUsed(Array.from({ length: USED_LIMIT + 3 }, () => entry))).toHaveLength(USED_LIMIT);
  });
});

describe("parseDialogResult and Used", () => {
  it("passes a sent used list on, and leaves it out when not sent", () => {
    const sent = parseDialogResult(JSON.stringify({ action: "cancel", settings: {}, history: [], used: [] }), defaultSettings());
    expect(sent.used).toEqual([]);
    const notSent = parseDialogResult(JSON.stringify({ action: "cancel", settings: {}, history: [] }), defaultSettings());
    expect(notSent.used).toBeUndefined();
  });
});

describe("state and Used", () => {
  it("loads [] from a state.json without used", () => {
    const path = join(tempDir(), "state.json");
    writeFileSync(path, JSON.stringify({ settings: {}, history: [] }));
    expect(loadState(path).used).toEqual([]);
  });
  it("keeps Used when the dialog sends none, and clears it when it sends []", () => {
    const path = join(tempDir(), "state.json");
    saveState(path, { settings: defaultSettings(), history: [], used: [entry] });
    saveState(path, { settings: defaultSettings(), history: [record] });
    expect(loadState(path).used).toEqual([entry]);
    saveState(path, { settings: defaultSettings(), history: [], used: [] });
    expect(loadState(path).used).toEqual([]);
  });
  it("appendUsed puts the newest first, keeps duplicates and the rest of the state, and caps the list", () => {
    const path = join(tempDir(), "state.json");
    const settings = { ...defaultSettings(), mode: "sounds" as const };
    saveState(path, { settings, history: [record], saved: [{ record, savedAt: 1 }] });
    appendUsed(path, entry);
    appendUsed(path, { ...entry, usedAt: 6 });
    const state = loadState(path);
    expect(state.used.map((u) => u.usedAt)).toEqual([6, 5]);
    expect(state.settings).toEqual(settings);
    expect(state.history).toEqual([record]);
    expect(state.saved).toHaveLength(1);
    for (let i = 0; i < USED_LIMIT; i++) appendUsed(path, entry);
    expect(loadState(path).used).toHaveLength(USED_LIMIT);
  });
});

describe("placementTarget", () => {
  it("describes a Session clip, on the track or a new one", () => {
    expect(placementTarget({ kind: "clip", track: "1-Audio", scene: 3, newTrack: false })).toBe("Clip in 1-Audio, scene 3");
    expect(placementTarget({ kind: "clip", track: "Bessie Smith - St. Louis Blues (1925)", trackNumber: 4, scene: 3, newTrack: true })).toBe("New track 4, scene 3");
    expect(placementTarget({ kind: "clip", track: "x", scene: 1, newTrack: true })).toBe("New track, scene 1");
  });
  it("describes a Simpler and a pad", () => {
    expect(placementTarget({ kind: "simpler", track: "2-Drums" })).toBe("Simpler on 2-Drums");
    expect(placementTarget({ kind: "simpler", track: "2-Drums", newDevice: true })).toBe("New Simpler on 2-Drums");
    expect(placementTarget({ kind: "simpler", track: null })).toBe("Simpler");
    expect(placementTarget({ kind: "pad", note: "D1", rack: "Drum Rack", track: "3-Kit" })).toBe("Pad D1 in Drum Rack on 3-Kit");
    expect(placementTarget({ kind: "pad", note: "C1", rack: "Kit", track: null })).toBe("Pad C1 in Kit");
  });
  it("describes an Arrangement clip by bar, and by beat when off the bar line", () => {
    expect(placementTarget({ kind: "arrangement", track: "2-Audio", beat: 16, newTrack: false })).toBe("Arrangement 2-Audio at bar 5");
    expect(placementTarget({ kind: "arrangement", track: "2-Audio", beat: 0, newTrack: false })).toBe("Arrangement 2-Audio at bar 1");
    expect(placementTarget({ kind: "arrangement", track: "2-Audio", beat: 17.5, newTrack: false })).toBe("Arrangement 2-Audio at bar 5, beat 2");
    expect(placementTarget({ kind: "arrangement", track: "x", trackNumber: 3, beat: 4, newTrack: true })).toBe("Arrangement new track 3 at bar 2");
  });
  it("shortens long track names", () => {
    const text = placementTarget({ kind: "simpler", track: "A very long track name that goes on and on" });
    expect(text).toBe("Simpler on A very long track name that…");
  });
});

describe("projectFromImportedPath", () => {
  it("names the folder that holds Samples/Imported", () => {
    expect(projectFromImportedPath("/Users/me/Music/My Song Project/Samples/Imported/x.wav")).toBe("My Song Project");
    expect(projectFromImportedPath("C:\\Users\\me\\Music\\My Song Project\\Samples\\Imported\\x.wav")).toBe("My Song Project");
    expect(projectFromImportedPath("/a/Beat Project/Samples/Imported/sub/x.wav")).toBe("Beat Project");
  });
  it("says Unsaved Set for Live's temp project", () => {
    expect(projectFromImportedPath("/Users/me/Music/Ableton/Live Recordings/2026-12-21 115800 Temp Project/Samples/Imported/x.wav")).toBe("Unsaved Set");
    expect(projectFromImportedPath("/tmp/Untitled Temp Project/Samples/Imported/x.wav")).toBe("Unsaved Set");
    expect(projectFromImportedPath("D:\\Live Recordings\\Thing\\Samples\\Imported\\x.wav")).toBe("Unsaved Set");
  });
  it("gives \"\" when the path doesn't match", () => {
    expect(projectFromImportedPath("/tmp/x.wav")).toBe("");
    expect(projectFromImportedPath("")).toBe("");
    expect(projectFromImportedPath("Samples/Imported/x.wav")).toBe("");
  });
});

describe("projectPathFromPath", () => {
  it("gives the folder that holds Samples/Imported, Recorded, Processed or Collected, with its separators", () => {
    expect(projectPathFromPath("/Users/me/Music/My Song Project/Samples/Imported/x.wav")).toBe("/Users/me/Music/My Song Project");
    expect(projectPathFromPath("/Users/me/Music/My Song Project/Samples/Recorded/1-Audio 0001.wav")).toBe("/Users/me/Music/My Song Project");
    expect(projectPathFromPath("/Users/me/Music/My Song Project/Samples/Processed/Consolidate/a.wav")).toBe("/Users/me/Music/My Song Project");
    expect(projectPathFromPath("/Users/me/Music/My Song Project/Samples/Collected/a.wav")).toBe("/Users/me/Music/My Song Project");
    expect(projectPathFromPath("C:\\Users\\me\\Music\\My Song Project\\Samples\\Imported\\x.wav")).toBe("C:\\Users\\me\\Music\\My Song Project");
  });
  it("counts Live's temp project, so an unsaved Set matches its own imports", () => {
    const temp = "/Users/me/Music/Ableton/Live Recordings/2026-12-21 115800 Temp Project";
    expect(projectPathFromPath(`${temp}/Samples/Imported/x.wav`)).toBe(temp);
  });
  it("gives \"\" for a file outside a project: the User Library, a pack, a temp folder", () => {
    expect(projectPathFromPath("/Users/me/Music/Ableton/User Library/Samples/Drums/kick.wav")).toBe("");
    expect(projectPathFromPath("/Users/me/Music/Ableton/Factory Packs/Drum Booth/Samples/kick.wav")).toBe("");
    expect(projectPathFromPath("/tmp/crate-dig/x.wav")).toBe("");
    expect(projectPathFromPath("Samples/Imported/x.wav")).toBe("");
    expect(projectPathFromPath("")).toBe("");
  });
});

describe("projectPathOf", () => {
  it("takes the first file path that sits in a project folder", () => {
    expect(projectPathOf(["/Library/kick.wav", "", "/a/One Project/Samples/Recorded/r.wav", "/b/Two Project/Samples/Imported/x.wav"])).toBe("/a/One Project");
    expect(projectPathOf([])).toBe("");
    expect(projectPathOf(["/tmp/x.wav"])).toBe("");
  });
  it("stops reading at the first match", () => {
    let read = 0;
    function* paths(): Generator<string> {
      for (const p of ["/x.wav", "/a/P Project/Samples/Imported/x.wav", "/never.wav"]) {
        read++;
        yield p;
      }
    }
    expect(projectPathOf(paths())).toBe("/a/P Project");
    expect(read).toBe(2);
  });
});

describe("This project", () => {
  it("compares project paths, ignoring separators, a trailing slash and, on Windows, case", () => {
    expect(sameProjectPath("/a/My Project", "/a/My Project/")).toBe(true);
    expect(sameProjectPath("/a/My Project", "/a/my project")).toBe(false);
    expect(sameProjectPath("C:\\Music\\My Project", "c:/music/my project")).toBe(true);
    expect(sameProjectPath("", "")).toBe(false);
    expect(sameProjectPath("/a/P", "")).toBe(false);
  });
  it("keeps the used records from the current project; none when it isn't known", () => {
    const here = { ...entry, projectPath: "/a/Here Project" };
    const there = { ...entry, projectPath: "/a/There Project" };
    const old = { ...entry, projectPath: "" };
    expect(inProject([here, there, old, here], "/a/Here Project")).toEqual([here, here]);
    expect(inProject([here, there, old], "")).toEqual([]);
  });
});

describe("Used in the page", () => {
  const at = new Date(2026, 11, 21, 11, 58).getTime();
  const now = new Date(2026, 11, 22, 9, 0).getTime();
  it("formats the time, with the year only when it isn't this year", () => {
    expect(formatUsedTime(at, now)).toBe("21 Dec 11:58");
    expect(formatUsedTime(at, new Date(2027, 0, 2).getTime())).toBe("21 Dec 2026 11:58");
    expect(formatUsedTime(0, now)).toBe("");
  });
  it("gives the detail line: provider, project, target and time", () => {
    expect(usedDetail({ ...entry, usedAt: at }, now)).toBe("via Netlabels · My Song Project · Clip in 1-Audio, scene 3 · 21 Dec 11:58");
    expect(usedDetail({ ...entry, usedAt: 0, project: "", target: "" }, now)).toBe("via Netlabels");
  });
  it("filters by artist, title, label, provider, project and target", () => {
    const other: UsedRecord = { record: { ...record, id: "y", artist: "Other", title: "Song", label: "", collection: "georgeblood" }, usedAt: 1, target: "Simpler on 2-Drums", project: "Unsaved Set" };
    const list = [entry, other];
    expect(filterUsed(list, "bessie")).toEqual([entry]);
    expect(filterUsed(list, "netlabels")).toEqual([entry]);
    expect(filterUsed(list, "song project")).toEqual([entry]);
    expect(filterUsed(list, "simpler")).toEqual([other]);
    expect(filterUsed(list, "unsaved")).toEqual([other]);
    expect(filterUsed(list, "")).toEqual(list);
  });
  it("copies a line with date, project and target", () => {
    expect(usedLine({ ...entry, usedAt: at })).toBe(
      "Bessie Smith – St. Louis Blues (1925) · via Netlabels · CC BY-NC 3.0 · 2026-12-21 11:58 · My Song Project · Clip in 1-Audio, scene 3 · https://archive.org/details/x",
    );
    expect(usedListText([entry, entry]).split("\n")).toHaveLength(2);
  });
  it("buildResult sends used only when given", () => {
    expect(buildResult("cancel", defaultSettings(), [], null).used).toBeUndefined();
    expect(buildResult("cancel", defaultSettings(), [], null, undefined, []).used).toEqual([]);
  });
});

describe("removeUsed", () => {
  const rec = (id: string): DigRecord => ({ source: "archive", id, artist: "A", title: id, year: "", label: "", pageUrl: `https://archive.org/details/${id}` });
  const a1: UsedRecord = { record: rec("a"), usedAt: 1, target: "Clip in 1-Audio, scene 1", project: "P", projectPath: "/P" };
  const a2: UsedRecord = { record: rec("a"), usedAt: 2, target: "Simpler on 2-Drums", project: "P", projectPath: "/P" };
  const b: UsedRecord = { record: rec("b"), usedAt: 3, target: "Clip in 1-Audio, scene 2", project: "P", projectPath: "/P" };

  it("removes only that entry, keeping other uses of the same record", () => {
    expect(removeUsed([b, a2, a1], a2)).toEqual([b, a1]);
  });

  it("matches by record, time and target, not object identity", () => {
    expect(removeUsed([b, a2, a1], { ...a1 })).toEqual([b, a2]);
    expect(removeUsed([b], a1)).toEqual([b]);
  });
});
