import { describe, expect, it } from "vitest";
import { CRATE_SOURCES, defaultSettings, HISTORY_LIMIT, platformOf, SAVED_LIMIT, type DigRecord, type SavedRecord, type Settings } from "../src/model.js";
import {
  buildResult,
  freesoundLoginText,
  chipLabel,
  formatTime,
  isFileMissing,
  historyLabel,
  coverUrl,
  restoreAt,
  keyAction,
  loadedSettings,
  previousRecord,
  pushHistory,
  recordDetails,
  safeUrl,
  seekFraction,
  copyHint,
  COPIED_TOAST,
  availableSources,
  blockedSetup,
  digStatus,
  modeName,
  recordSource,
  setupNote,
  viaLabel,
  ffmpegHint,
  GUIDES,
  guidesFor,
  guideLinkParts,
  guideUrls,
  linkAddress,
  setupSteps,
  crateKey,
  digAheadFits,
  digKey,
  shouldDigAhead,
  discName,
  previewErrorMessage,
  filterSaved,
  isSaved,
  removeSaved,
  savedCopyToast,
  savedLine,
  savedListText,
  SAVED_FULL,
  setSavedNote,
  toggleSaved,
  NOTE_MAX,
  coverKind,
  thumbUrl,
  rowMeta,
  usedRowMeta,
  crateEmptyText,
  previewAction,
  moveIndex,
  crateKeyAction,
  digToastText,
  isArchiveSource,
  usedShown,
  THIS_PROJECT_UNKNOWN,
  clearUsedShown,
  clearButtonText,
  setupLines,
  waitAtMost,
  type Guide,
} from "../src/page/logic.js";
import { parseDialogResult } from "../src/protocol.js";

function rec(id: string, source: DigRecord["source"] = "archive"): DigRecord {
  return {
    source,
    id,
    artist: `Artist ${id}`,
    title: `Title ${id}`,
    year: "1931",
    label: "Victor",
    pageUrl: `https://archive.org/details/${id}`,
    ...(source === "archive" ? { audioUrl: `https://archive.org/download/${id}/a.mp3` } : { youtubeId: "abc" }),
  };
}

describe("pushHistory", () => {
  it("puts the record first", () => {
    expect(pushHistory([rec("a")], rec("b")).map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("moves a record already in the history to the front instead of repeating it", () => {
    expect(pushHistory([rec("a"), rec("b"), rec("c")], rec("c")).map((r) => r.id)).toEqual(["c", "a", "b"]);
  });

  it("keeps records with the same id from different sources", () => {
    expect(pushHistory([rec("1", "archive")], rec("1", "discogs"))).toHaveLength(2);
  });

  it("keeps at most HISTORY_LIMIT records", () => {
    let history: DigRecord[] = [];
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) history = pushHistory(history, rec(String(i)));
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0].id).toBe(String(HISTORY_LIMIT + 4));
  });

  it("does not change the list it is given", () => {
    const history = [rec("a")];
    pushHistory(history, rec("b"));
    expect(history.map((r) => r.id)).toEqual(["a"]);
  });
});

describe("previousRecord", () => {
  const history = [rec("c"), rec("b"), rec("a")];

  it("returns the record heard before the current one", () => {
    expect(previousRecord(history, rec("c"))?.id).toBe("b");
    expect(previousRecord(history, rec("b"))?.id).toBe("a");
  });

  it("returns null at the oldest record, with no record, or for a record not in the history", () => {
    expect(previousRecord(history, rec("a"))).toBeNull();
    expect(previousRecord(history, null)).toBeNull();
    expect(previousRecord(history, rec("x"))).toBeNull();
  });
});

describe("setupSteps", () => {
  const ready = { ...defaultSettings(), discogsToken: "tok", europeanaKey: "key", freesoundKey: "key" };
  const none = defaultSettings();
  const ids = (...args: Parameters<typeof setupSteps>) => setupSteps(...args).map((g) => g.id);

  it("asks nothing of the archive.org sources and Wikimedia Commons", () => {
    for (const source of ["archive78", "netlabels", "radio", "wikimedia", "archivesfx"] as const) expect(setupSteps(source, none, false)).toEqual([]);
  });

  it("is empty for every source when keys are set and yt-dlp was found", () => {
    for (const source of CRATE_SOURCES) expect(setupSteps(source, ready, true)).toEqual([]);
  });

  it("lists what Discogs is missing", () => {
    expect(ids("discogs", none, true)).toEqual(["discogs-token"]);
    expect(ids("discogs", { ...none, discogsToken: "  " }, false)).toEqual(["discogs-token", "ytdlp"]);
    expect(ids("discogs", ready, false)).toEqual(["ytdlp"]);
  });

  it("asks for the Europeana and Freesound keys, and not for yt-dlp", () => {
    expect(ids("europeana", none, false)).toEqual(["europeana-key"]);
    expect(ids("freesound", { ...none, freesoundKey: " " }, false)).toEqual(["freesound-login", "freesound-key"]);
  });

  it("counts Freesound as set up when logged in or with a key", () => {
    const auth = { accessToken: "a", refreshToken: "r", expiresAt: 0, username: "tom" };
    expect(ids("freesound", { ...none, freesoundAuth: auth }, false)).toEqual([]);
    expect(ids("freesound", { ...none, freesoundKey: "k" }, false)).toEqual([]);
    expect(availableSources("sounds", { ...none, freesoundAuth: auth }, true)).toContain("freesound");
  });

  it("asks for the Europeana key for Europeana sounds too", () => {
    expect(ids("europeanasounds", none, true)).toEqual(["europeana-key"]);
    expect(ids("europeanasounds", { ...none, europeanaKey: "k" }, true)).toEqual([]);
  });
});

