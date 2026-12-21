import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  audioExtension,
  downloadRecord,
  progressReporter,
  downloadRecordInfo,
  downloadSource,
  fileBaseName,
  parseDuration,
  realDownloadDeps,
  removeDownload,
  wavCodecArgs,
  type DownloadDeps,
} from "../src/download.js";
import type { DigRecord } from "../src/model.js";
import type { Run } from "../src/ytdlp.js";

const archive: DigRecord = {
  source: "archive",
  id: "78_x",
  artist: "Bessie Smith",
  title: "St. Louis Blues",
  year: "1925",
  label: "Columbia",
  pageUrl: "https://archive.org/details/78_x",
  audioUrl: "https://archive.org/download/78_x/a.mp3",
};
const discogs: DigRecord = { ...archive, source: "discogs", id: "1", audioUrl: undefined, youtubeId: "vid" };

describe("fileBaseName", () => {
  it("joins artist and title", () => {
    expect(fileBaseName(archive)).toBe("Bessie Smith - St. Louis Blues");
  });
  it("replaces characters that are unsafe in file names", () => {
    expect(fileBaseName({ ...archive, artist: 'A/B\\C:D*E?F"G<H>I|J', title: "x" })).toBe("A-B-C-D-E-F-G-H-I-J - x");
  });
  it("replaces control characters and collapses spaces", () => {
    expect(fileBaseName({ ...archive, artist: "A\u0000B\tC", title: "  lots   of\n space  " })).toBe("A-B-C - lots of- space");
  });
  it("leaves out empty parts", () => {
    expect(fileBaseName({ ...archive, artist: "", title: "Only Title" })).toBe("Only Title");
    expect(fileBaseName({ ...archive, artist: "Only Artist", title: " " })).toBe("Only Artist");
  });
  it("falls back to Record", () => {
    expect(fileBaseName({ ...archive, artist: "", title: "" })).toBe("Record");
    expect(fileBaseName({ ...archive, artist: "...", title: "" })).toBe("Record");
  });
  it("does not start with a dot", () => {
    expect(fileBaseName({ ...archive, artist: "", title: ".hidden" })).toBe("hidden");
  });
  it("adds a dash to names Windows reserves", () => {
    for (const name of ["CON", "prn", "Aux", "NUL", "COM1", "com9", "LPT1", "lpt9"]) {
      expect(fileBaseName({ ...archive, artist: "", title: name })).toBe(`${name}-`);
    }
    expect(fileBaseName({ ...archive, artist: "", title: "nul.x" })).toBe("nul-.x");
    expect(fileBaseName({ ...archive, artist: "", title: "COM0" })).toBe("COM0");
    expect(fileBaseName({ ...archive, artist: "", title: "Console" })).toBe("Console");
    expect(fileBaseName({ ...archive, artist: "Con", title: "Air" })).toBe("Con - Air");
  });
  it("drops trailing dots and spaces, which Windows strips", () => {
    expect(fileBaseName({ ...archive, artist: "A", title: "Vol. 1..." })).toBe("A - Vol. 1");
    expect(fileBaseName({ ...archive, artist: "A", title: "B . ." })).toBe("A - B");
  });
  it("keeps at most 120 characters", () => {
    const name = fileBaseName({ ...archive, artist: "a".repeat(100), title: "b".repeat(100) });
    expect(name).toHaveLength(120);
    expect(name.startsWith("a".repeat(100) + " - ")).toBe(true);
  });
});

function fakeDeps(overrides: Partial<DownloadDeps> = {}) {
  const writes: { path: string; data: Buffer }[] = [];
  const dirs: string[] = [];
  const fetched: string[] = [];
  const headers: (Record<string, string> | undefined)[] = [];
  const deps: DownloadDeps = {
    fetch: async (url, init) => {
      fetched.push(url);
      headers.push(init?.headers);
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    },
    save: async (path, res) => void writes.push({ path, data: Buffer.from(await res.arrayBuffer()) }),
    mkdir: async (path) => void dirs.push(path),
    // Each download gets a new folder in the real deps; these fakes use the parent itself,
    // so paths stay short. The "one folder per download" tests check the real thing.
    makeFolder: async (parent) => parent,
    removeFolder: async () => undefined,
    ytDlp: null,
    ...overrides,
  };
  return { deps, writes, dirs, fetched, headers };
}

