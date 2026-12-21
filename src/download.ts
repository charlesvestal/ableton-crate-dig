import { createWriteStream } from "node:fs";
import { mkdir as fsMkdir, mkdtemp, rename as fsRename, rm as fsRm } from "node:fs/promises";
import { join as nodeJoin } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { downloadErrorMessage, networkErrorMessage, stalledMessage } from "./errors.js";
import { metadataArgs } from "./metadata.js";
import type { DigRecord } from "./model.js";
import { freesoundOriginalUrl, originalExtension } from "./sources/freesound.js";
import { bearerHeaders } from "./sources/freesound-auth.js";
import { cancelledError, downloadYouTube, execRun, isCancelled, platformTools, throwIfCancelled, type Run } from "./ytdlp.js";

const MAX_NAME = 120;

/** Names Windows reserves for devices, alone or before a dot ("NUL.mp3" is NUL too). */
const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?=$|\.)/i;

/**
 * "Artist - Title", safe as a file name on macOS and Windows: no path or shell-special
 * characters, no leading dot, no trailing dots or spaces (Windows strips them), "-"
 * after a name Windows reserves (CON, NUL, COM1 and so on), at most 120 characters.
 */
export function fileBaseName(record: DigRecord): string {
  const joined = [record.artist, record.title].map((part) => part.trim()).filter(Boolean).join(" - ");
  const name = joined
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+/, "")
    .slice(0, MAX_NAME)
    .replace(/[.\s]+$/, "")
    .replace(RESERVED, "$1-");
  return name || "Record";
}

/** File extensions we keep from an audio URL's path, and those we rename (".oga" is Ogg audio). */
const URL_EXTENSIONS = [".mp3", ".ogg", ".wav", ".flac", ".aif", ".aiff", ".m4a", ".opus", ".webm"];
const URL_RENAMES: Record<string, string> = { ".oga": ".ogg" };
const TYPE_EXTENSIONS: Record<string, string> = {
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/webm": ".webm",
  "audio/opus": ".opus",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/ogg": ".ogg",
  "application/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/vnd.wave": ".wav",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "audio/aiff": ".aif",
  "audio/x-aiff": ".aif",
};