describe("source switches and setup", () => {
  const none = defaultSettings();
  const ready = { ...defaultSettings(), discogsToken: "tok", europeanaKey: "key", freesoundKey: "key" };

  it("digs from the sources that are on and set up", () => {
    expect(availableSources("records", none, true)).toEqual(["archive78", "netlabels", "wikimedia", "radio"]);
    expect(availableSources("records", ready, true)).toEqual(["archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio"]);
    expect(availableSources("records", ready, false)).not.toContain("discogs");
    expect(availableSources("sounds", none, true)).toEqual(["archivesfx"]);
    expect(availableSources("sounds", ready, true)).toEqual(["freesound", "archivesfx", "europeanasounds"]);
    const off = { ...ready, sources: { ...ready.sources, wikimedia: false, discogs: false } };
    expect(availableSources("records", off, true)).toEqual(["archive78", "netlabels", "europeana", "radio"]);
  });

  it("lists the setup steps of every source that is on, when none can dig", () => {
    const blocked = blockedSetup("sounds", none, false);
    expect(blocked.map((b) => [b.source, b.guides.map((g) => g.id)])).toEqual([
      ["freesound", ["freesound-login", "freesound-key"]],
      ["europeanasounds", ["europeana-key"]],
    ]);
    const off = { ...none, sources: { ...none.sources, freesound: false, europeanasounds: false } };
    expect(blockedSetup("sounds", off, false)).toEqual([]);
  });

  it("notes sources that are on but not set up in a short line that names none of them", () => {
    const note = "Enable additional sources in Settings.";
    expect(setupNote(none, true)).toBe(note);
    expect(setupNote({ ...none, europeanaKey: "k" }, true)).toBe(note);
    expect(setupNote({ ...none, europeanaKey: "k", discogsToken: "t" }, false)).toBe(note);
    expect(setupNote({ ...none, mode: "sounds" }, true)).toBe(note);
    expect(setupNote(ready, true)).toBe("");
    // A source turned off on purpose isn't counted, nor one that wouldn't take part (Genre Radio).
    expect(setupNote({ ...none, europeanaKey: "k", sources: { ...none.sources, discogs: false } }, true)).toBe("");
    expect(setupNote({ ...none, records: { ...none.records, genre: "Radio" } }, true)).toBe("");
    for (const text of [setupNote(none, true), setupNote({ ...none, mode: "sounds" }, true)]) {
      expect(text).not.toMatch(/Discogs|Europeana|Freesound|off/);
    }
  });

  it("gives one short line per provider that needs setup, for the setup panel", () => {
    expect(setupLines("sounds", none, true)).toEqual(["Freesound: log in or add a key", "Europeana sounds: add an API key"]);
    expect(setupLines("records", { ...none, sources: { ...none.sources, archive78: false, netlabels: false, wikimedia: false, radio: false } }, false)).toEqual([
      "Europeana: add an API key",
      "Discogs: add a token and install yt-dlp",
    ]);
    expect(setupLines("records", { ...none, discogsToken: "t" }, false)).toEqual(["Europeana: add an API key", "Discogs: install yt-dlp"]);
    expect(setupLines("records", none, true)).toEqual(["Europeana: add an API key", "Discogs: add a token"]);
    expect(setupLines("sounds", { ...none, sources: { ...none.sources, freesound: false, europeanasounds: false } }, true)).toEqual([]);
  });
});

describe("GUIDES", () => {
  it("links only to well-formed https pages", () => {
    const urls = guideUrls();
    expect(urls).toContain("https://www.discogs.com/settings/developers");
    expect(urls).toContain("https://pro.europeana.eu/pages/get-api");
    expect(urls).toContain("https://freesound.org/apiv2/apply");
    expect(urls).toContain("https://brew.sh/");
    expect(urls).toContain("https://learn.microsoft.com/windows/package-manager/winget/");
    for (const url of urls) {
      const parsed = new URL(url);
      expect(parsed.protocol).toBe("https:");
      expect(parsed.href).toBe(url);
    }
  });

  it("says where to log in to Freesound", () => {
    expect(GUIDES["freesound-login"].title).toBe("A Freesound login");
    expect(text(GUIDES["freesound-login"])).toContain("Log in with Freesound");
    expect(GUIDES["freesound-key"].title).toBe("Or a Freesound API key");
  });

  it("says where to paste each key", () => {
    for (const id of ["discogs-token", "europeana-key", "freesound-key"] as const) {
      expect(GUIDES[id].steps.flat().some((p) => typeof p === "string" && p.includes("{here}"))).toBe(true);
    }
  });
});

/** A guide's steps as plain text, commands included. */
const text = (guide: Guide) =>
  guide.steps.flat().map((p) => (typeof p === "string" ? p : "code" in p ? p.code : p.text)).join("");

describe("guides per platform", () => {
  it("are the Mac guides by default", () => {
    expect(guidesFor("mac")).toBe(GUIDES);
    expect(setupSteps("discogs", defaultSettings(), false)).toEqual(setupSteps("discogs", defaultSettings(), false, "mac"));
  });
  it("installs yt-dlp with Homebrew on a Mac", () => {
    const guide = setupSteps("discogs", { ...defaultSettings(), discogsToken: "t" }, false, "mac")[0];
    expect(text(guide)).toContain("brew install yt-dlp");
    expect(text(guide)).not.toContain("winget");
  });
  it("installs yt-dlp, ffmpeg and deno with winget on Windows, in a terminal, then restarts Live", () => {
    const guide = setupSteps("discogs", { ...defaultSettings(), discogsToken: "t" }, false, "windows")[0];
    const t = text(guide);
    expect(guide.id).toBe("ytdlp");
    for (const command of ["winget install yt-dlp.yt-dlp", "winget install Gyan.FFmpeg", "winget install DenoLand.Deno"]) {
      expect(t).toContain(command);
    }
    expect(t).toContain("PowerShell or Windows Terminal");
    expect(t).toContain("restart Live");
    expect(t).not.toMatch(/brew|Homebrew|Terminal:/);
    expect(guide.steps.flat()).toContainEqual({ text: "winget", url: "https://learn.microsoft.com/windows/package-manager/winget/" });
  });
  it("keeps the key guides the same on both", () => {
    for (const id of ["discogs-token", "europeana-key", "freesound-key"] as const) {
      expect(guidesFor("windows")[id]).toEqual(guidesFor("mac")[id]);
    }
  });
});

describe("platform hints", () => {
  it("say how to get ffmpeg", () => {
    expect(ffmpegHint("mac")).toBe("Needs ffmpeg: in Terminal, brew install ffmpeg, then reopen Crate Dig.");
    expect(ffmpegHint("windows")).toBe("Needs ffmpeg: in a terminal, winget install Gyan.FFmpeg, then restart Live.");
  });
  it("name the copy shortcut", () => {
    expect(copyHint("mac")).toBe("Couldn't copy: press ⌘C");
    expect(copyHint("windows")).toBe("Couldn't copy: press Ctrl+C");
  });
  it("say where a copied link goes", () => {
    expect(COPIED_TOAST).toBe("Link copied");
  });
  it("read Node's platform name", () => {
    expect(platformOf("win32")).toBe("windows");
    expect(platformOf("darwin")).toBe("mac");
    expect(platformOf("linux")).toBe("mac");
  });
});