describe("downloadRecord", () => {
  it("fetches an archive.org MP3 and writes it to the folder", async () => {
    const { deps, writes, dirs, fetched } = fakeDeps();
    const path = await downloadRecord(archive, "/tmp/cd", deps);
    expect(path).toBe("/tmp/cd/Bessie Smith - St. Louis Blues.mp3");
    expect(fetched).toEqual([archive.audioUrl]);
    expect(dirs).toEqual(["/tmp/cd"]);
    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe(path);
    expect([...writes[0].data]).toEqual([1, 2, 3]);
  });
  it("reports an HTTP error from archive.org", async () => {
    const { deps, writes } = fakeDeps({
      fetch: async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }),
    });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).rejects.toThrow("archive.org doesn't have this file any more. Dig another record.");
    expect(writes).toEqual([]);
  });
  it("fails for an archive record without an audio URL", async () => {
    const { deps } = fakeDeps();
    await expect(downloadRecord({ ...archive, audioUrl: undefined }, "/tmp/cd", deps)).rejects.toThrow();
  });
  it("downloads a Discogs record with yt-dlp", async () => {
    const calls: string[][] = [];
    const run: Run = async (_cmd, args) => {
      calls.push(args);
      return { ok: true, stdout: "/tmp/cd/Bessie Smith - St. Louis Blues.m4a\n", stderr: "", error: "" };
    };
    const { deps, dirs } = fakeDeps({ ytDlp: "/bin/yt-dlp", run });
    expect(await downloadRecord(discogs, "/tmp/cd", deps)).toBe("/tmp/cd/Bessie Smith - St. Louis Blues.m4a");
    expect(dirs).toEqual(["/tmp/cd"]);
    expect(calls[0]).toContain("/tmp/cd/Bessie Smith - St. Louis Blues.%(ext)s");
    expect(calls[0]).toContain("https://www.youtube.com/watch?v=vid");
  });
  it("says how to install yt-dlp when it is missing", async () => {
    const { deps } = fakeDeps();
    await expect(downloadRecord(discogs, "/tmp/cd", deps)).rejects.toThrow("yt-dlp not found. Install it with: brew install yt-dlp");
  });

  it("says how to install yt-dlp with winget on Windows", async () => {
    const { deps } = fakeDeps({ platform: "win32" });
    await expect(downloadRecord(discogs, "C:\\cd", deps)).rejects.toThrow(
      "yt-dlp not found. Install it with: winget install yt-dlp.yt-dlp (then restart Live)",
    );
  });
  it("builds Windows paths on Windows", async () => {
    const { deps, dirs } = fakeDeps({ platform: "win32" });
    expect(await downloadRecord(archive, "C:\\Temp\\crate-dig", deps)).toBe("C:\\Temp\\crate-dig\\Bessie Smith - St. Louis Blues.mp3");
    expect(dirs).toEqual(["C:\\Temp\\crate-dig"]);
  });

  it("fetches a Europeana file, taking the extension from the content type", async () => {
    const { deps, fetched, writes } = fakeDeps({
      fetch: async (url) => {
        fetched.push(url);
        return { ok: true, status: 200, headers: new Headers({ "content-type": "audio/mpeg" }), arrayBuffer: async () => new ArrayBuffer(2) };
      },
    });
    const item: DigRecord = { ...archive, source: "europeana", audioUrl: "https://gallica.example/ark/f1.audio" };
    expect(await downloadRecord(item, "/tmp/cd", deps)).toBe("/tmp/cd/Bessie Smith - St. Louis Blues.mp3");
    expect(fetched).toEqual(["https://gallica.example/ark/f1.audio"]);
    expect(writes).toHaveLength(1);
  });
  it("fetches a Freesound preview, keeping its extension", async () => {
    const { deps, fetched } = fakeDeps();
    const sound: DigRecord = { ...archive, source: "freesound", audioUrl: "https://cdn.freesound.org/previews/1/1_2-hq.ogg" };
    expect(await downloadRecord(sound, "/tmp/cd", deps)).toBe("/tmp/cd/Bessie Smith - St. Louis Blues.ogg");
    expect(fetched).toEqual([sound.audioUrl]);
  });
  it("names the source in HTTP errors", async () => {
    const { deps } = fakeDeps({ fetch: async () => ({ ok: false, status: 403, arrayBuffer: async () => new ArrayBuffer(0) }) });
    await expect(downloadRecord({ ...archive, source: "europeana" }, "/tmp/cd", deps)).rejects.toThrow("Europeana won't let Crate Dig download this file. Dig another record.");
    await expect(downloadRecord({ ...archive, source: "freesound" }, "/tmp/cd", deps)).rejects.toThrow("Freesound won't let Crate Dig download this file. Dig another record.");
  });
  it("refuses a web page instead of audio", async () => {
    const { deps, writes } = fakeDeps({
      fetch: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "text/html; charset=UTF-8" }), arrayBuffer: async () => new ArrayBuffer(2) }),
    });
    await expect(downloadRecord({ ...archive, source: "europeana" }, "/tmp/cd", deps)).rejects.toThrow(
      "Europeana: the link gave a web page, not audio",
    );
    expect(writes).toEqual([]);
  });
  it("names Wikimedia Commons in HTTP errors", async () => {
    const { deps } = fakeDeps({ fetch: async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }) });
    await expect(downloadRecord({ ...archive, source: "wikimedia" }, "/tmp/cd", deps)).rejects.toThrow("Wikimedia Commons doesn't have this file any more. Dig another record.");
  });
  it("keeps a Wikimedia Ogg file as .ogg (Live opens Ogg Vorbis) and an M4A as .m4a", async () => {
    const { deps } = fakeDeps({
      fetch: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/ogg" }), arrayBuffer: async () => new ArrayBuffer(2) }),
    });
    const ogg: DigRecord = { ...archive, source: "wikimedia", audioUrl: "https://upload.wikimedia.org/wikipedia/commons/a/ab/x.ogg" };
    expect(await downloadRecord(ogg, "/tmp/cd", deps)).toBe("/tmp/cd/Bessie Smith - St. Louis Blues.ogg");
    const m4a: DigRecord = { ...archive, source: "europeana", audioUrl: "https://example.org/audio/x.m4a" };
    expect(await downloadRecord(m4a, "/tmp/cd", deps)).toBe("/tmp/cd/Bessie Smith - St. Louis Blues.m4a");
  });
  it("fails for a Europeana or Freesound record without an audio URL", async () => {
    const { deps } = fakeDeps();
    await expect(downloadRecord({ ...archive, source: "europeana", audioUrl: undefined }, "/tmp/cd", deps)).rejects.toThrow();
    await expect(downloadRecord({ ...archive, source: "freesound", audioUrl: "" }, "/tmp/cd", deps)).rejects.toThrow();
  });
});

describe("audioExtension", () => {
  it.each([
    ["https://a/b/c.mp3", null, ".mp3"],
    ["https://a/b/c.OGG?x=1", null, ".ogg"],
    ["https://a/b/c.wav#t", "audio/mpeg", ".wav"],
    ["https://a/b/c.flac", null, ".flac"],
    ["https://a/b/c.aif", null, ".aif"],
    ["https://a/b/c.aiff", null, ".aiff"],
    ["https://a/f1.audio", "audio/mpeg", ".mp3"],
    ["https://a/x.do?id=c.wav", "audio/ogg", ".ogg"],
    ["https://a/x", "audio/x-wav", ".wav"],
    ["https://a/x", "audio/flac", ".flac"],
    ["https://a/x", "audio/x-aiff", ".aif"],
    ["https://a/x", "application/octet-stream", ".mp3"],
    ["https://example.org/audio/x~orig.m4a", null, ".m4a"],
    ["https://example.org/audio/x~orig.WAV", null, ".wav"],
    ["https://upload.wikimedia.org/a/b/x.opus", "application/ogg", ".opus"],
    ["https://upload.wikimedia.org/a/b/x.oga", "application/ogg", ".ogg"],
    ["https://upload.wikimedia.org/a/b/x.webm", "audio/webm", ".webm"],
    ["https://a/x", "audio/mp4", ".m4a"],
    ["https://a/x", "audio/x-m4a", ".m4a"],
    ["https://a/x", "audio/webm", ".webm"],
    ["https://a/x", "audio/opus", ".opus"],
    ["https://a/x", null, ".mp3"],
  ])("%s, %s -> %s", (url, type, ext) => {
    expect(audioExtension(url, type)).toBe(ext);
  });
});