/** The extension from the URL's path, else from the content type, else ".mp3". */
export function audioExtension(url: string, contentType: string | null | undefined): string {
  const path = url.split(/[?#]/, 1)[0];
  const fromPath = /\.[a-z0-9]+$/i.exec(path)?.[0].toLowerCase();
  if (fromPath && URL_EXTENSIONS.includes(fromPath)) return fromPath;
  if (fromPath && URL_RENAMES[fromPath]) return URL_RENAMES[fromPath];
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return TYPE_EXTENSIONS[type] ?? ".mp3";
}

const SOURCE_NAMES: Record<DigRecord["source"], string> = {
  archive: "archive.org",
  europeana: "Europeana",
  discogs: "Discogs",
  freesound: "Freesound",
  wikimedia: "Wikimedia Commons",
};

/** Formats Live can't open, by extension, and their names: they are always converted to WAV. */
const NEEDS_CONVERSION: Record<string, string> = { ".opus": "Opus", ".webm": "WebM" };

/** What a download needs from a fetch response. */
export interface DownloadResponse {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  body?: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** What a download is doing: "download", with the percentage when it's known, or "convert". */
export type DownloadProgress = { stage: "download"; percent?: number } | { stage: "convert" };

export interface DownloadDeps {
  fetch: (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<DownloadResponse>;
  /**
   * Writes a response's body to `path` as it arrives, calling `onData` with each piece's size.
   * Stops when `signal` fires.
   */
  save: (path: string, res: DownloadResponse, signal: AbortSignal, onData: (bytes: number) => void) => Promise<void>;
  mkdir: (path: string) => Promise<void>;
  /** Makes a new, empty folder in `parent` for one record's download; defaults to fs.mkdtemp. */
  makeFolder?: (parent: string) => Promise<string>;
  /** Deletes a folder and everything in it; defaults to fs.rm, recursive. */
  removeFolder?: (path: string) => Promise<void>;
  /** Cancel in the progress dialog: stops fetches, yt-dlp and ffmpeg. */
  signal?: AbortSignal;
  /** Called as the download goes on. */
  onProgress?: (progress: DownloadProgress) => void;
  /** How long a download may go without receiving anything before it is stopped. */
  stallMs?: number;
  /** yt-dlp's path, or null if it was not found. */
  ytDlp: string | null;
  /** ffmpeg's path, or null: with it, downloads under 10 minutes are turned into WAV files. */
  ffmpeg?: string | null;
  /**
   * ffmpeg's path for files Live can't open (Opus, WebM), even with Save as WAV off.
   * Defaults to `ffmpeg`.
   */
  convertFfmpeg?: string | null;
  run?: Run;
  /**
   * Write the record's source into the file's tags (title, artist, year, label, page,
   * licence) with ffmpeg, when there is one. Tagging never stops a download.
   */
  tag?: boolean;
  /** Moves a file over another; defaults to fs.rename. */
  rename?: (from: string, to: string) => Promise<void>;
  /** Deletes a file if it is there; defaults to fs.rm with force. */
  remove?: (path: string) => Promise<void>;
  /** Where tagging failures go. */
  log?: (message: string) => void;
  /** Node's platform name ("darwin", "win32"), for paths and messages; defaults to this computer's. */
  platform?: string;
  /**
   * The Freesound login's access token, when logged in with Download original files on:
   * Freesound records then download the original file instead of the preview.
   */
  freesoundToken?: string | null;
}

/**
 * The real file system and network, with the given yt-dlp path. `ffmpeg` makes WAV files
 * (Save as WAV); `convertFfmpeg` converts formats Live can't open.
 */
export function realDownloadDeps(ytDlp: string | null, ffmpeg: string | null = null, convertFfmpeg: string | null = ffmpeg): DownloadDeps {
  return {
    // fetch follows Freesound's redirect to the file, and drops the Authorization header if it goes to another host.
    fetch: (url, init) => fetch(url, init),
    save: saveBody,
    mkdir: async (path) => void (await fsMkdir(path, { recursive: true })),
    makeFolder: (parent) => mkdtemp(nodeJoin(parent, "rec-")),
    removeFolder: (path) => fsRm(path, { recursive: true, force: true, maxRetries: 2 }),
    ytDlp,
    ffmpeg,
    convertFfmpeg,
    run: execRun,
    tag: true,
  };
}

/** Writes a response's body to `path` as it arrives (never the whole file in memory). */
async function saveBody(path: string, res: DownloadResponse, signal: AbortSignal, onData: (bytes: number) => void): Promise<void> {
  if (!res.body) throw new Error("The server sent no file.");
  const counter = new Transform({
    transform(chunk, _encoding, done) {
      onData((chunk as Uint8Array).length);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), counter, createWriteStream(path), { signal });
}

/** A downloaded file, its duration in seconds (null when it couldn't be read), and the folder it is in. */
export interface Downloaded {
  path: string;
  seconds: number | null;
  /** Whether the record's source was written into the file's tags. */
  tagged: boolean;
  /** The record's own download folder: remove it (removeDownload) once the file is imported. */
  folder: string;
}

/** Downloads a record's audio into a new folder in `parent` and returns the file path. */
export async function downloadRecord(record: DigRecord, parent: string, deps: DownloadDeps): Promise<string> {
  return (await inOwnFolder(record, parent, deps, false)).path;
}

/**
 * Downloads a record's audio into a new folder of its own in `parent`, so two records with
 * the same name never share a file, and returns the file, its duration (read with either
 * ffmpeg; null without one) and the folder. On an error or Cancel, the folder is removed.
 */
export function downloadRecordInfo(record: DigRecord, parent: string, deps: DownloadDeps): Promise<Downloaded> {
  return inOwnFolder(record, parent, deps, true);
}

/** Downloads into a new folder in `parent`, removed again on an error or Cancel; with `readSeconds`, reads the duration if it wasn't read on the way. */
async function inOwnFolder(record: DigRecord, parent: string, deps: DownloadDeps, readSeconds: boolean): Promise<Downloaded> {
  throwIfCancelled(deps.signal);
  await deps.mkdir(parent);
  const folder = await (deps.makeFolder ?? ((p: string) => mkdtemp(nodeJoin(p, "rec-"))))(parent);
  try {
    const { path, seconds, tagged } = await download(record, folder, deps);
    throwIfCancelled(deps.signal);
    if (seconds !== undefined) return { path, seconds, tagged, folder };
    const ffmpeg = deps.ffmpeg ?? deps.convertFfmpeg ?? null;
    const probe = ffmpeg && readSeconds ? await runProbe(path, ffmpeg, deps) : null;
    throwIfCancelled(deps.signal);
    return { path, seconds: probe === null ? null : parseDuration(probe), tagged, folder };
  } catch (error) {
    await removeDownload(folder, deps);
    throw deps.signal?.aborted ? cancelledError() : error;
  }
}

/**
 * Deletes a record's download folder, with whatever is in it (a converted file's original,
 * a yt-dlp .part file). Never throws: a file left behind must not fail an import.
 */
export async function removeDownload(folder: string, deps: Pick<DownloadDeps, "removeFolder" | "log"> = {}): Promise<void> {
  try {
    await (deps.removeFolder ?? ((p: string) => fsRm(p, { recursive: true, force: true, maxRetries: 2 })))(folder);
  } catch (error) {
    (deps.log ?? (() => {}))(`[crate-dig] couldn't remove ${folder}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** A file on the way, its duration if it was read (undefined if it wasn't), and whether it is tagged yet. */
type Fetched = { path: string; seconds?: number | null; tagged?: boolean };

/** The file, its duration if it was read on the way, and whether it was tagged. */
async function download(record: DigRecord, folder: string, deps: DownloadDeps): Promise<Fetched & { tagged: boolean }> {
  const file = await fetchAudio(record, folder, deps);
  throwIfCancelled(deps.signal);
  if (file.tagged || !deps.tag) return { ...file, tagged: Boolean(file.tagged) };
  return { ...file, tagged: await tagInPlace(file.path, record, deps) };
}

/** The ffmpeg that tags files: either one. */
function tagFfmpeg(deps: DownloadDeps): string | null {
  return deps.convertFfmpeg ?? deps.ffmpeg ?? null;
}

/**
 * Writes the record's tags into `path` with a stream copy (no re-encoding) to a temp file
 * next to it, then renames that over it. On any failure, removes the temp file, logs, and
 * leaves the file untagged. Returns whether it tagged it.
 */
async function tagInPlace(path: string, record: DigRecord, deps: DownloadDeps): Promise<boolean> {
  const ffmpeg = tagFfmpeg(deps);
  if (!ffmpeg) return false;
  const temp = path.replace(/(\.[^./\\]+)?$/, (ext) => `.tagging${ext}`);
  const remove = deps.remove ?? ((p: string) => fsRm(p, { force: true }));
  const log = deps.log ?? (() => {});
  try {
    // Audio streams only: a cover image some formats can't hold would make the copy fail.
    const args = ["-y", "-loglevel", "error", "-i", path, "-map", "0:a", "-c", "copy", "-map_metadata", "0", ...metadataArgs(record), temp];
    const result = await (deps.run ?? execRun)(ffmpeg, args, 120_000, deps.signal);
    throwIfCancelled(deps.signal);
    if (!result.ok) throw new Error(result.stderr.trim().split("\n").pop() || result.error);
    await (deps.rename ?? fsRename)(temp, path);
    return true;
  } catch (error) {
    await remove(temp).catch(() => undefined);
    if (isCancelled(error)) throw error;
    log(`[crate-dig] couldn't tag ${path}, importing it untagged: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/** Where a record's audio comes from: a URL, its headers, and the extension when the URL doesn't give it. */
export interface DownloadSource {
  url: string;
  headers?: Record<string, string>;
  extension?: string;
  /** A Freesound original (downloaded with the login), rather than the preview or a public file. */
  original: boolean;
}

/**
 * The file to download for a record that isn't from Discogs. A Freesound record, with a
 * login token and a file type Crate Dig knows, comes from its original file; anything else
 * from its audio URL.
 */
export function downloadSource(record: DigRecord, freesoundToken: string | null | undefined): DownloadSource {
  const extension = record.source === "freesound" && freesoundToken ? originalExtension(record.fileType) : null;
  if (extension && freesoundToken) {
    return { url: freesoundOriginalUrl(record.id), headers: bearerHeaders(freesoundToken), extension, original: true };
  }
  return { url: record.audioUrl ?? "", original: false };
}

/** Statuses on which a Freesound original falls back to the preview: the login or the file isn't there. */
const ORIGINAL_FALLBACK = [401, 403, 404];

/** How long a download may go without receiving anything (headers or data) before it stops. */
export const STALL_MS = 30_000;

/**
 * Fetches `url` and writes its body to `path`, stopping when `deps.signal` fires (Cancel:
 * an AbortError) or when nothing arrives for `deps.stallMs` (an error that says so).
 */
async function fetchTo(
  url: string,
  headers: Record<string, string> | undefined,
  name: string,
  deps: DownloadDeps,
  write: (res: DownloadResponse, signal: AbortSignal, onData: (bytes: number) => void) => Promise<string>,
): Promise<{ res: DownloadResponse; path: string | null }> {
  const stall = new AbortController();
  const ms = deps.stallMs ?? STALL_MS;
  let timer = setTimeout(() => stall.abort(), ms);
  let total = 0;
  let received = 0;
  const poke = (bytes = 0) => {
    clearTimeout(timer);
    timer = setTimeout(() => stall.abort(), ms);
    received += bytes;
    if (bytes > 0 && total > 0) deps.onProgress?.({ stage: "download", percent: Math.min(100, (received / total) * 100) });
  };
  const signal = deps.signal ? AbortSignal.any([deps.signal, stall.signal]) : stall.signal;
  try {
    let res: DownloadResponse;
    try {
      res = await deps.fetch(url, { ...(headers ? { headers } : {}), signal });
    } catch (error) {
      throwIfCancelled(deps.signal);
      if (stall.signal.aborted) throw new Error(stalledMessage(name));
      throw new Error(networkErrorMessage(name), { cause: error });
    }
    throwIfCancelled(deps.signal);
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { res, path: null };
    }
    total = Number(res.headers?.get("content-length")) || 0;
    poke();
    try {
      return { res, path: await write(res, signal, poke) };
    } catch (error) {
      throwIfCancelled(deps.signal);
      if (stall.signal.aborted) throw new Error(stalledMessage(name));
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads the audio, converting it to WAV when it should, with the tags when `deps.tag`. */
async function fetchAudio(record: DigRecord, folder: string, deps: DownloadDeps): Promise<Fetched> {
  const tags = deps.tag ? metadataArgs(record) : [];
  const base = fileBaseName(record);
  const platform = deps.platform ?? process.platform;
  const { join } = platformTools(platform).path;
  if (record.source !== "discogs") {
    const name = SOURCE_NAMES[record.source];
    if (!record.audioUrl) throw new Error(`${name}: the record has no audio file`);
    const converter = deps.convertFfmpeg ?? deps.ffmpeg ?? null;
    let source = downloadSource(record, deps.freesoundToken);
    /** Checks the response and writes the file; its path. */
    const write = async (res: DownloadResponse, signal: AbortSignal, onData: (bytes: number) => void): Promise<string> => {
      const type = res.headers?.get("content-type") ?? null;
      if (type && /^text\/html\b/i.test(type)) throw new Error(`${name}: the link gave a web page, not audio`);
      const extension = source.extension ?? audioExtension(source.url, type);
      const format = NEEDS_CONVERSION[extension];
      if (format && !converter) {
        const install = platform === "win32" ? "winget install Gyan.FFmpeg (then restart Live)" : "brew install ffmpeg";
        throw new Error(`Live can't open this ${format} file. Install ffmpeg to convert it: ${install}`);
      }
      const path = join(folder, `${base}${extension}`);
      await deps.save(path, res, signal, onData);
      return path;
    };
    let got = await fetchTo(source.url, source.headers, name, deps, write);
    if (source.original && ORIGINAL_FALLBACK.includes(got.res.status)) {
      (deps.log ?? (() => {}))(`[crate-dig] Freesound original gave HTTP ${got.res.status}, downloading the preview instead`);
      source = downloadSource(record, null);
      got = await fetchTo(source.url, undefined, name, deps, write);
    }
    if (!got.path) throw new Error(downloadErrorMessage(name, got.res.status));
    const path = got.path;
    throwIfCancelled(deps.signal);
    const format = NEEDS_CONVERSION[/\.[^./\\]+$/.exec(path)?.[0] ?? ""];
    if (format) {
      const wav = await convertToWav(path, converter!, deps, tags, []);
      if (!wav) throw new Error(`Couldn't convert this ${format} file for Live.`);
      return { path: wav, tagged: tags.length > 0 };
    }
    return toWav(path, deps, tags);
  }
  if (!record.youtubeId) throw new Error("Discogs: the record has no YouTube video");
  if (!deps.ytDlp) {
    const install = platform === "win32" ? "winget install yt-dlp.yt-dlp (then restart Live)" : "brew install yt-dlp";
    throw new Error(`yt-dlp not found. Install it with: ${install}`);
  }
  const path = await downloadYouTube(deps.ytDlp, record.youtubeId, folder, base, deps.run ?? execRun, undefined, platform, deps.signal, deps.onProgress && ((percent) => deps.onProgress?.({ stage: "download", percent })));
  return toWav(path, deps, tags);
}

/** Recordings this long or longer stay MP3 or M4A: as WAV they would take about 10 MB a minute in the project. */
export const WAV_MAX_SECONDS = 600;

/**
 * The duration in seconds from ffmpeg's "Duration: HH:MM:SS.xx" line, or null if there is
 * none or it says N/A.
 */
export function parseDuration(text: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * Converts the file to WAV next to it when ffmpeg is there and the recording is under 10
 * minutes: Live loads a WAV about twice as fast as an MP3 or M4A, since it skips decoding.
 * A longer recording stays as it is, to keep projects smaller. If the duration can't be
 * read, it is converted. Keeps the original if the conversion fails. `tags` (ffmpeg
 * -metadata arguments) go into the WAV in the same run. A file of more than 16 bits
 * becomes a 24-bit (or 32-bit float) WAV, so nothing is lost.
 */
async function toWav(path: string, deps: DownloadDeps, tags: string[] = []): Promise<Fetched> {
  // WAV and AIFF are already uncompressed: Live loads them as fast as a WAV.
  if (!deps.ffmpeg || /\.(wav|aiff?)$/i.test(path)) return { path };
  const probe = await runProbe(path, deps.ffmpeg, deps);
  throwIfCancelled(deps.signal);
  const seconds = parseDuration(probe);
  if (seconds !== null && seconds >= WAV_MAX_SECONDS) return { path, seconds };
  const wav = await convertToWav(path, deps.ffmpeg, deps, tags, wavCodecArgs(probe));
  return wav ? { path: wav, seconds, tagged: tags.length > 0 } : { path, seconds };
}

/** ffmpeg's description of the file (its stderr), from which the duration and sample format are read. */
async function runProbe(path: string, ffmpeg: string, deps: DownloadDeps): Promise<string> {
  // With no output file, ffmpeg exits with an error, but first prints the input's details.
  const probe = await (deps.run ?? execRun)(ffmpeg, ["-hide_banner", "-i", path], 30_000, deps.signal);
  throwIfCancelled(deps.signal);
  return probe.stderr;
}

/** Codecs that throw bits away: decoded, they say "fltp", but 16 bits keep everything they have. */
const LOSSY = /^(mp3|mp2|aac|vorbis|opus|wmav\d|ac3|eac3|amr)/i;

/**
 * The WAV codec for a file, from ffmpeg's "Stream #0:0: Audio: flac, 96000 Hz, stereo,
 * s32 (24 bit)" line: pcm_s24le for integer audio of more than 16 bits, pcm_f32le for
 * floating-point audio (pcm_f32le, pcm_f64), and nothing (ffmpeg's 16-bit default) for
 * 16-bit and lossy files, or when it can't tell.
 */
export function wavCodecArgs(probe: string): string[] {
  const m = /Stream #\S+.*?: Audio: ([^,\s]+)[^,]*,(?:[^,]*,){2}\s*([a-z0-9]+)(?:\s*\((\d+) bit\))?/.exec(probe);
  if (!m) return [];
  const [, codec, format, bits] = m;
  if (LOSSY.test(codec)) return [];
  if (/^(flt|dbl)p?$/.test(format)) return ["-c:a", "pcm_f32le"];
  const depth = bits ? Number(bits) : /^s32p?$/.test(format) ? 32 : /^s64p?$/.test(format) ? 64 : 16;
  return depth > 16 ? ["-c:a", "pcm_s24le"] : [];
}

/**
 * Converts the file to WAV next to it, with `tags` (-metadata arguments: WAV keeps them in
 * a LIST/INFO chunk) and `codec` (see wavCodecArgs); the WAV's path, or null if ffmpeg failed.
 */
async function convertToWav(path: string, ffmpeg: string, deps: DownloadDeps, tags: string[], codec: string[]): Promise<string | null> {
  deps.onProgress?.({ stage: "convert" });
  const wav = path.replace(/\.[^./\\]+$/, ".wav");
  const result = await (deps.run ?? execRun)(ffmpeg, ["-y", "-loglevel", "error", "-i", path, ...codec, ...tags, wav], 120_000, deps.signal);
  throwIfCancelled(deps.signal);
  return result.ok ? wav : null;
}

/** The least time between two updates of the progress dialog. */
const PROGRESS_EVERY_MS = 200;

/**
 * Turns download progress into updates of Live's progress dialog: whole percentages, at most
 * one every 200 ms, and a line saying what it is doing. A failed update is ignored.
 */
export function progressReporter(
  update: (text: string, percent?: number) => Promise<void>,
  title: string,
  now: () => number = Date.now,
): (progress: DownloadProgress | { stage: "place" }) => void {
  let last = "";
  let at = -Infinity;
  return (progress) => {
    const percent = progress.stage === "download" ? (progress.percent === undefined ? undefined : Math.floor(progress.percent)) : 100;
    const doing = progress.stage === "download" ? "Getting" : progress.stage === "convert" ? "Converting" : "Placing";
    const key = `${doing} ${percent}`;
    if (key === last || (progress.stage === "download" && percent !== 100 && now() - at < PROGRESS_EVERY_MS)) return;
    last = key;
    at = now();
    void Promise.resolve(update(`${doing} "${title}"…`, percent)).catch(() => undefined);
  };
}