describe("status and source labels", () => {
  it("says where a record came from and how many matched", () => {
    expect(digStatus("discogs", 14515)).toBe("via Discogs · 14,515 matches");
    expect(digStatus("archive78", 1)).toBe("via Archive 78s · 1 match");
  });

  it("finds a record's source, archive.org records by their crate", () => {
    expect(recordSource(rec("a"))).toBe("archive78");
    expect(recordSource({ ...rec("a"), collection: "georgeblood" })).toBe("archive78");
    expect(recordSource({ ...rec("a"), collection: "78rpm" })).toBe("archive78");
    expect(recordSource({ ...rec("a"), collection: "netlabels" })).toBe("netlabels");
    expect(recordSource({ ...rec("a"), collection: "oldtimeradio" })).toBe("radio");
    expect(recordSource(rec("a", "discogs"))).toBe("discogs");
    expect(recordSource({ ...rec("a"), collection: "soundeffects" })).toBe("archivesfx");
    expect(recordSource({ ...rec("a"), source: "europeana" })).toBe("europeana");
    expect(recordSource({ ...rec("a"), source: "europeana", collection: "sounds" })).toBe("europeanasounds");
    expect(viaLabel({ ...rec("a"), collection: "soundeffects" })).toBe("via Archive sound effects");
    expect(viaLabel({ ...rec("a"), source: "europeana", collection: "sounds" })).toBe("via Europeana sounds");
    expect(viaLabel({ ...rec("a"), collection: "oldtimeradio" })).toBe("via Old-time radio");
    expect(viaLabel(rec("a", "wikimedia"))).toBe("via Wikimedia Commons");
    expect(viaLabel(rec("a", "discogs"))).toBe("via Discogs · YouTube");
  });

  it("names the modes", () => {
    expect(modeName("records")).toBe("Records");
    expect(modeName("sounds")).toBe("Sounds");
  });
});

describe("labels", () => {
  it("joins year and label, skipping empty ones, and marks archive.org records as 78s", () => {
    expect(recordDetails(rec("a"))).toBe("1931 · Victor · 78rpm");
    expect(recordDetails({ ...rec("a"), year: "" })).toBe("Victor · 78rpm");
    expect(recordDetails(rec("a", "discogs"))).toBe("1931 · Victor");
    expect(recordDetails({ ...rec("a", "discogs"), country: "Brazil" })).toBe("1931 · Victor · Brazil");
    expect(recordDetails({ ...rec("a", "discogs"), label: "", country: "Brazil" })).toBe("1931 · Brazil");
    expect(recordDetails({ ...rec("a", "europeana"), year: "", label: "" })).toBe("");
  });

  it("marks only records from the 78s crates as 78s (a record without a crate is from before there were others)", () => {
    expect(recordDetails({ ...rec("a"), collection: "georgeblood" })).toBe("1931 · Victor · 78rpm");
    expect(recordDetails({ ...rec("a"), collection: "78rpm" })).toBe("1931 · Victor · 78rpm");
    expect(recordDetails({ ...rec("a"), collection: "netlabels", label: "" })).toBe("1931");
    expect(recordDetails({ ...rec("a"), collection: "oldtimeradio", year: "1947", label: "" })).toBe("1947");
  });

  it("names the drawn record's label: the label, else something short for the source", () => {
    expect(discName(rec("a"))).toBe("Victor");
    expect(discName({ ...rec("a"), label: "" })).toBe("78");
    expect(discName({ ...rec("a"), label: "", collection: "netlabels" })).toBe("archive");
    expect(discName({ ...rec("a", "wikimedia"), label: "Wikimedia Commons" })).toBe("Commons");
  });

  it("says a Wikimedia file that won't preview can still be used", () => {
    expect(previewErrorMessage(rec("a", "wikimedia"))).toBe("Can't preview this file here; “Use This” still works.");
    expect(previewErrorMessage(rec("a"))).toBe("Couldn't load this record's audio. Press play to try again.");
  });

  it("labels a chip with artist and title, or the id if both are empty", () => {
    expect(chipLabel(rec("a"))).toBe("Artist a – Title a");
    expect(chipLabel({ ...rec("a"), artist: "" })).toBe("Title a");
    expect(chipLabel({ ...rec("a"), artist: "", title: "" })).toBe("a");
  });
});

describe("safeUrl", () => {
  it("keeps http and https URLs and drops anything else", () => {
    expect(safeUrl("https://x.org/a.jpg")).toBe("https://x.org/a.jpg");
    expect(safeUrl("HTTP://x.org/a.jpg")).toBe("HTTP://x.org/a.jpg");
    expect(safeUrl("javascript:alert(1)")).toBe("");
    expect(safeUrl("data:image/png;base64,AA")).toBe("");
    expect(safeUrl(undefined)).toBe("");
  });
});

describe("player helpers", () => {
  it("formats seconds as m:ss", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(42.9)).toBe("0:42");
    expect(formatTime(178)).toBe("2:58");
    expect(formatTime(Number.NaN)).toBe("0:00");
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe("0:00");
  });

  it("turns a click on the track into a fraction, clamped to 0 to 1", () => {
    expect(seekFraction(150, 100, 200)).toBe(0.25);
    expect(seekFraction(50, 100, 200)).toBe(0);
    expect(seekFraction(400, 100, 200)).toBe(1);
    expect(seekFraction(150, 100, 0)).toBe(0);
  });
});