describe("parseDuration", () => {
  it.each([
    ["  Duration: 00:09:00.00, start: 0.000000, bitrate: 128 kb/s", 540],
    ["Input #0, mp3, from 'a.mp3':\n  Duration: 00:26:13.45, start: 0.025057, bitrate: 128 kb/s\n", 1573.45],
    ["  Duration: 01:02:03.5, start", 3723.5],
    ["  Duration: 00:00:07.12,", 7.12],
  ])("%j -> %d", (text, seconds) => {
    expect(parseDuration(text)).toBeCloseTo(seconds, 5);
  });
  it.each([["  Duration: N/A, bitrate: N/A"], ["a.mp3: Invalid data found when processing input"], [""]])("%j -> null", (text) => {
    expect(parseDuration(text)).toBeNull();
  });
});

describe("downloadRecord as WAV", () => {
  // Live loads a WAV about twice as fast as an M4A: it skips decoding (measured 4.1 s vs 7.6–8.1 s).
  // ffmpeg -i with no output file reads the file, prints its details and exits with an error.
  const probe = (duration: string) => ({
    ok: false,
    stdout: "",
    stderr: `Input #0, mp3, from 'x':\n  Duration: ${duration}, start: 0.000000, bitrate: 128 kb/s\nAt least one output file must be specified\n`,
    error: "exit 1",
  });
  const ok = { ok: true, stdout: "", stderr: "", error: "" };
  const MP3 = "/tmp/cd/Bessie Smith - St. Louis Blues.mp3";
  const WAV = "/tmp/cd/Bessie Smith - St. Louis Blues.wav";

  /** A Run that answers the duration probe with `probeResult` and records every call. */
  function ffmpegRun(probeResult: ReturnType<typeof probe>, convert = ok) {
    const calls: { cmd: string; args: string[] }[] = [];
    const run: Run = async (cmd, args) => {
      calls.push({ cmd, args });
      if (args.includes("-hide_banner")) return probeResult;
      if (cmd.endsWith("yt-dlp")) return { ...ok, stdout: "/tmp/cd/x.m4a\n" };
      return convert;
    };
    return { run, calls };
  }

  it("reads the duration, then converts a 9-minute MP3 to WAV", async () => {
    const { run, calls } = ffmpegRun(probe("00:09:00.00"));
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(WAV);
    expect(calls).toEqual([
      { cmd: "/opt/homebrew/bin/ffmpeg", args: ["-hide_banner", "-i", MP3] },
      { cmd: "/opt/homebrew/bin/ffmpeg", args: ["-y", "-loglevel", "error", "-i", MP3, WAV] },
    ]);
  });
  it("keeps an 11-minute recording as MP3", async () => {
    const { run, calls } = ffmpegRun(probe("00:11:00.00"));
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(MP3);
    expect(calls).toHaveLength(1);
  });
  it("keeps a recording of exactly 10 minutes", async () => {
    const { run } = ffmpegRun(probe("00:10:00.00"));
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(MP3);
  });
  it("converts when the duration can't be read", async () => {
    const { run, calls } = ffmpegRun({ ok: false, stdout: "", stderr: "x: Invalid data found when processing input\n", error: "exit 1" });
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(WAV);
    expect(calls).toHaveLength(2);
  });
  it("converts to WAV next to the file on Windows", async () => {
    const { run, calls } = ffmpegRun(probe("00:03:00.00"));
    const { deps } = fakeDeps({ ffmpeg: "C:\\ffmpeg.exe", run, platform: "win32" });
    const path = await downloadRecord(archive, "C:\\a.b\\cd", deps);
    expect(path).toBe("C:\\a.b\\cd\\Bessie Smith - St. Louis Blues.wav");
    expect(calls[1].args.slice(-2)).toEqual(["C:\\a.b\\cd\\Bessie Smith - St. Louis Blues.mp3", path]);
  });
  it("keeps the MP3 when the conversion fails", async () => {
    const { run } = ffmpegRun(probe("00:03:00.00"), { ok: false, stdout: "", stderr: "boom", error: "exit 1" });
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(MP3);
  });
  it("keeps the file as it is without ffmpeg, running nothing", async () => {
    const { run, calls } = ffmpegRun(probe("00:03:00.00"));
    const { deps } = fakeDeps({ ffmpeg: null, run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(MP3);
    expect(calls).toEqual([]);
  });
  it("leaves a WAV download alone", async () => {
    const { run, calls } = ffmpegRun(probe("00:03:00.00"));
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run });
    const wavRecord = { ...archive, audioUrl: "https://archive.org/download/78_x/a.wav" };
    await expect(downloadRecord(wavRecord, "/tmp/cd", deps)).resolves.toBe(WAV);
    expect(calls).toEqual([]);
  });
  it("always converts Opus and WebM, which Live can't open, even when long or with Save as WAV off", async () => {
    const opus: DigRecord = { ...archive, source: "wikimedia", audioUrl: "https://upload.wikimedia.org/a/b/x.opus" };
    const OPUS = "/tmp/cd/Bessie Smith - St. Louis Blues.opus";
    const long = ffmpegRun(probe("00:45:00.00"));
    const { deps } = fakeDeps({ ffmpeg: "/opt/homebrew/bin/ffmpeg", run: long.run });
    await expect(downloadRecord(opus, "/tmp/cd", deps)).resolves.toBe(WAV);
    expect(long.calls.at(-1)!.args.slice(-2)).toEqual([OPUS, WAV]);

    const off = ffmpegRun(probe("00:03:00.00"));
    const wavOff = fakeDeps({ ffmpeg: null, convertFfmpeg: "/opt/homebrew/bin/ffmpeg", run: off.run });
    await expect(downloadRecord({ ...opus, audioUrl: "https://upload.wikimedia.org/a/b/x.webm" }, "/tmp/cd", wavOff.deps)).resolves.toBe(WAV);
  });
  it("says to install ffmpeg for an Opus file without it, or when the conversion fails", async () => {
    const opus: DigRecord = { ...archive, source: "wikimedia", audioUrl: "https://upload.wikimedia.org/a/b/x.opus" };
    await expect(downloadRecord(opus, "/tmp/cd", fakeDeps({ ffmpeg: null }).deps)).rejects.toThrow(
      "Live can't open this Opus file. Install ffmpeg to convert it: brew install ffmpeg",
    );
    await expect(downloadRecord(opus, "C:\\cd", fakeDeps({ ffmpeg: null, platform: "win32" }).deps)).rejects.toThrow(
      "Live can't open this Opus file. Install ffmpeg to convert it: winget install Gyan.FFmpeg (then restart Live)",
    );
    const failing = ffmpegRun(probe("00:03:00.00"), { ok: false, stdout: "", stderr: "boom", error: "exit 1" });
    await expect(downloadRecord(opus, "/tmp/cd", fakeDeps({ ffmpeg: "/ff", run: failing.run }).deps)).rejects.toThrow(
      "Couldn't convert this Opus file for Live.",
    );
  });
  it("uses the converting ffmpeg for WAV only when Save as WAV gives it", async () => {
    const { run, calls } = ffmpegRun(probe("00:03:00.00"));
    const { deps } = fakeDeps({ ffmpeg: null, convertFfmpeg: "/opt/homebrew/bin/ffmpeg", run });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).resolves.toBe(MP3);
    expect(calls).toEqual([]);
  });
  it("downloads YouTube audio as M4A, then converts a short one to WAV", async () => {
    const { run, calls } = ffmpegRun(probe("00:04:00.00"));
    const { deps } = fakeDeps({ ytDlp: "/opt/homebrew/bin/yt-dlp", ffmpeg: "/usr/local/bin/ffmpeg", run });
    await expect(downloadRecord(discogs, "/tmp/cd", deps)).resolves.toBe("/tmp/cd/x.wav");
    expect(calls.map((c) => c.cmd)).toEqual(["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/ffmpeg", "/usr/local/bin/ffmpeg"]);
    expect(calls[0].args).not.toContain("-x");
    expect(calls[0].args).not.toContain("--audio-format");
    expect(calls[0].args).not.toContain("--ffmpeg-location");
    expect(calls[2].args.slice(-2)).toEqual(["/tmp/cd/x.m4a", "/tmp/cd/x.wav"]);
  });
  it("keeps a long YouTube download as M4A", async () => {
    const { run } = ffmpegRun(probe("00:45:10.00"));
    const { deps } = fakeDeps({ ytDlp: "/opt/homebrew/bin/yt-dlp", ffmpeg: "/usr/local/bin/ffmpeg", run });
    await expect(downloadRecord(discogs, "/tmp/cd", deps)).resolves.toBe("/tmp/cd/x.m4a");
  });
  it("asks yt-dlp for its usual M4A without ffmpeg", async () => {
    const { run, calls } = ffmpegRun(probe("00:03:00.00"));
    const { deps } = fakeDeps({ ytDlp: "/opt/homebrew/bin/yt-dlp", ffmpeg: null, run });
    await expect(downloadRecord(discogs, "/tmp/cd", deps)).resolves.toBe("/tmp/cd/x.m4a");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).not.toContain("-x");
  });
});

