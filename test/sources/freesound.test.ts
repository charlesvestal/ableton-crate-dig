/**
 * No Freesound key was available, so test/fixtures/freesound-search.json is built by hand
 * from the response format in Freesound's API docs (search/text with the fields we ask for).
 */
import { describe, expect, it } from "vitest";
import {
  formatDuration,
  freesoundOriginalUrl,
  freesoundSearchUrl,
  originalExtension,
  parseFreesoundSearch,
  parseFreesoundSound,
} from "../../src/sources/freesound.js";
import { fixture } from "../fixtures.js";

function params(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (url.split("?")[1] ?? "").split("&")) {
    const [k, v = ""] = part.split("=");
    out[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return out;
}

const ANY = { word: "", maxSeconds: "", license: "" };
const FIELDS = "id,name,username,license,duration,previews,images,url,tags,type,filesize";

describe("freesoundSearchUrl", () => {
  it("searches all sounds with the token as a parameter", () => {
    const url = freesoundSearchUrl(ANY, "KEY", 1, 15);
    expect(url.startsWith("https://freesound.org/apiv2/search/text/?")).toBe(true);
    expect(params(url)).toEqual({ query: "", fields: FIELDS, page_size: "15", page: "1", token: "KEY" });
  });

  it("adds the word, the length, CC0 only and a sort", () => {
    const url = freesoundSearchUrl({ word: " snare ", maxSeconds: "30", license: "cc0" }, "KEY", 7, 15, "created_desc");
    expect(params(url)).toEqual({
      query: "snare",
      filter: 'duration:[0 TO 30] license:"Creative Commons 0"',
      fields: FIELDS,
      page_size: "15",
      page: "7",
      sort: "created_desc",
      token: "KEY",
    });
  });

  it("leaves the token out when logged in: the login goes in a header", () => {
    expect(params(freesoundSearchUrl(ANY, "", 1, 15))).toEqual({ query: "", fields: FIELDS, page_size: "15", page: "1" });
  });

  it("ignores a length that isn't a number", () => {
    expect(params(freesoundSearchUrl({ ...ANY, maxSeconds: "long" }, "KEY", 1, 1)).filter).toBeUndefined();
  });
});

describe("parseFreesoundSearch", () => {
  it("reads the count and results", () => {
    const r = parseFreesoundSearch(fixture("freesound-search.json"));
    expect(r.count).toBe(4821);
    expect(r.results).toHaveLength(3);
  });

  it("copes with junk", () => {
    expect(parseFreesoundSearch(undefined)).toEqual({ count: 0, results: [] });
  });
});

describe("formatDuration", () => {
  it("formats m:ss", () => {
    expect(formatDuration(2.4312)).toBe("0:02");
    expect(formatDuration(83.75)).toBe("1:24");
    expect(formatDuration(59.6)).toBe("1:00");
    expect(formatDuration(3725)).toBe("62:05");
  });
});

describe("parseFreesoundSound", () => {
  const results = () => fixture("freesound-search.json").results;

  it("parses a sound, dropping the audio extension from the name", () => {
    expect(parseFreesoundSound(results()[0])).toEqual({
      source: "freesound",
      id: "188046",
      artist: "tapedeck_tom",
      title: "Old Snare Hit 03",
      year: "",
      label: "Freesound",
      detail: "CC0 · 0:02",
      license: "https://creativecommons.org/publicdomain/zero/1.0/",
      cover: "https://cdn.freesound.org/displays/188/188046_3460474_wave_M.png",
      pageUrl: "https://freesound.org/people/tapedeck_tom/sounds/188046/",
      audioUrl: "https://cdn.freesound.org/previews/188/188046_3460474-hq.mp3",
    });
  });

  it("falls back to the low-quality MP3", () => {
    expect(parseFreesoundSound(results()[1])).toMatchObject({
      title: "kitchen drum loop 92bpm",
      detail: "CC BY 4.0 · 1:24",
      audioUrl: "https://cdn.freesound.org/previews/412/412977_1648170-lq.mp3",
    });
  });

  it("falls back to an Ogg preview", () => {
    const r = parseFreesoundSound({ id: 1, name: "x", previews: { "preview-hq-ogg": "https://cdn/x-hq.ogg" } });
    expect(r?.audioUrl).toBe("https://cdn/x-hq.ogg");
    expect(r?.pageUrl).toBe("https://freesound.org/s/1/");
    expect(r?.cover).toBeUndefined();
  });

  it("keeps the original file's type and size, for downloading it when logged in", () => {
    const r = parseFreesoundSound({ id: 1, name: "x", type: "wav", filesize: 123456, previews: { "preview-hq-mp3": "https://a" } });
    expect(r).toMatchObject({ fileType: "wav", fileSize: 123456 });
    const bare = parseFreesoundSound({ id: 1, name: "x", type: 3, filesize: "big", previews: { "preview-hq-mp3": "https://a" } });
    expect(bare).not.toHaveProperty("fileType");
    expect(bare).not.toHaveProperty("fileSize");
  });

  it("returns null without a preview or an id", () => {
    expect(parseFreesoundSound(results()[2])).toBeNull();
    expect(parseFreesoundSound({ name: "x", previews: { "preview-hq-mp3": "https://a" } })).toBeNull();
    expect(parseFreesoundSound(null)).toBeNull();
  });

  it.each([
    ["kick.WAV", "kick"],
    ["pad.aiff", "pad"],
    ["field.flac", "field"],
    ["v1.2 take", "v1.2 take"],
  ])("title %s -> %s", (name, title) => {
    expect(parseFreesoundSound({ id: 1, name, previews: { "preview-hq-mp3": "https://a" } })?.title).toBe(title);
  });
});

describe("Freesound loops", () => {
  it("marks a sound tagged loop (in any case) as a loop", () => {
    const [first, second] = fixture("freesound-loops.json").results;
    expect(parseFreesoundSound(first)?.loop).toBe(true);
    expect(parseFreesoundSound(second)?.loop).toBe(true);
    expect(parseFreesoundSound(fixture("freesound-search.json").results[1])?.loop).toBe(true);
  });

  it("marks kinds of loop too, and leaves other sounds unmarked", () => {
    const sound = (...tags: string[]) => parseFreesoundSound({ id: 1, name: "x", tags, previews: { "preview-hq-mp3": "https://a" } });
    for (const tag of ["drum-loop", "Loops", "seamless-loop", "loopable"]) expect(sound(tag)?.loop).toBe(true);
    for (const tag of ["one-shot", "loophole", "no-loopback"]) expect(sound(tag)).not.toHaveProperty("loop");
    expect(parseFreesoundSound(fixture("freesound-search.json").results[0])).not.toHaveProperty("loop");
  });

});

describe("original files", () => {
  it("downloads from the sound's download address", () => {
    expect(freesoundOriginalUrl("188046")).toBe("https://freesound.org/apiv2/sounds/188046/download/");
  });

  it.each([
    ["wav", ".wav"],
    ["WAV", ".wav"],
    ["aif", ".aif"],
    ["aiff", ".aif"],
    ["flac", ".flac"],
    ["mp3", ".mp3"],
    ["ogg", ".ogg"],
    ["m4a", ".m4a"],
  ])("type %s is saved as %s", (type, ext) => {
    expect(originalExtension(type)).toBe(ext);
  });

  it("gives null for a type it doesn't know", () => {
    expect(originalExtension("")).toBeNull();
    expect(originalExtension(undefined)).toBeNull();
    expect(originalExtension("exe")).toBeNull();
  });
});