describe("loadedSettings", () => {
  it("fills in what /state leaves out", () => {
    expect(loadedSettings(undefined)).toEqual(defaultSettings());
    const s = loadedSettings({ mode: "sounds", sounds: { terms: "rain" } });
    expect(s.mode).toBe("sounds");
    expect(s.sounds).toEqual({ ...defaultSettings().sounds, terms: "rain" });
    expect(s.records).toEqual(defaultSettings().records);
    expect(s.europeanaKey).toBe("");
  });

  it("loads old settings with a source, NASA included", () => {
    expect(loadedSettings({ source: "nasa", nasa: { word: "x" } }).mode).toBe("sounds");
    expect(loadedSettings({ source: "discogs", discogs: { genre: "Jazz" } }).records.genre).toBe("Jazz");
    expect(loadedSettings({ source: "napster" }).mode).toBe("records");
  });

  it("keeps WAV off only when /state says false", () => {
    expect(loadedSettings(undefined).wav).toBe(true);
    expect(loadedSettings({ wav: false } as never).wav).toBe(false);
  });
  it("keeps autoplay off only when /state says false", () => {
    expect(loadedSettings(undefined).autoplay).toBe(true);
    expect(loadedSettings({ autoplay: false } as never).autoplay).toBe(false);
    expect(loadedSettings({ autoplay: "no" } as never).autoplay).toBe(true);
  });
});

describe("buildResult", () => {
  const settings: Settings = {
    ...defaultSettings(),
    mode: "sounds",
    records: { decade: "1950s", genre: "Jazz", country: "US", terms: "bop" },
    sounds: { terms: "rain", maxSeconds: "10", license: "pd" },
    sources: { ...defaultSettings().sources, discogs: false },
    discogsToken: " tok ",
    europeanaKey: " ekey ",
    freesoundKey: " fkey ",
    ytDlpPath: " /usr/bin/yt-dlp ",
  };

  it("builds a use result that the extension parses back unchanged", () => {
    const result = buildResult("use", settings, [rec("b"), rec("a")], rec("b"));
    expect(result).toEqual({
      action: "use",
      record: rec("b"),
      settings: { ...settings, discogsToken: "tok", europeanaKey: "ekey", freesoundKey: "fkey", ytDlpPath: "/usr/bin/yt-dlp" },
      history: [rec("b"), rec("a")],
    });
    expect(parseDialogResult(JSON.stringify(result), defaultSettings())).toEqual(result);
  });

  it("carries the Freesound login and the originals switch to the extension", () => {
    const freesoundAuth = { accessToken: "a", refreshToken: "r", expiresAt: 5, username: "tom" };
    const result = buildResult("cancel", { ...settings, freesoundAuth, freesoundOriginals: false }, [], null);
    expect(result.settings.freesoundAuth).toEqual(freesoundAuth);
    expect(result.settings.freesoundAuth).not.toBe(freesoundAuth);
    expect(result.settings.freesoundOriginals).toBe(false);
    expect(parseDialogResult(JSON.stringify(result), defaultSettings())).toEqual(result);
    expect(buildResult("cancel", settings, [], null).settings).not.toHaveProperty("freesoundAuth");
  });

  it("says who is logged in to Freesound", () => {
    expect(freesoundLoginText({ accessToken: "a", refreshToken: "r", expiresAt: 5, username: "tom" })).toBe("Logged in as tom");
    expect(freesoundLoginText({ accessToken: "a", refreshToken: "r", expiresAt: 5, username: "" })).toBe("Logged in to Freesound");
  });

  it("builds a cancel result without a record", () => {
    const result = buildResult("cancel", settings, [rec("a")], rec("a"));
    expect(result.action).toBe("cancel");
    expect("record" in result).toBe(false);
    expect(parseDialogResult(JSON.stringify(result), defaultSettings())).toEqual(result);
  });

  it("keeps the autoplay setting", () => {
    const result = buildResult("cancel", { ...settings, autoplay: false }, [], null);
    expect(result.settings.autoplay).toBe(false);
    expect(parseDialogResult(JSON.stringify(result), defaultSettings()).settings.autoplay).toBe(false);
  });

  it("cancels when asked to use without a record", () => {
    expect(buildResult("use", settings, [], null).action).toBe("cancel");
  });

  it("sends the saved records, copied, when given", () => {
    const saved: SavedRecord[] = [{ record: rec("a"), savedAt: 5, note: "breaks" }];
    const result = buildResult("cancel", settings, [], null, saved);
    expect(result.saved).toEqual(saved);
    expect(result.saved![0].record).not.toBe(saved[0].record);
    expect(parseDialogResult(JSON.stringify(result), defaultSettings())).toEqual(result);
  });

  it("copies settings and history so later page changes don't leak in", () => {
    const history = [rec("a")];
    const result = buildResult("cancel", settings, history, null);
    expect(result.settings.records).not.toBe(settings.records);
    expect(result.settings.sounds).not.toBe(settings.sounds);
    expect(result.settings.sources).not.toBe(settings.sources);
    expect(result.history[0]).not.toBe(history[0]);
  });
});

describe("keyAction", () => {
  it("cancels on Escape anywhere", () => {
    expect(keyAction("Escape", "text", false)).toBe("cancel");
    expect(keyAction("Escape", "button", true)).toBe("cancel");
  });

  it("digs on Space unless focus is in a field, a menu, the player's slider or a My Crate row", () => {
    expect(keyAction(" ", "other", false)).toBe("shuffle");
    // A button keeps focus after a click (Back, My Crate, a History chip): Space still digs.
    expect(keyAction(" ", "button", false)).toBe("shuffle");
    for (const focus of ["text", "setting", "field", "select", "slider", "row"] as const) expect(keyAction(" ", focus, false)).toBeNull();
  });

  it("uses the record on Enter only when Use This is enabled and focus is not in a field or on a button", () => {
    expect(keyAction("Enter", "other", true)).toBe("use");
    expect(keyAction("Enter", "other", false)).toBeNull();
    expect(keyAction("Enter", "button", true)).toBeNull();
    expect(keyAction("Enter", "select", true)).toBeNull();
  });

  it("digs on Enter in a filter's text field, when Dig! is enabled, and never uses the record there", () => {
    expect(keyAction("Enter", "text", true, true)).toBe("shuffle");
    expect(keyAction("Enter", "text", false, true)).toBe("shuffle");
    expect(keyAction("Enter", "text", true, false)).toBeNull();
  });

  it("does nothing on Enter, Space, P or R in a Settings field; Escape still closes", () => {
    for (const key of ["Enter", " ", "p", "r"]) expect(keyAction(key, "setting", true, true)).toBeNull();
    expect(keyAction("Escape", "setting", true, true)).toBe("cancel");
  });

  it("plays or pauses on P and restarts on R, in either case, unless focus is in a field", () => {
    for (const focus of ["other", "button"] as const) {
      expect(keyAction("p", focus, false)).toBe("play");
      expect(keyAction("P", focus, false)).toBe("play");
      expect(keyAction("r", focus, false)).toBe("restart");
      expect(keyAction("R", focus, false)).toBe("restart");
    }
    expect(keyAction("p", "text", true)).toBeNull();
    expect(keyAction("r", "text", true)).toBeNull();
    // A focused menu jumps to options by letter.
    expect(keyAction("p", "select", true)).toBeNull();
    expect(keyAction("R", "select", true)).toBeNull();
  });

  it("S saves or unsaves the record, unless focus is in a field", () => {
    for (const focus of ["other", "button"] as const) {
      expect(keyAction("s", focus, false)).toBe("save");
      expect(keyAction("S", focus, false)).toBe("save");
    }
    for (const focus of ["text", "select", "setting", "field"] as const) expect(keyAction("s", focus, true)).toBeNull();
  });

  it("M opens My Crate, in either case, unless focus is in a field", () => {
    for (const focus of ["other", "button"] as const) {
      expect(keyAction("m", focus, false)).toBe("crate");
      expect(keyAction("M", focus, false)).toBe("crate");
    }
    for (const focus of ["text", "select", "setting", "field"] as const) expect(keyAction("m", focus, true)).toBeNull();
  });

  it("in a page field (a note, the My Crate filter), only Escape counts", () => {
    for (const key of ["Enter", " ", "p", "r", "s", "m"]) expect(keyAction(key, "field", true, true)).toBeNull();
    expect(keyAction("Escape", "field", true, true)).toBe("cancel");
  });
});