describe("downloadRecordInfo", () => {
  const probe = (duration: string) => ({
    ok: false,
    stdout: "",
    stderr: `Input #0, mp3, from 'x':\n  Duration: ${duration}, start: 0.000000, bitrate: 128 kb/s\n`,
    error: "exit 1",
  });
  const ok = { ok: true, stdout: "", stderr: "", error: "" };
  function ffmpegRun(probeResult: ReturnType<typeof probe>) {
    const calls: { cmd: string; args: string[] }[] = [];
    const run: Run = async (cmd, args) => {
      calls.push({ cmd, args });
      return args.includes("-hide_banner") ? probeResult : ok;
    };
    return { run, calls };
  }

  it("returns the duration it read for Save as WAV, without reading it again", async () => {
    const { run, calls } = ffmpegRun(probe("00:00:07.50"));
    const { deps } = fakeDeps({ ffmpeg: "/ff", run });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toEqual({
      path: "/tmp/cd/Bessie Smith - St. Louis Blues.wav",
      seconds: 7.5,
      tagged: false,
      folder: "/tmp/cd",
    });
    expect(calls).toHaveLength(2);
  });
  it("reads the duration of a WAV download, which Save as WAV leaves alone", async () => {
    const { run, calls } = ffmpegRun(probe("00:00:04.00"));
    const { deps } = fakeDeps({ ffmpeg: "/ff", run });
    const wavRecord = { ...archive, audioUrl: "https://archive.org/download/78_x/a.wav" };
    await expect(downloadRecordInfo(wavRecord, "/tmp/cd", deps)).resolves.toEqual({
      path: "/tmp/cd/Bessie Smith - St. Louis Blues.wav",
      seconds: 4,
      tagged: false,
      folder: "/tmp/cd",
    });
    expect(calls).toEqual([{ cmd: "/ff", args: ["-hide_banner", "-i", "/tmp/cd/Bessie Smith - St. Louis Blues.wav"] }]);
  });
  it("reads the duration with the converting ffmpeg when Save as WAV is off, and doesn't convert", async () => {
    const { run, calls } = ffmpegRun(probe("00:03:00.00"));
    const { deps } = fakeDeps({ ffmpeg: null, convertFfmpeg: "/ff", run });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toEqual({
      path: "/tmp/cd/Bessie Smith - St. Louis Blues.mp3",
      seconds: 180,
      tagged: false,
      folder: "/tmp/cd",
    });
    expect(calls).toHaveLength(1);
  });
  it("reads the duration of a converted Opus file", async () => {
    const { run, calls } = ffmpegRun(probe("00:00:12.00"));
    const opus: DigRecord = { ...archive, source: "wikimedia", audioUrl: "https://upload.wikimedia.org/a/b/x.opus" };
    const { deps } = fakeDeps({ ffmpeg: null, convertFfmpeg: "/ff", run });
    await expect(downloadRecordInfo(opus, "/tmp/cd", deps)).resolves.toEqual({
      path: "/tmp/cd/Bessie Smith - St. Louis Blues.wav",
      seconds: 12,
      tagged: false,
      folder: "/tmp/cd",
    });
    expect(calls.at(-1)!.args).toEqual(["-hide_banner", "-i", "/tmp/cd/Bessie Smith - St. Louis Blues.wav"]);
  });
  it("gives a null duration without ffmpeg, running nothing", async () => {
    const { run, calls } = ffmpegRun(probe("00:00:07.50"));
    const { deps } = fakeDeps({ ffmpeg: null, run });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toEqual({
      path: "/tmp/cd/Bessie Smith - St. Louis Blues.mp3",
      seconds: null,
      tagged: false,
      folder: "/tmp/cd",
    });
    expect(calls).toEqual([]);
  });
});