describe("linkAddress", () => {
  it("drops the scheme, www. and a trailing slash", () => {
    expect(linkAddress("https://www.discogs.com/settings/developers")).toBe("discogs.com/settings/developers");
    expect(linkAddress("https://brew.sh/")).toBe("brew.sh");
    expect(linkAddress("https://learn.microsoft.com/windows/package-manager/winget/")).toBe("learn.microsoft.com/windows/package-manager/winget");
    expect(linkAddress("http://archive.org/details/x")).toBe("archive.org/details/x");
    expect(linkAddress("https://pro.europeana.eu/pages/get-api")).toBe("pro.europeana.eu/pages/get-api");
  });
  it("keeps a query string", () => {
    expect(linkAddress("https://www.youtube.com/watch?v=abc")).toBe("youtube.com/watch?v=abc");
  });
  it("gives a short address for every guide link", () => {
    for (const url of guideUrls()) expect(linkAddress(url)).not.toMatch(/^https?:|\/$/);
  });
});

describe("guideLinkParts", () => {
  it("keeps the link's words before a chip with the short address", () => {
    expect(guideLinkParts("Settings → Developers", "https://www.discogs.com/settings/developers")).toEqual({
      words: "Settings → Developers",
      address: "discogs.com/settings/developers",
    });
    expect(guideLinkParts("Homebrew", "https://brew.sh/")).toEqual({ words: "Homebrew", address: "brew.sh" });
  });
  it("drops the words when they already are the address", () => {
    expect(guideLinkParts("discogs.com", "https://www.discogs.com/")).toEqual({ words: "", address: "discogs.com" });
    expect(guideLinkParts("pro.europeana.eu/pages/get-api", "https://pro.europeana.eu/pages/get-api")).toEqual({
      words: "",
      address: "pro.europeana.eu/pages/get-api",
    });
  });
});

describe("dig ahead", () => {
  const base = () => {
    const s = defaultSettings();
    s.europeanaKey = "eu";
    s.discogsToken = "tok";
    s.freesoundKey = "fs";
    return s;
  };

  it("crateKey changes with the mode and that mode's filters", () => {
    const a = base();
    const keys = new Set([crateKey(a)]);
    for (const change of [
      () => (a.records.decade = "1950s"),
      () => (a.records.genre = "Jazz"),
      () => (a.records.country = "Brazil"),
      () => (a.records.terms = "ska"),
      () => (a.mode = "sounds"),
      () => (a.sounds.terms = "drum"),
      () => (a.sounds.maxSeconds = "5"),
      () => (a.sounds.license = "pd"),
    ]) {
      change();
      keys.add(crateKey(a));
    }
    expect(keys.size).toBe(9);
  });

  it("crateKey ignores the other mode's filters, keys and preferences", () => {
    const a = base();
    const before = crateKey(a);
    a.sounds.terms = "drum";
    a.europeanaKey = "other";
    a.discogsToken = "other";
    a.autoplay = !a.autoplay;
    a.wav = !a.wav;
    a.ytDlpPath = "/x";
    expect(crateKey(a)).toBe(before);
  });

  it("digKey also changes with the sources that can dig and their keys, and only those", () => {
    const a = base();
    const records = availableSources("records", a, true);
    const before = digKey(a, records);
    a.discogsToken = "new";
    expect(digKey(a, records)).not.toBe(before);
    a.discogsToken = "tok";
    a.europeanaKey = "new";
    expect(digKey(a, records)).not.toBe(before);
    a.europeanaKey = "eu";
    expect(digKey(a, records.filter((s) => s !== "wikimedia"))).not.toBe(before);
    // Freesound's key doesn't count in Records.
    a.freesoundKey = "new";
    expect(digKey(a, records)).toBe(before);
  });

  it("digKey counts the Freesound login in Sounds, but not a refresh of its tokens", () => {
    const a = base();
    a.mode = "sounds";
    const before = digKey(a, ["freesound"]);
    a.freesoundAuth = { accessToken: "a", refreshToken: "r", expiresAt: 1, username: "tom" };
    const loggedIn = digKey(a, ["freesound"]);
    expect(loggedIn).not.toBe(before);
    a.freesoundAuth = { accessToken: "a2", refreshToken: "r2", expiresAt: 2, username: "tom" };
    expect(digKey(a, ["freesound"])).toBe(loggedIn);
    delete a.freesoundAuth;
    expect(digKey(a, ["freesound"])).toBe(before);
  });

  it("digKey counts the Europeana key for Europeana sounds", () => {
    const a = base();
    a.mode = "sounds";
    const sounds = availableSources("sounds", a, true);
    expect(sounds).toContain("europeanasounds");
    const before = digKey(a, sounds);
    a.europeanaKey = "new";
    expect(digKey(a, sounds)).not.toBe(before);
    a.europeanaKey = "eu";
    expect(digKey(a, ["freesound", "archivesfx"])).not.toBe(before);
  });

  it("a record dug ahead fits only while the mode, filters, sources and keys are unchanged", () => {
    const a = base();
    const key = () => digKey(a, availableSources(a.mode, a, true));
    const madeFor = key();
    expect(digAheadFits(madeFor, key())).toBe(true);
    expect(digAheadFits(null, key())).toBe(false);
    a.records.terms = "love";
    expect(digAheadFits(madeFor, key())).toBe(false);
    a.records.terms = "";
    expect(digAheadFits(madeFor, key())).toBe(true);
    a.sources.netlabels = false;
    expect(digAheadFits(madeFor, key())).toBe(false);
    a.sources.netlabels = true;
    a.mode = "sounds";
    expect(digAheadFits(madeFor, key())).toBe(false);
  });

  it("digs ahead once loaded, while not digging, blocked or closed, and only if nothing for these settings is pending", () => {
    const ready = { loaded: true, closed: false, digging: false, blocked: false, pendingKey: null as string | null, key: "k" };
    expect(shouldDigAhead(ready)).toBe(true);
    expect(shouldDigAhead({ ...ready, loaded: false })).toBe(false);
    expect(shouldDigAhead({ ...ready, closed: true })).toBe(false);
    expect(shouldDigAhead({ ...ready, digging: true })).toBe(false);
    expect(shouldDigAhead({ ...ready, blocked: true })).toBe(false);
    expect(shouldDigAhead({ ...ready, pendingKey: "k" })).toBe(false);
    expect(shouldDigAhead({ ...ready, pendingKey: "old" })).toBe(true);
  });
});

describe("My Crate", () => {
  const a = rec("a");
  const b = rec("b", "discogs");
  const entry = (record: DigRecord, savedAt: number, note?: string): SavedRecord => ({ record, savedAt, ...(note ? { note } : {}) });

  it("saves a record first (newest first), and unsaves it on a second toggle", () => {
    const one = toggleSaved([], a, 10);
    expect(one).toEqual({ saved: [entry(a, 10)], result: "added" });
    const two = toggleSaved(one.saved, b, 20);
    expect(two.saved.map((s) => s.record.id)).toEqual(["b", "a"]);
    expect(isSaved(two.saved, a)).toBe(true);
    expect(isSaved(two.saved, rec("c"))).toBe(false);
    const three = toggleSaved(two.saved, { ...a, title: "Changed" }, 30);
    expect(three).toEqual({ saved: [entry(b, 20)], result: "removed" });
  });

  it("matches records by source and id", () => {
    expect(isSaved([entry(a, 1)], { ...a, source: "wikimedia" })).toBe(false);
  });

  it("refuses to save past SAVED_LIMIT, but still unsaves", () => {
    const full = Array.from({ length: SAVED_LIMIT }, (_, i) => entry(rec(`r${i}`), i));
    expect(toggleSaved(full, a, 1)).toEqual({ saved: full, result: "full" });
    expect(toggleSaved(full, rec("r3"), 1).saved).toHaveLength(SAVED_LIMIT - 1);
    expect(SAVED_FULL).toBe("Saved is full (2,000 records). Remove some to save more.");
  });

  it("removes a record", () => {
    expect(removeSaved([entry(a, 1), entry(b, 2)], a)).toEqual([entry(b, 2)]);
    expect(removeSaved([entry(b, 2)], a)).toEqual([entry(b, 2)]);
  });

  it("sets a trimmed note of up to 140 characters, and drops an empty one", () => {
    const saved = [entry(a, 1), entry(b, 2)];
    expect(setSavedNote(saved, a, "  snare at 1:15 ")[0]).toEqual(entry(a, 1, "snare at 1:15"));
    expect(setSavedNote(saved, a, "x".repeat(200))[0].note).toHaveLength(NOTE_MAX);
    expect(NOTE_MAX).toBe(140);
    expect(setSavedNote([entry(a, 1, "old")], a, "  ")[0]).toEqual(entry(a, 1));
    // A record that isn't saved gets no note.
    expect(setSavedNote(saved, rec("c"), "x")).toEqual(saved);
  });

  it("filters by artist, title, label and note, every word, in any case", () => {
    const saved = [
      entry({ ...a, artist: "Ella Fitzgerald", title: "Airmail Special", label: "Decca" }, 3, "breaks"),
      entry({ ...b, artist: "Kraftwerk", title: "Tour", label: "EMI" }, 2, "snare at 1:15"),
      entry({ ...rec("c"), artist: "Someone", title: "Else", label: "Victor" }, 1),
    ];
    const ids = (text: string) => filterSaved(saved, text).map((s) => s.record.id);
    expect(ids("")).toEqual(["a", "b", "c"]);
    expect(ids("  ")).toEqual(["a", "b", "c"]);
    expect(ids("ella")).toEqual(["a"]);
    expect(ids("TOUR")).toEqual(["b"]);
    expect(ids("victor")).toEqual(["c"]);
    expect(ids("snare")).toEqual(["b"]);
    expect(ids("decca breaks")).toEqual(["a"]);
    expect(ids("decca snare")).toEqual([]);
  });

  it("writes one line per record: Artist – Title (Year) · via Provider · Licence · Note · Link", () => {
    const net: DigRecord = { ...rec("n"), artist: "Band", title: "Song", year: "2013", collection: "netlabels", license: "http://creativecommons.org/licenses/by-nc-nd/3.0/" };
    expect(savedLine(entry(net, 1, "breaks"))).toBe("Band – Song (2013) · via Netlabels · CC BY-NC-ND 3.0 · breaks · https://archive.org/details/n");
    // No year, licence or note: those parts are left out. Discogs is just "via Discogs".
    const dc: DigRecord = { ...b, year: "" };
    expect(savedLine(entry(dc, 1))).toBe("Artist b – Title b · via Discogs · https://archive.org/details/b");
    expect(savedLine(entry({ ...rec("x"), artist: "", title: "Bubbles", year: "", collection: "soundeffects" }, 1))).toBe(
      "Bubbles · via Archive sound effects · https://archive.org/details/x",
    );
    expect(savedListText([entry(net, 2, "breaks"), entry(dc, 1)]).split("\n")).toEqual([savedLine(entry(net, 2, "breaks")), savedLine(entry(dc, 1))]);
  });

  it("says how many records were copied", () => {
    expect(savedCopyToast(1)).toBe("Copied 1 record");
    expect(savedCopyToast(1234)).toBe("Copied 1,234 records");
  });
});