describe("tagging the imported file", () => {
  const probe = (duration: string) => ({
    ok: false,
    stdout: "",
    stderr: `Input #0, mp3, from 'x':\n  Duration: ${duration}, start: 0.000000, bitrate: 128 kb/s\n`,
    error: "exit 1",
  });
  const ok = { ok: true, stdout: "", stderr: "", error: "" };
  const MP3 = "/tmp/cd/Bessie Smith - St. Louis Blues.mp3";
  const WAV = "/tmp/cd/Bessie Smith - St. Louis Blues.wav";
  const TEMP = "/tmp/cd/Bessie Smith - St. Louis Blues.tagging.mp3";
  const TAGS = ["-metadata", "title=St. Louis Blues", "-metadata", "artist=Bessie Smith", "-metadata", "date=1925", "-metadata", "album=Columbia", "-metadata", "comment=https://archive.org/details/78_x · via Archive 78s"];

  function tagRun(duration: string, remux = ok, convert = ok) {
    const calls: { cmd: string; args: string[] }[] = [];
    const run: Run = async (cmd, args) => {
      calls.push({ cmd, args });
      if (args.includes("-hide_banner")) return probe(duration);
      if (cmd.endsWith("yt-dlp")) return { ...ok, stdout: "/tmp/cd/x.m4a\n" };
      return args.includes("copy") ? remux : convert;
    };
    return { run, calls };
  }
  function tagDeps(run: Run, overrides: Partial<DownloadDeps> = {}) {
    const renamed: [string, string][] = [];
    const removed: string[] = [];
    const logs: string[] = [];
    const { deps } = fakeDeps({
      run,
      tag: true,
      rename: async (from, to) => void renamed.push([from, to]),
      remove: async (path) => void removed.push(path),
      log: (m) => logs.push(m),
      ...overrides,
    });
    return { deps, renamed, removed, logs };
  }

  it("tags a WAV in the same ffmpeg run that converts it", async () => {
    const { run, calls } = tagRun("00:03:00.00");
    const { deps, renamed } = tagDeps(run, { ffmpeg: "/ff" });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toMatchObject({ path: WAV, tagged: true });
    expect(calls).toHaveLength(2);
    expect(calls[1].args).toEqual(["-y", "-loglevel", "error", "-i", MP3, ...TAGS, WAV]);
    expect(renamed).toEqual([]);
  });
  it("tags a file it keeps (long, or Save as WAV off) with a stream copy to a temp file, renamed over it", async () => {
    for (const [duration, wavFf] of [["00:11:00.00", "/ff"], ["00:03:00.00", null]] as const) {
      const { run, calls } = tagRun(duration);
      const { deps, renamed } = tagDeps(run, { ffmpeg: wavFf, convertFfmpeg: "/ff" });
      await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toMatchObject({ path: MP3, tagged: true });
      const remux = calls.find((c) => c.args.includes("copy"))!;
      expect(remux.args).toEqual(["-y", "-loglevel", "error", "-i", MP3, "-map", "0:a", "-c", "copy", "-map_metadata", "0", ...TAGS, TEMP]);
      expect(renamed).toEqual([[TEMP, MP3]]);
    }
  });
  it("tags a WAV download with a stream copy", async () => {
    const { run } = tagRun("00:03:00.00");
    const { deps, renamed } = tagDeps(run, { ffmpeg: "/ff" });
    const wavRecord = { ...archive, audioUrl: "https://archive.org/download/78_x/a.wav" };
    await expect(downloadRecordInfo(wavRecord, "/tmp/cd", deps)).resolves.toMatchObject({ path: WAV, tagged: true });
    expect(renamed).toEqual([["/tmp/cd/Bessie Smith - St. Louis Blues.tagging.wav", WAV]]);
  });
  it("keeps the untagged file and logs when tagging fails", async () => {
    const { run } = tagRun("00:11:00.00", { ok: false, stdout: "", stderr: "Invalid argument\n", error: "exit 1" });
    const { deps, renamed, removed, logs } = tagDeps(run, { ffmpeg: "/ff" });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toMatchObject({ path: MP3, tagged: false });
    expect(renamed).toEqual([]);
    expect(removed).toEqual([TEMP]);
    expect(logs.join("\n")).toContain("Invalid argument");
  });
  it("keeps the untagged file when the rename fails", async () => {
    const { run } = tagRun("00:11:00.00");
    const { deps, removed, logs } = tagDeps(run, { ffmpeg: "/ff", rename: async () => { throw new Error("busy"); } });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toMatchObject({ path: MP3, tagged: false });
    expect(removed).toEqual([TEMP]);
    expect(logs.join("\n")).toContain("busy");
  });
  it("tags nothing without ffmpeg", async () => {
    const { run, calls } = tagRun("00:03:00.00");
    const { deps } = tagDeps(run, { ffmpeg: null, convertFfmpeg: null });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).resolves.toMatchObject({ path: MP3, tagged: false });
    expect(calls).toEqual([]);
  });
  it("tags a converted Opus file and a YouTube download", async () => {
    const opus: DigRecord = { ...archive, source: "wikimedia", audioUrl: "https://upload.wikimedia.org/a/b/x.opus" };
    const a = tagRun("00:00:12.00");
    await expect(downloadRecordInfo(opus, "/tmp/cd", tagDeps(a.run, { ffmpeg: null, convertFfmpeg: "/ff" }).deps)).resolves.toMatchObject({ tagged: true });
    expect(a.calls[0].args).toContain("-metadata");
    const b = tagRun("00:45:00.00");
    const yt = tagDeps(b.run, { ytDlp: "/yt-dlp", ffmpeg: "/ff" });
    await expect(downloadRecordInfo(discogs, "/tmp/cd", yt.deps)).resolves.toMatchObject({ path: "/tmp/cd/x.m4a", tagged: true });
    expect(yt.renamed).toEqual([["/tmp/cd/x.tagging.m4a", "/tmp/cd/x.m4a"]]);
    expect(b.calls.find((c) => c.args.includes("copy"))!.args.join(" ")).toContain("comment=https://archive.org/details/78_x · via Discogs · YouTube https://www.youtube.com/watch?v=vid");
  });
});