describe("My Crate view", () => {
  it("gives each source its cover look: the drawn record, the YouTube video or the waveform tile", () => {
    expect(coverKind(rec("a"))).toBe("disc");
    expect(coverKind(rec("b", "discogs"))).toBe("video");
    expect(coverKind({ ...rec("c"), source: "freesound" })).toBe("tile");
    expect(coverKind({ ...rec("d"), source: "wikimedia" })).toBe("disc");
  });

  it("shrinks the cover for a row: YouTube's thumbnail for Discogs, the cover otherwise, nothing unsafe", () => {
    expect(thumbUrl({ ...rec("b", "discogs"), youtubeId: "jNQXAC9IVRw" })).toBe("https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg");
    // A video id that isn't one falls back to the Discogs cover.
    expect(thumbUrl({ ...rec("b", "discogs"), youtubeId: "../x?y", cover: "https://i.discogs.com/c.jpg" })).toBe("https://i.discogs.com/c.jpg");
    expect(thumbUrl({ ...rec("a"), cover: "https://archive.org/c.jpg" })).toBe("https://archive.org/c.jpg");
    expect(thumbUrl({ ...rec("a"), cover: "javascript:alert(1)" })).toBe("");
    expect(thumbUrl(rec("a"))).toBe("");
  });

  it("writes a row's second line: year · via provider · licence", () => {
    const net: DigRecord = { ...rec("n"), year: "2013", collection: "netlabels", license: "http://creativecommons.org/licenses/by-nc-nd/3.0/" };
    expect(rowMeta(net)).toBe("2013 · via Netlabels · CC BY-NC-ND 3.0");
    expect(rowMeta({ ...rec("a"), collection: "georgeblood" })).toBe("1931 · via Archive 78s");
    expect(rowMeta({ ...rec("b", "discogs"), year: "" })).toBe("via Discogs");
  });

  it("adds the project, where it went and when to a Used row", () => {
    const at = new Date(2026, 11, 21, 11, 58).getTime();
    const used = { record: { ...rec("a"), collection: "georgeblood" }, usedAt: at, project: "My Song Project", target: "Simpler on 2-Drums" };
    expect(usedRowMeta(used, at)).toBe("Simpler on 2-Drums · 21 Dec 11:58 · My Song Project");
    expect(usedRowMeta({ ...used, project: "", target: "", usedAt: 0 }, at)).toBe("");
  });

  it("has an empty state for each tab, and others when the filter or This project hides everything", () => {
    expect(crateEmptyText("saved", "empty")).toBe("Nothing saved yet. Press the bookmark or S on a record to save it.");
    expect(crateEmptyText("saved", "filter")).toBe("No saved records match the filter.");
    expect(crateEmptyText("used", "empty")).toBe("Nothing used yet. Records you bring into the Set with “Use This” show here.");
    expect(crateEmptyText("used", "filter")).toBe("No used records match the filter.");
    expect(crateEmptyText("used", "project")).toBe("Nothing used in this project yet.");
    expect(crateEmptyText("used", "project-filter")).toBe("No used records from this project match the filter.");
  });

  it("shows the used records from this project when This project is on and the project is known, then filters them", () => {
    const u = (id: string, projectPath: string, artist = `Artist ${id}`) => ({ record: { ...rec(id), artist }, usedAt: 1, target: "", project: "", projectPath });
    const list = [u("a", "/p/Here Project"), u("b", "/p/There Project"), u("c", "/p/Here Project", "Kraftwerk"), u("d", "")];
    const ids = (on: boolean, current: string, text = "") => usedShown(list, text, on, current).map((x) => x.record.id);
    expect(ids(false, "/p/Here Project")).toEqual(["a", "b", "c", "d"]);
    expect(ids(true, "/p/Here Project")).toEqual(["a", "c"]);
    expect(ids(true, "/p/Here Project", "kraftwerk")).toEqual(["c"]);
    // The project isn't known: This project can't apply, so everything shows.
    expect(ids(true, "")).toEqual(["a", "b", "c", "d"]);
    expect(THIS_PROJECT_UNKNOWN).toBe("Not known until this Set uses a sample from its project folder.");
  });

  it("previews a row's audio in place; a Discogs row (a YouTube video) opens instead", () => {
    expect(previewAction(rec("a"))).toBe("audio");
    expect(previewAction(rec("b", "discogs"))).toBe("open");
    expect(previewAction({ ...rec("a"), audioUrl: undefined })).toBe("open");
    expect(previewAction({ ...rec("a"), audioUrl: "javascript:x" })).toBe("open");
  });

  it("moves the active row up and down, within the list", () => {
    expect(moveIndex(-1, 1, 5)).toBe(0);
    expect(moveIndex(-1, -1, 5)).toBe(0);
    expect(moveIndex(0, 1, 5)).toBe(1);
    expect(moveIndex(4, 1, 5)).toBe(4);
    expect(moveIndex(0, -1, 5)).toBe(0);
    expect(moveIndex(9, -1, 5)).toBe(3);
    expect(moveIndex(0, 1, 0)).toBe(-1);
  });

  it("keys in My Crate: 1 and 2 pick a tab, arrows move, Enter opens, Space previews, Escape and M close", () => {
    expect(crateKeyAction("1", "other")).toBe("saved");
    expect(crateKeyAction("2", "button")).toBe("used");
    expect(crateKeyAction("3", "other")).toBeNull();
    expect(crateKeyAction("ArrowDown", "other")).toBe("down");
    expect(crateKeyAction("ArrowUp", "button")).toBe("up");
    expect(crateKeyAction("Enter", "other")).toBe("open");
    expect(crateKeyAction(" ", "other")).toBe("preview");
    // A focused button handles Enter and Space itself.
    expect(crateKeyAction("Enter", "button")).toBeNull();
    expect(crateKeyAction(" ", "button")).toBeNull();
    expect(crateKeyAction("Escape", "other")).toBe("close");
    expect(crateKeyAction("Escape", "field")).toBe("close");
    expect(crateKeyAction("m", "other")).toBe("close");
    expect(crateKeyAction("M", "button")).toBe("close");
  });

  it("in the filter field, only Escape and Down (into the list) count", () => {
    for (const key of ["1", "2", "m", " ", "Enter", "ArrowUp", "s"]) expect(crateKeyAction(key, "field")).toBeNull();
    expect(crateKeyAction("ArrowDown", "field")).toBe("down");
  });
});

describe("the digging toast", () => {
  it("says Digging… before a provider is picked, then names it", () => {
    expect(digToastText(null, false)).toBe("Digging…");
    expect(digToastText({ source: "europeana" }, false)).toBe("Digging in Europeana…");
  });

  it("says why it moved on to another provider", () => {
    expect(digToastText({ source: "europeana", previous: { source: "discogs", outcome: "none" } }, false)).toBe("Nothing in Discogs, trying Europeana…");
    expect(digToastText({ source: "wikimedia", previous: { source: "discogs", outcome: "error" } }, false)).toBe("Discogs didn't answer, trying Wikimedia Commons…");
    expect(digToastText({ source: "wikimedia", previous: { source: "europeana", outcome: "refused" } }, false)).toBe("Europeana refused the key, trying Wikimedia Commons…");
  });

  it("adds that archive.org can be slow, when a dig is slow and the provider is on archive.org", () => {
    expect(digToastText({ source: "archive78" }, true)).toBe("Digging in Archive 78s… archive.org can be slow");
    expect(digToastText({ source: "netlabels", previous: { source: "discogs", outcome: "none" } }, true)).toBe(
      "Nothing in Discogs, trying Netlabels… archive.org can be slow",
    );
    expect(digToastText({ source: "europeana" }, true)).toBe("Digging in Europeana…");
    expect(digToastText(null, true)).toBe("Digging…");
  });

  it("knows which providers are on archive.org", () => {
    expect(["archive78", "netlabels", "radio", "archivesfx"].every((s) => isArchiveSource(s as never))).toBe(true);
    expect(["europeana", "discogs", "wikimedia", "freesound", "europeanasounds"].some((s) => isArchiveSource(s as never))).toBe(false);
  });
});

describe("Clear in Used", () => {
  const entry = (id: string, projectPath: string, usedAt = 1) => ({ record: rec(id), usedAt, target: "Slot", project: "P", projectPath });
  const a = entry("a", "/songs/A Project");
  const b = entry("b", "/songs/B Project");
  const a2 = entry("c", "/songs/A Project", 2);

  it("clears only the entries shown, so This project never clears other projects", () => {
    const used = [a2, b, a];
    const shown = usedShown(used, "", true, "/songs/A Project");
    expect(clearUsedShown(used, shown)).toEqual([b]);
    // With This project off, everything shown goes.
    expect(clearUsedShown(used, usedShown(used, "", false, "/songs/A Project"))).toEqual([]);
    // The filter narrows what is shown, and so what is cleared.
    expect(clearUsedShown(used, usedShown(used, "Artist b", false, ""))).toEqual([a2, a]);
  });

  it("keeps a second use of the same record that isn't shown", () => {
    const again = { ...a, usedAt: 9, projectPath: "/songs/B Project" };
    expect(clearUsedShown([again, a], [a])).toEqual([again]);
  });

  it("says what it clears, and asks with the count", () => {
    expect(clearButtonText(false, 3, false)).toBe("Clear");
    expect(clearButtonText(false, 3, true)).toBe("Clear this project");
    expect(clearButtonText(true, 3, true)).toBe("Clear 3?");
    expect(clearButtonText(true, 1, false)).toBe("Clear 1?");
    expect(clearButtonText(true, 1234, false)).toBe("Clear 1,234?");
  });
});

describe("waitAtMost", () => {
  it("waits for a promise that settles in time", async () => {
    let done = false;
    await waitAtMost(new Promise<void>((resolve) => setTimeout(() => ((done = true), resolve()), 20)), 1000);
    expect(done).toBe(true);
  });
  it("gives up after the time limit, and never throws", async () => {
    const started = Date.now();
    await expect(waitAtMost(new Promise(() => {}), 50)).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(500);
    await expect(waitAtMost(Promise.reject(new Error("x")), 50)).resolves.toBeUndefined();
    await expect(waitAtMost(null, 50)).resolves.toBeUndefined();
  });
});

describe("isFileMissing", () => {
  const answer = (status: number) => async () => ({ ok: status < 400, status, json: async () => ({}) });
  it("is true only when the server says the file isn't there", async () => {
    expect(await isFileMissing(answer(404), "https://a/x.mp3")).toBe(true);
    expect(await isFileMissing(answer(410), "https://a/x.mp3")).toBe(true);
    for (const status of [200, 403, 500, 503]) expect(await isFileMissing(answer(status), "https://a/x.mp3")).toBe(false);
    expect(await isFileMissing(() => Promise.reject(new TypeError("Failed to fetch")), "https://a/x.mp3")).toBe(false);
  });
});

describe("small helpers of the page", () => {
  const record = { source: "archive", id: "x", artist: "Romanian Radio", title: "Hora", year: "", label: "", pageUrl: "" } as DigRecord;
  it("puts the title first on a History chip", () => {
    expect(historyLabel(record)).toBe("Hora – Romanian Radio");
    expect(historyLabel({ ...record, artist: "" })).toBe("Hora");
    expect(historyLabel({ ...record, artist: "", title: "" })).toBe("x");
  });
  it("doesn't use archive.org's stand-in picture as a cover", () => {
    expect(coverUrl({ ...record, cover: "https://archive.org/services/img/x" })).toBe("");
    expect(coverUrl({ ...record, cover: "https://archive.org/download/x/__ia_thumb.jpg" })).toBe("https://archive.org/download/x/__ia_thumb.jpg");
  });
  it("puts an item back where it was, once", () => {
    expect(restoreAt(["a", "c"], "b", 1, (o) => o === "b")).toEqual(["a", "b", "c"]);
    expect(restoreAt([], "b", 5, (o) => o === "b")).toEqual(["b"]);
    expect(restoreAt(["b"], "b", 0, (o) => o === "b")).toEqual(["b"]);
  });
});