describe("Freesound original files", () => {
  const sound: DigRecord = {
    ...archive,
    source: "freesound",
    id: "188046",
    artist: "tapedeck_tom",
    title: "Old Snare Hit 03",
    year: "",
    label: "Freesound",
    audioUrl: "https://cdn.freesound.org/previews/188/188046_3460474-hq.mp3",
    fileType: "wav",
    fileSize: 1000,
  };
  const ORIGINAL = "https://freesound.org/apiv2/sounds/188046/download/";
  const BASE = "/tmp/cd/tapedeck_tom - Old Snare Hit 03";
  const ok = { ok: true, stdout: "", stderr: "", error: "" };
  const probe = { ok: false, stdout: "", stderr: "  Duration: 00:00:02.00, start: 0\n", error: "exit 1" };

  function ffRun() {
    const calls: string[][] = [];
    const run: Run = async (_cmd, args) => {
      calls.push(args);
      return args.includes("-hide_banner") ? probe : ok;
    };
    return { run, calls };
  }

  describe("downloadSource", () => {
    it("downloads the original with the login when there is one and the type is known", () => {
      expect(downloadSource(sound, "acc")).toEqual({ url: ORIGINAL, headers: { Authorization: "Bearer acc" }, extension: ".wav", original: true });
      expect(downloadSource({ ...sound, fileType: "aiff" }, "acc")?.extension).toBe(".aif");
    });
    it("downloads the preview without a login, without a type, or for another source", () => {
      expect(downloadSource(sound, null)).toEqual({ url: sound.audioUrl, original: false });
      expect(downloadSource({ ...sound, fileType: undefined }, "acc")).toEqual({ url: sound.audioUrl, original: false });
      expect(downloadSource({ ...sound, fileType: "exe" }, "acc")).toEqual({ url: sound.audioUrl, original: false });
      expect(downloadSource({ ...sound, source: "archive" }, "acc")).toEqual({ url: sound.audioUrl, original: false });
    });
  });

  it("downloads the original WAV with the Bearer header and keeps it as it is", async () => {
    const { run, calls } = ffRun();
    const { deps, fetched, headers } = fakeDeps({ freesoundToken: "acc", ffmpeg: "/ff", run });
    await expect(downloadRecord(sound, "/tmp/cd", deps)).resolves.toBe(`${BASE}.wav`);
    expect(fetched).toEqual([ORIGINAL]);
    expect(headers).toEqual([{ Authorization: "Bearer acc" }]);
    expect(calls).toEqual([]);
  });

  it("keeps an AIFF original as AIFF, even with Save as WAV on", async () => {
    const { run, calls } = ffRun();
    const { deps } = fakeDeps({ freesoundToken: "acc", ffmpeg: "/ff", run });
    await expect(downloadRecord({ ...sound, fileType: "aif" }, "/tmp/cd", deps)).resolves.toBe(`${BASE}.aif`);
    expect(calls).toEqual([]);
  });

  it("converts a FLAC or Ogg original to WAV with Save as WAV on, and keeps it with Save as WAV off", async () => {
    for (const type of ["flac", "ogg"]) {
      const on = ffRun();
      const { deps } = fakeDeps({ freesoundToken: "acc", ffmpeg: "/ff", run: on.run });
      await expect(downloadRecord({ ...sound, fileType: type }, "/tmp/cd", deps)).resolves.toBe(`${BASE}.wav`);
      expect(on.calls.at(-1)).toEqual(["-y", "-loglevel", "error", "-i", `${BASE}.${type}`, `${BASE}.wav`]);
      const off = ffRun();
      const { deps: offDeps } = fakeDeps({ freesoundToken: "acc", ffmpeg: null, convertFfmpeg: "/ff", run: off.run });
      await expect(downloadRecord({ ...sound, fileType: type }, "/tmp/cd", offDeps)).resolves.toBe(`${BASE}.${type}`);
      expect(off.calls).toEqual([]);
    }
  });

  it("tags an original it keeps in place, and never fails the import over tagging", async () => {
    const calls: string[][] = [];
    const run: Run = async (_cmd, args) => {
      calls.push(args);
      return { ok: false, stdout: "", stderr: "can't tag", error: "exit 1" };
    };
    const logs: string[] = [];
    const { deps } = fakeDeps({ freesoundToken: "acc", ffmpeg: "/ff", run, tag: true, rename: async () => {}, remove: async () => {}, log: (m) => logs.push(m) });
    await expect(downloadRecordInfo({ ...sound, fileType: "aif" }, "/tmp/cd", deps)).resolves.toMatchObject({ path: `${BASE}.aif`, tagged: false });
    expect(calls[0]).toContain("copy");
    expect(logs.some((m) => m.includes("importing it untagged"))).toBe(true);
  });

  it("downloads the preview without a login", async () => {
    const { deps, fetched, headers } = fakeDeps({ freesoundToken: null });
    await expect(downloadRecord(sound, "/tmp/cd", deps)).resolves.toBe(`${BASE}.mp3`);
    expect(fetched).toEqual([sound.audioUrl]);
    expect(headers).toEqual([undefined]);
  });

  it("falls back to the preview when the original gives 401, 403 or 404, and logs it", async () => {
    for (const status of [401, 403, 404]) {
      const logs: string[] = [];
      const { deps, fetched, headers } = fakeDeps({
        freesoundToken: "acc",
        log: (m) => logs.push(m),
        fetch: async (url, init) => {
          fetched.push(url);
          headers.push(init?.headers);
          const bad = url === ORIGINAL;
          return { ok: !bad, status: bad ? status : 200, arrayBuffer: async () => new Uint8Array([1]).buffer };
        },
      });
      await expect(downloadRecord(sound, "/tmp/cd", deps)).resolves.toBe(`${BASE}.mp3`);
      expect(fetched).toEqual([ORIGINAL, sound.audioUrl]);
      expect(headers[1]).toBeUndefined();
      expect(logs).toEqual([`[crate-dig] Freesound original gave HTTP ${status}, downloading the preview instead`]);
    }
  });

  it("reports other errors from the original", async () => {
    const { deps } = fakeDeps({
      freesoundToken: "acc",
      fetch: async () => ({ ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(0) }),
    });
    await expect(downloadRecord(sound, "/tmp/cd", deps)).rejects.toThrow("Freesound isn't answering right now. Try again in a minute.");
  });
});

describe("one folder per download", () => {
  const base = { ...archive, artist: "Unknown Artist", title: "Untitled" };
  const one: DigRecord = { ...base, id: "one", audioUrl: "https://archive.org/download/one/a.mp3" };
  const two: DigRecord = { ...base, id: "two", audioUrl: "https://archive.org/download/two/a.mp3" };
  const body = (text: string) => new Response(text, { headers: { "content-type": "audio/mpeg" } });

  it("gives two records with the same file name different files, each streamed to disk", async () => {
    const parent = await mkdtemp(join(tmpdir(), "crate-dig-test-"));
    try {
      const deps: DownloadDeps = { ...realDownloadDeps(null), tag: false, fetch: async (url) => body(url.includes("/one/") ? "first" : "second") };
      expect(fileBaseName(one)).toBe(fileBaseName(two));
      const a = await downloadRecordInfo(one, parent, deps);
      const b = await downloadRecordInfo(two, parent, deps);
      expect(a.path).not.toBe(b.path);
      expect(a.folder).not.toBe(b.folder);
      expect(dirname(a.path)).toBe(a.folder);
      expect(dirname(a.folder)).toBe(parent);
      expect(await readFile(a.path, "utf8")).toBe("first");
      expect(await readFile(b.path, "utf8")).toBe("second");
      await removeDownload(a.folder);
      await removeDownload(b.folder);
      expect(await readdir(parent)).toEqual([]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("removes the folder when the download fails", async () => {
    const parent = await mkdtemp(join(tmpdir(), "crate-dig-test-"));
    try {
      const deps: DownloadDeps = { ...realDownloadDeps(null), tag: false, fetch: async () => new Response("", { status: 503 }) };
      await expect(downloadRecordInfo(one, parent, deps)).rejects.toThrow("archive.org isn't answering right now. Try again in a minute.");
      expect(await readdir(parent)).toEqual([]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("stops a download that stalls, and removes the part it wrote", async () => {
    const parent = await mkdtemp(join(tmpdir(), "crate-dig-test-"));
    try {
      const stalled = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array([1, 2, 3])) });
      const deps: DownloadDeps = { ...realDownloadDeps(null), tag: false, stallMs: 100, fetch: async () => new Response(stalled) };
      await expect(downloadRecordInfo(one, parent, deps)).rejects.toThrow("archive.org stopped sending the file. Try again in a minute.");
      expect(await readdir(parent)).toEqual([]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("never fails when the folder can't be removed", async () => {
    await expect(removeDownload("/nonexistent/crate-dig/x", { removeFolder: async () => Promise.reject(new Error("busy")) })).resolves.toBeUndefined();
  });

  it("passes yt-dlp its own folder for each record", async () => {
    const folders: string[] = [];
    let n = 0;
    const run: Run = async (_cmd, args) => {
      const out = args[args.indexOf("-o") + 1];
      folders.push(out);
      return { ok: true, stdout: out.replace("%(ext)s", "m4a") + "\n", stderr: "", error: "" };
    };
    const { deps } = fakeDeps({ ytDlp: "/bin/yt-dlp", run, makeFolder: async (parent) => `${parent}/rec-${++n}` });
    const a = await downloadRecordInfo(discogs, "/tmp/cd", deps);
    const b = await downloadRecordInfo({ ...discogs, id: "2", youtubeId: "other" }, "/tmp/cd", deps);
    expect(folders).toEqual(["/tmp/cd/rec-1/Bessie Smith - St. Louis Blues.%(ext)s", "/tmp/cd/rec-2/Bessie Smith - St. Louis Blues.%(ext)s"]);
    expect([a.folder, b.folder]).toEqual(["/tmp/cd/rec-1", "/tmp/cd/rec-2"]);
  });
});

describe("cancelling a download", () => {
  it("stops before fetching when the signal has fired", async () => {
    const controller = new AbortController();
    controller.abort();
    const { deps, fetched } = fakeDeps({ signal: controller.signal });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetched).toEqual([]);
  });

  it("passes the signal to fetch, stops after it fires, runs no ffmpeg and removes the folder", async () => {
    const controller = new AbortController();
    const removed: string[] = [];
    const runs: string[][] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const { deps } = fakeDeps({
      signal: controller.signal,
      ffmpeg: "/ff",
      run: async (_cmd, args) => (runs.push(args), { ok: true, stdout: "", stderr: "", error: "" }),
      makeFolder: async () => "/tmp/cd/rec-1",
      removeFolder: async (path) => void removed.push(path),
      fetch: async (_url, init) => {
        signals.push(init?.signal);
        controller.abort();
        return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(1) };
      },
    });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).rejects.toMatchObject({ name: "AbortError" });
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(true);
    expect(runs).toEqual([]);
    expect(removed).toEqual(["/tmp/cd/rec-1"]);
  });

  it("passes the signal to every ffmpeg run, and stops between steps", async () => {
    const controller = new AbortController();
    const signals: (AbortSignal | undefined)[] = [];
    const { deps } = fakeDeps({
      signal: controller.signal,
      ffmpeg: "/ff",
      run: async (_cmd, _args, _timeout, signal) => {
        signals.push(signal);
        controller.abort(); // Cancel pressed while ffmpeg reads the duration
        return { ok: false, stdout: "", stderr: "  Duration: 00:00:02.00, start: 0\n", error: "aborted", aborted: true };
      },
    });
    await expect(downloadRecordInfo(archive, "/tmp/cd", deps)).rejects.toMatchObject({ name: "AbortError" });
    expect(signals).toEqual([controller.signal]);
  });
});

describe("high-resolution files", () => {
  const stream = (line: string) => `Input #0, flac, from 'x':\n  Duration: 00:00:05.00, start: 0.000000, bitrate: 2000 kb/s\n  Stream #0:0: Audio: ${line}\n`;
  it("keeps 16-bit and lossy files at ffmpeg's 16-bit default", () => {
    expect(wavCodecArgs(stream("flac, 44100 Hz, stereo, s16"))).toEqual([]);
    expect(wavCodecArgs(stream("mp3 (mp3float), 44100 Hz, stereo, fltp, 128 kb/s"))).toEqual([]);
    expect(wavCodecArgs(stream("aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s"))).toEqual([]);
    expect(wavCodecArgs(stream("vorbis, 44100 Hz, stereo, fltp, 112 kb/s"))).toEqual([]);
    expect(wavCodecArgs(stream("opus, 48000 Hz, stereo, fltp"))).toEqual([]);
    expect(wavCodecArgs("")).toEqual([]);
  });
  it("writes 24-bit WAV for files of more than 16 bits", () => {
    expect(wavCodecArgs(stream("flac, 96000 Hz, stereo, s32 (24 bit)"))).toEqual(["-c:a", "pcm_s24le"]);
    expect(wavCodecArgs(stream("alac (alac / 0x63616C61), 48000 Hz, stereo, s32p (24 bit), 2304 kb/s"))).toEqual(["-c:a", "pcm_s24le"]);
    expect(wavCodecArgs(stream("pcm_s24be, 48000 Hz, 2 channels, s32 (24 bit), 2304 kb/s"))).toEqual(["-c:a", "pcm_s24le"]);
    expect(wavCodecArgs(stream("pcm_s32le, 48000 Hz, 2 channels, s32, 3072 kb/s"))).toEqual(["-c:a", "pcm_s24le"]);
  });
  it("writes 32-bit float WAV for floating-point files", () => {
    expect(wavCodecArgs(stream("pcm_f32le ([3][0][0][0] / 0x0003), 48000 Hz, 2 channels, flt, 3072 kb/s"))).toEqual(["-c:a", "pcm_f32le"]);
    expect(wavCodecArgs(stream("pcm_f64be, 48000 Hz, 2 channels, dbl, 6144 kb/s"))).toEqual(["-c:a", "pcm_f32le"]);
  });
  it("converts a 24-bit FLAC original to a 24-bit WAV", async () => {
    const calls: string[][] = [];
    const run: Run = async (_cmd, args) => {
      calls.push(args);
      return args.includes("-hide_banner") ? { ok: false, stdout: "", stderr: stream("flac, 96000 Hz, stereo, s32 (24 bit)"), error: "exit 1" } : { ok: true, stdout: "", stderr: "", error: "" };
    };
    const flac: DigRecord = { ...archive, source: "freesound", audioUrl: "https://cdn.freesound.org/x.flac" };
    const { deps } = fakeDeps({ ffmpeg: "/ff", run });
    await expect(downloadRecord(flac, "/tmp/cd", deps)).resolves.toBe("/tmp/cd/Bessie Smith - St. Louis Blues.wav");
    expect(calls.at(-1)).toEqual(["-y", "-loglevel", "error", "-i", "/tmp/cd/Bessie Smith - St. Louis Blues.flac", "-c:a", "pcm_s24le", "/tmp/cd/Bessie Smith - St. Louis Blues.wav"]);
  });
});

describe("download errors in plain words", () => {
  const failing = (status: number) => fakeDeps({ fetch: async () => ({ ok: false, status, arrayBuffer: async () => new ArrayBuffer(0) }) }).deps;
  it("says a server error is a server that isn't answering", async () => {
    await expect(downloadRecord(archive, "/tmp/cd", failing(502))).rejects.toThrow("archive.org isn't answering right now. Try again in a minute.");
  });
  it("says a file that is gone is gone", async () => {
    await expect(downloadRecord({ ...archive, source: "wikimedia" }, "/tmp/cd", failing(404))).rejects.toThrow("Wikimedia Commons doesn't have this file any more. Dig another record.");
  });
  it("says a refused download was refused", async () => {
    await expect(downloadRecord({ ...archive, source: "europeana" }, "/tmp/cd", failing(403))).rejects.toThrow("Europeana won't let Crate Dig download this file. Dig another record.");
  });
  it("says a network failure is a connection problem", async () => {
    const { deps } = fakeDeps({ fetch: async () => Promise.reject(new TypeError("fetch failed")) });
    await expect(downloadRecord(archive, "/tmp/cd", deps)).rejects.toThrow("Can't reach archive.org. Check your connection and try again.");
  });
});

describe("download progress", () => {
  it("reports the percentage from Content-Length, then the conversion", async () => {
    const seen: unknown[] = [];
    const run: Run = async (_cmd, args) => ({ ok: args.length > 3, stdout: "", stderr: "Duration: 00:03:00.00", error: "" });
    const { deps } = fakeDeps({
      ffmpeg: "/ff",
      run,
      onProgress: (p) => seen.push(p),
      fetch: async () => ({ ok: true, status: 200, headers: { get: (n) => (n === "content-length" ? "200" : null) }, arrayBuffer: async () => new ArrayBuffer(0) }),
      save: async (_path, _res, _signal, onData) => {
        onData(50);
        onData(150);
      },
    });
    await downloadRecord(archive, "/tmp/cd", deps);
    expect(seen).toEqual([{ stage: "download", percent: 25 }, { stage: "download", percent: 100 }, { stage: "convert" }]);
  });

  it("updates the dialog with whole percentages, at most every 200 ms, and never throws", () => {
    let now = 0;
    const updates: [string, number | undefined][] = [];
    const report = progressReporter(async (text, percent) => {
      updates.push([text, percent]);
      throw new Error("closed");
    }, "Eeph", () => now);
    report({ stage: "download", percent: 1.2 });
    now = 100;
    report({ stage: "download", percent: 9 });
    now = 250;
    report({ stage: "download", percent: 12.9 });
    report({ stage: "convert" });
    report({ stage: "place" });
    expect(updates).toEqual([['Getting "Eeph"…', 1], ['Getting "Eeph"…', 12], ['Converting "Eeph"…', 100], ['Placing "Eeph"…', 100]]);
  });
});
