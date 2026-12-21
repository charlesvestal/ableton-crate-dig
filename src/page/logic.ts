/** Pure helpers for the dialog page, kept out of page.ts so they can be tested without a DOM. */

import {
  HISTORY_LIMIT,
  NOTE_MAX,
  SAVED_LIMIT,
  type CrateSource,
  type DialogResult,
  type DigRecord,
  type FreesoundAuth,
  type Mode,
  type Platform,
  type SavedRecord,
  type Settings,
  type UsedRecord,
  USED_LIMIT,
  type Fetch,
} from "../model.js";
import { normalizeSettings } from "../protocol.js";
import { MODE_NAMES, MODE_SOURCES, recordSource, SOURCE_LABELS, takesPart } from "../sources/combined.js";
import { archiveCrate } from "../sources/filters.js";
import { licenseName } from "../sources/license.js";
import type { DigStep } from "../shuffle.js";

export { NOTE_MAX };

export function sameRecord(a: DigRecord, b: DigRecord): boolean {
  return a.source === b.source && a.id === b.id;
}

/** `record` first, then the rest of `history` without it, at most HISTORY_LIMIT. */
export function pushHistory(history: readonly DigRecord[], record: DigRecord): DigRecord[] {
  return [record, ...history.filter((r) => !sameRecord(r, record))].slice(0, HISTORY_LIMIT);
}

/** The record heard before `current` (the next one in the most-recent-first history), or null. */
export function previousRecord(history: readonly DigRecord[], current: DigRecord | null): DigRecord | null {
  if (!current) return null;
  const index = history.findIndex((r) => sameRecord(r, current));
  return index >= 0 ? (history[index + 1] ?? null) : null;
}

/** Part of a setup step: plain text, a link, or a command to type. */
export type StepPart = string | { text: string; url: string } | { code: string };

export type GuideId = "discogs-token" | "europeana-key" | "freesound-login" | "freesound-key" | "ytdlp";

/** How to get one thing a source needs. "{here}" in a step is where the key goes. */
export interface Guide {
  id: GuideId;
  title: string;
  steps: StepPart[][];
}

/** The guides on a Mac. */
export const GUIDES: Readonly<Record<GuideId, Guide>> = {
  "discogs-token": {
    id: "discogs-token",
    title: "A Discogs token",
    steps: [
      ["Sign in or create a free account at ", { text: "discogs.com", url: "https://www.discogs.com/" }, "."],
      ["Open ", { text: "Settings → Developers", url: "https://www.discogs.com/settings/developers" }, "."],
      ["Click \u201cGenerate new token\u201d."],
      ["Copy it and paste it {here}."],
    ],
  },
  "europeana-key": {
    id: "europeana-key",
    title: "A Europeana API key",
    steps: [
      ["Go to ", { text: "pro.europeana.eu/pages/get-api", url: "https://pro.europeana.eu/pages/get-api" }, "."],
      ["Fill in the short form; the key is emailed to you right away."],
      ["Paste the key {here}."],
    ],
  },
  "freesound-login": {
    id: "freesound-login",
    title: "A Freesound login",
    steps: [["In Settings, under Freesound, click \u201cLog in with Freesound\u201d."]],
  },
  "freesound-key": {
    id: "freesound-key",
    title: "Or a Freesound API key",
    steps: [
      ["Sign in or create a free account at ", { text: "freesound.org", url: "https://freesound.org/" }, "."],
      ["Go to ", { text: "freesound.org/apiv2/apply", url: "https://freesound.org/apiv2/apply" }, "."],
      ["Create an API credential (any name and description)."],
      ["Copy the \u201cClient secret/Api key\u201d and paste it {here}."],
    ],
  },
  ytdlp: {
    id: "ytdlp",
    title: "yt-dlp",
    steps: [
      [
        "Install it with ",
        { text: "Homebrew", url: "https://brew.sh/" },
        ": ",
        { code: "brew install yt-dlp" },
        " (and ",
        { code: "brew install deno ffmpeg" },
        " for best results).",
      ],
      ["Then close and reopen Crate Dig."],
    ],
  },
};

export const WINGET_DOCS = "https://learn.microsoft.com/windows/package-manager/winget/";

/**
 * The guides on Windows: yt-dlp comes from winget. A program installed while Live is
 * open isn't on Live's PATH until Live restarts.
 */
const WINDOWS_GUIDES: Readonly<Record<GuideId, Guide>> = {
  ...GUIDES,
  ytdlp: {
    id: "ytdlp",
    title: "yt-dlp",
    steps: [
      [
        "In a terminal (PowerShell or Windows Terminal), install it with ",
        { text: "winget", url: WINGET_DOCS },
        ": ",
        { code: "winget install yt-dlp.yt-dlp" },
        " (and ",
        { code: "winget install Gyan.FFmpeg" },
        " and ",
        { code: "winget install DenoLand.Deno" },
        " for best results).",
      ],
      ["Then restart Live, so it sees the new programs."],
    ],
  },
};

/** The guides for the computer Live runs on. */
export function guidesFor(platform: Platform): Readonly<Record<GuideId, Guide>> {
  return platform === "windows" ? WINDOWS_GUIDES : GUIDES;
}

/** Every URL the guides link to, on any platform, for checks. */
export function guideUrls(): string[] {
  return [...Object.values(GUIDES), ...Object.values(WINDOWS_GUIDES)].flatMap((g) =>
    g.steps.flat().flatMap((part) => (typeof part === "object" && "url" in part ? [part.url] : [])),
  );
}

/** The Save as WAV hint when ffmpeg is missing. */
export function ffmpegHint(platform: Platform): string {
  return platform === "windows"
    ? "Needs ffmpeg: in a terminal, winget install Gyan.FFmpeg, then restart Live."
    : "Needs ffmpeg: in Terminal, brew install ffmpeg, then reopen Crate Dig.";
}

/** The toast after a link's address is copied. */
export const COPIED_TOAST = "Link copied";

/** A URL to show as text: no scheme, no "www.", no trailing slash. */
export function linkAddress(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/**
 * A guide link as plain words, then a copy chip with the short address. The words are ""
 * when they already are the address, so it isn't shown twice.
 */
export function guideLinkParts(text: string, url: string): { words: string; address: string } {
  const address = linkAddress(url);
  return { words: address === text ? "" : text, address };
}

/** The toast when the page couldn't copy a link and selected its address instead. */
export function copyHint(platform: Platform): string {
  return `Couldn't copy: press ${platform === "windows" ? "Ctrl+C" : "⌘C"}`;
}

/** What a source still needs before it can dig, as guides; empty when it is ready. */
export function setupSteps(source: CrateSource, settings: Settings, ytDlpFound: boolean, platform: Platform = "mac"): Guide[] {
  const all = guidesFor(platform);
  const guides: Guide[] = [];
  switch (source) {
    case "europeana":
    case "europeanasounds":
      if (!settings.europeanaKey.trim()) guides.push(all["europeana-key"]);
      break;
    case "discogs":
      if (!settings.discogsToken.trim()) guides.push(all["discogs-token"]);
      if (!ytDlpFound) guides.push(all.ytdlp);
      break;
    case "freesound":
      if (!settings.freesoundAuth && !settings.freesoundKey.trim()) guides.push(all["freesound-login"], all["freesound-key"]);
      break;
    default:
      break;
  }
  return guides;
}

/** The sources of `mode` that are on and set up. */
export function availableSources(mode: Mode, settings: Settings, ytDlpFound: boolean): CrateSource[] {
  return MODE_SOURCES[mode].filter((s) => settings.sources[s] && setupSteps(s, settings, ytDlpFound).length === 0);
}

/**
 * When no source of `mode` is on and set up: each source that is on but needs setup, with
 * its guides. Empty when every source of the mode is off.
 */
export function blockedSetup(mode: Mode, settings: Settings, ytDlpFound: boolean, platform: Platform = "mac"): { source: CrateSource; guides: Guide[] }[] {
  return MODE_SOURCES[mode]
    .filter((s) => settings.sources[s])
    .map((source) => ({ source, guides: setupSteps(source, settings, ytDlpFound, platform) }))
    .filter((entry) => entry.guides.length > 0);
}

/**
 * A short note when some sources are on and would take part in this dig but aren't set up;
 * "" when there are none. It names no provider: setting one up is the user's choice.
 */
export function setupNote(settings: Settings, ytDlpFound: boolean): string {
  const missing = MODE_SOURCES[settings.mode].some(
    (s) => settings.sources[s] && takesPart(s, settings) && setupSteps(s, settings, ytDlpFound).length > 0,
  );
  return missing ? "Enable additional sources in Settings." : "";
}

/**
 * One short line per source of `mode` that is on but needs setup, for the setup panel:
 * "Freesound: log in or add a key". The steps themselves are in Settings.
 */
export function setupLines(mode: Mode, settings: Settings, ytDlpFound: boolean): string[] {
  return MODE_SOURCES[mode]
    .filter((s) => settings.sources[s] && setupSteps(s, settings, ytDlpFound).length > 0)
    .map((source) => {
      const name = SOURCE_LABELS[source];
      if (source === "freesound") return `${name}: log in or add a key`;
      if (source === "discogs") {
        const token = !settings.discogsToken.trim();
        return `${name}: ${token && !ytDlpFound ? "add a token and install yt-dlp" : token ? "add a token" : "install yt-dlp"}`;
      }
      return `${name}: add an API key`;
    });
}

export { recordSource };

/**
 * "via Netlabels" for the record card. Discogs records say their audio is a YouTube upload,
 * which may not match the exact pressing: "via Discogs · YouTube".
 */
export function viaLabel(record: DigRecord): string {
  const via = `via ${SOURCE_LABELS[recordSource(record)]}`;
  return record.source === "discogs" ? `${via} · YouTube` : via;
}

/** The status after a dig: "via Discogs · 14,515 matches". */
export function digStatus(source: CrateSource, total: number): string {
  return `via ${SOURCE_LABELS[source]} · ${total.toLocaleString("en-US")} ${total === 1 ? "match" : "matches"}`;
}

/** The mode switch's label for a mode: "Records" or "Sounds". */
export function modeName(mode: Mode): string {
  return MODE_NAMES[mode].name;
}

/** Whether a record is from one of archive.org's 78s crates. Records saved before there were other crates have no crate: they are 78s. */
function is78(record: DigRecord): boolean {
  return record.source === "archive" && (record.collection === undefined || archiveCrate(record.collection).is78);
}

/** "1931 · Victor · 78rpm" for a 78; otherwise year, label and country, skipping empty ones. */
export function recordDetails(record: DigRecord): string {
  return [record.year, record.label, record.country ?? "", is78(record) ? "78rpm" : ""].filter(Boolean).join(" · ");
}

/** The name on the drawn record's label when there is no label image: short enough to fit. */
export function discName(record: DigRecord): string {
  if (record.source === "wikimedia") return "Commons";
  if (record.label.trim()) return record.label;
  if (is78(record)) return "78";
  return record.source === "archive" ? "archive" : "";
}

/** The status when the audio player can't load a record's audio. */
export function previewErrorMessage(record: DigRecord): string {
  // Some Commons formats (Opus, FLAC in some players) don't play in Live's web view, but download fine.
  return record.source === "wikimedia"
    ? "Can't preview this file here; “Use This” still works."
    : "Couldn't load this record's audio. Press play to try again.";
}

/**
 * Whether the file at `url` is really gone (404 or 410). A server error, no connection or a
 * server that won't say counts as not gone: the file may load next time.
 */
export async function isFileMissing(fetch: Fetch, url: string): Promise<boolean> {
  try {
    const { status } = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) });
    return status === 404 || status === 410;
  } catch {
    return false;
  }
}

/** An http(s) URL, or "" for anything else (javascript:, data: and so on). */
export function safeUrl(url: string | undefined): string {
  return url && /^https?:\/\//i.test(url) ? url : "";
}

/** Seconds as "m:ss"; "0:00" for anything that isn't a finite, non-negative number. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The fraction (0 to 1) of a track at `x`, for a track from `left` that is `width` wide. */
export function seekFraction(x: number, left: number, width: number): number {
  if (!(width > 0)) return 0;
  return Math.min(1, Math.max(0, (x - left) / width));
}

/** "Artist – Title" for a history chip. */
export function chipLabel(record: DigRecord): string {
  return [record.artist, record.title].filter(Boolean).join(" – ") || record.id;
}

/** "Title – Artist" for a History chip: the title comes first, since many records share an artist or a station. */
export function historyLabel(record: DigRecord): string {
  return [record.title, record.artist].filter(Boolean).join(" – ") || record.id;
}

/** A record's cover, or "" for none. archive.org's /services/img/ gives a grey music note when an item has no picture: none, then. */
export function coverUrl(record: DigRecord): string {
  const url = safeUrl(record.cover);
  return /^https?:\/\/archive\.org\/services\/img\//i.test(url) ? "" : url;
}

/** `list` with `item` put back at `index`, for Undo; unchanged when `has` finds it there already. */
export function restoreAt<T>(list: readonly T[], item: T, index: number, has: (other: T) => boolean): T[] {
  if (list.some(has)) return [...list];
  return [...list.slice(0, index), item, ...list.slice(index)];
}

/**
 * The dialog result. Settings, history and saved records are copied, and the keys, token
 * and yt-dlp path trimmed. "use" without a record cancels.
 */
export function buildResult(
  action: "use" | "cancel",
  settings: Settings,
  history: readonly DigRecord[],
  record: DigRecord | null,
  saved?: readonly SavedRecord[],
  used?: readonly UsedRecord[],
): DialogResult {
  const copy: Settings = {
    mode: settings.mode,
    records: { ...settings.records },
    sounds: { ...settings.sounds },
    sources: { ...settings.sources },
    discogsToken: settings.discogsToken.trim(),
    europeanaKey: settings.europeanaKey.trim(),
    freesoundKey: settings.freesoundKey.trim(),
    ...(settings.freesoundAuth ? { freesoundAuth: { ...settings.freesoundAuth } } : {}),
    freesoundOriginals: settings.freesoundOriginals,
    ytDlpPath: settings.ytDlpPath.trim(),
    autoplay: settings.autoplay,
    volume: settings.volume,
    wav: settings.wav,
    usedThisProject: settings.usedThisProject,
  };
  const list = history.slice(0, HISTORY_LIMIT).map((r) => ({ ...r }));
  const crate = {
    ...(saved ? { saved: saved.slice(0, SAVED_LIMIT).map((s) => ({ ...s, record: { ...s.record } })) } : {}),
    ...(used ? { used: used.slice(0, USED_LIMIT).map((u) => ({ ...u, record: { ...u.record } })) } : {}),
  };
  if (action === "use" && record) return { action: "use", record: { ...record }, settings: copy, history: list, ...crate };
  return { action: "cancel", settings: copy, history: list, ...crate };
}

/**
 * Where keyboard focus is, as far as shortcuts care: "text" is a filter's text field
 * (Additional terms), "setting" a field in the Settings panel, "field" another text field
 * on the page (a record's note, the Saved filter).
 */
export type FocusKind = "text" | "setting" | "field" | "select" | "slider" | "row" | "button" | "other";

export type KeyAction = "cancel" | "shuffle" | "use" | "play" | "restart" | "save" | "crate";

/**
 * The shortcut for a key. Escape cancels anywhere. Space digs unless focus is in a field,
 * a menu, the player's slider or a My Crate row; on a button too, since a button keeps
 * focus after a click. Enter in a filter's text field digs when Dig! is enabled;
 * elsewhere it uses the record when allowed, unless focus is in a field, on a menu or on a
 * button (Enter presses a focused button). Enter in a Settings or page field does nothing.
 * P plays or pauses, R restarts, S saves to Saved and M opens My Crate, unless focus is
 * in a field (a menu jumps to options by letter).
 */
export function keyAction(key: string, focus: FocusKind, useEnabled: boolean, digEnabled = true): KeyAction | null {
  if (key === "Escape") return "cancel";
  const inField = focus === "text" || focus === "setting" || focus === "field" || focus === "select";
  if (!inField && (key === "p" || key === "P")) return "play";
  if (!inField && (key === "r" || key === "R")) return "restart";
  if (!inField && (key === "s" || key === "S")) return "save";
  if (!inField && (key === "m" || key === "M")) return "crate";
  if (key === " " && (focus === "other" || focus === "button")) return "shuffle";
  if (key === "Enter" && focus === "text") return digEnabled ? "shuffle" : null;
  if (key === "Enter" && useEnabled && focus === "other") return "use";
  return null;
}

/** "Logged in as tom", or without a name when Freesound didn't give one. */
export function freesoundLoginText(auth: FreesoundAuth): string {
  return auth.username ? `Logged in as ${auth.username}` : "Logged in to Freesound";
}

/** Settings from /state, with defaults for anything missing; old settings load as in the extension. */
export function loadedSettings(value: unknown): Settings {
  return normalizeSettings(value);
}

/** The mode and its filters as a string: digs with the same crate key draw from the same records. */
export function crateKey(settings: Settings): string {
  return JSON.stringify([settings.mode, settings.mode === "records" ? settings.records : settings.sounds]);
}

/**
 * The crate key plus the sources that can dig and their keys: a record dug ahead is shown
 * only for the same dig key.
 */
export function digKey(settings: Settings, available: readonly CrateSource[]): string {
  const keys = {
    discogs: available.includes("discogs") ? settings.discogsToken.trim() : "",
    europeana: available.includes("europeana") || available.includes("europeanasounds") ? settings.europeanaKey.trim() : "",
    // A refresh changes the tokens but not who is logged in, so it keeps a record dug ahead.
    freesound: !available.includes("freesound") ? "" : settings.freesoundAuth ? `login:${settings.freesoundAuth.username}` : settings.freesoundKey.trim(),
  };
  return JSON.stringify([crateKey(settings), [...available], keys]);
}

/** Whether a record dug ahead for `madeFor` (a dig key) can be shown now, with dig key `key`. */
export function digAheadFits(madeFor: string | null, key: string): boolean {
  return madeFor !== null && madeFor === key;
}

/**
 * Whether to start digging ahead: once /state has loaded, while the dialog is open, Dig!
 * isn't digging and the crate isn't waiting on setup, and when no dig ahead for the same
 * dig key is pending.
 */
export function shouldDigAhead(state: {
  loaded: boolean;
  closed: boolean;
  digging: boolean;
  blocked: boolean;
  pendingKey: string | null;
  key: string;
}): boolean {
  return state.loaded && !state.closed && !state.digging && !state.blocked && state.pendingKey !== state.key;
}

// --- My Crate ---

/** The status when Saved is full. */
export const SAVED_FULL = `Saved is full (${SAVED_LIMIT.toLocaleString("en-US")} records). Remove some to save more.`;

/** Whether `record` is in Saved. */
export function isSaved(saved: readonly SavedRecord[], record: DigRecord): boolean {
  return saved.some((s) => sameRecord(s.record, record));
}

/**
 * Saves `record` first in Saved, or removes it if it is there. "full" when there are
 * SAVED_LIMIT records already: nothing changes.
 */
export function toggleSaved(
  saved: readonly SavedRecord[],
  record: DigRecord,
  now: number,
): { saved: SavedRecord[]; result: "added" | "removed" | "full" } {
  if (isSaved(saved, record)) return { saved: removeSaved(saved, record), result: "removed" };
  if (saved.length >= SAVED_LIMIT) return { saved: [...saved], result: "full" };
  return { saved: [{ record, savedAt: now }, ...saved], result: "added" };
}

/** Saved without `record`. */
export function removeSaved(saved: readonly SavedRecord[], record: DigRecord): SavedRecord[] {
  return saved.filter((s) => !sameRecord(s.record, record));
}

/** Used without `entry`. Other uses of the same record stay. */
export function removeUsed(used: readonly UsedRecord[], entry: UsedRecord): UsedRecord[] {
  const i = used.findIndex((u) => sameRecord(u.record, entry.record) && u.usedAt === entry.usedAt && u.target === entry.target);
  return i < 0 ? [...used] : [...used.slice(0, i), ...used.slice(i + 1)];
}

/** Saved with `record`'s note set: trimmed, at most NOTE_MAX characters; empty removes it. */
export function setSavedNote(saved: readonly SavedRecord[], record: DigRecord, note: string): SavedRecord[] {
  const text = note.trim().slice(0, NOTE_MAX).trim();
  return saved.map((s) => {
    if (!sameRecord(s.record, record)) return s;
    const { note: _old, ...rest } = s;
    return text ? { ...rest, note: text } : rest;
  });
}

/** The saved records whose artist, title, label or note hold every word of `text`, in any case. */
export function filterSaved(saved: readonly SavedRecord[], text: string): SavedRecord[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...saved];
  return saved.filter((s) => {
    const haystack = [s.record.artist, s.record.title, s.record.label, s.note ?? ""].join("\n").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/** "Artist – Title (Year) · via Provider · Licence · Note · Link", leaving out empty parts. */
export function savedLine(entry: SavedRecord): string {
  const r = entry.record;
  const name = chipLabel(r);
  const head = r.year ? `${name} (${r.year})` : name;
  const parts = [head, `via ${SOURCE_LABELS[recordSource(r)]}`, r.license ? licenseName(r.license) : "", entry.note ?? "", r.pageUrl];
  return parts.filter(Boolean).join(" · ");
}

/** Saved as text, one record per line. */
export function savedListText(saved: readonly SavedRecord[]): string {
  return saved.map(savedLine).join("\n");
}

/** The toast after Copy list: "Copied 12 records". */
export function savedCopyToast(count: number): string {
  return `Copied ${count.toLocaleString("en-US")} ${count === 1 ? "record" : "records"}`;
}

// --- Used ---

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const two = (n: number) => String(n).padStart(2, "0");

/** "21 Dec 11:58" in local time, with the year ("21 Dec 2026 11:58") when it isn't `now`'s; "" for 0. */
export function formatUsedTime(ms: number, now: number = Date.now()): string {
  if (!ms) return "";
  const d = new Date(ms);
  const year = d.getFullYear() === new Date(now).getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "2026-12-21 11:58" in local time, for Copy list; "" for 0. */
function isoTime(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** A Used item's second line: "via Netlabels · My Song Project · Simpler on 2-Drums · 21 Dec 11:58". */
export function usedDetail(entry: UsedRecord, now: number = Date.now()): string {
  return [`via ${SOURCE_LABELS[recordSource(entry.record)]}`, entry.project, entry.target, formatUsedTime(entry.usedAt, now)].filter(Boolean).join(" · ");
}

/** The used records whose artist, title, label, provider, project or target hold every word of `text`. */
export function filterUsed(used: readonly UsedRecord[], text: string): UsedRecord[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...used];
  return used.filter((u) => {
    const r = u.record;
    const haystack = [r.artist, r.title, r.label, SOURCE_LABELS[recordSource(r)], u.project, u.target].join("\n").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

/** "Artist – Title (Year) · via Provider · Licence · Date · Project · Target · Link", leaving out empty parts. */
export function usedLine(entry: UsedRecord): string {
  const r = entry.record;
  const name = chipLabel(r);
  const head = r.year ? `${name} (${r.year})` : name;
  const parts = [head, `via ${SOURCE_LABELS[recordSource(r)]}`, r.license ? licenseName(r.license) : "", isoTime(entry.usedAt), entry.project, entry.target, r.pageUrl];
  return parts.filter(Boolean).join(" · ");
}

/** Used as text, one record per line. */
export function usedListText(used: readonly UsedRecord[]): string {
  return used.map(usedLine).join("\n");
}

// --- The My Crate view ---

/** How a record's cover looks: the drawn record, the YouTube video (Discogs) or the waveform tile (Freesound). */
export function coverKind(record: DigRecord): "disc" | "video" | "tile" {
  return record.source === "discogs" ? "video" : record.source === "freesound" ? "tile" : "disc";
}

/** The image for a row's thumbnail: YouTube's thumbnail for a Discogs record, else the cover; "" if none. */
export function thumbUrl(record: DigRecord): string {
  if (record.source === "discogs" && record.youtubeId && /^[\w-]{6,20}$/.test(record.youtubeId)) {
    return `https://i.ytimg.com/vi/${record.youtubeId}/mqdefault.jpg`;
  }
  return coverUrl(record);
}

/** A row's second line: "1931 · via Archive 78s · CC BY 3.0", leaving out empty parts. */
export function rowMeta(record: DigRecord): string {
  return [record.year, `via ${SOURCE_LABELS[recordSource(record)]}`, record.license ? licenseName(record.license) : ""].filter(Boolean).join(" · ");
}

/** A Used row's second line: where it went, when, and the project; what matters most comes first, since the end can be cut off. */
export function usedRowMeta(entry: UsedRecord, now: number = Date.now()): string {
  return [entry.target, formatUsedTime(entry.usedAt, now), entry.project].filter(Boolean).join(" · ");
}

export type CrateTab = "saved" | "used";

/**
 * What an empty tab says: "empty" when it has no records, "filter" when the filter hides
 * them all, "project" when This project does, "project-filter" when both do.
 */
export function crateEmptyText(tab: CrateTab, why: "empty" | "filter" | "project" | "project-filter"): string {
  if (tab === "saved") return why === "empty" ? "Nothing saved yet. Press the bookmark or S on a record to save it." : "No saved records match the filter.";
  switch (why) {
    case "empty":
      return "Nothing used yet. Records you bring into the Set with “Use This” show here.";
    case "filter":
      return "No used records match the filter.";
    case "project":
      return "Nothing used in this project yet.";
    case "project-filter":
      return "No used records from this project match the filter.";
  }
}

/** The tooltip of This project when the Set's project folder isn't known. */
export const THIS_PROJECT_UNKNOWN = "Not known until this Set uses a sample from its project folder.";

/**
 * The used records the Used tab shows: those from the project at `current` when This
 * project is on and the project is known, then those that match the filter `text`.
 */
export function usedShown(used: readonly UsedRecord[], text: string, thisProject: boolean, current: string): UsedRecord[] {
  return filterUsed(thisProject && current.trim() ? inProject(used, current) : used, text);
}

/** Used without the entries `shown` (the Used tab after its filter and This project): Clear clears only what it shows. */
export function clearUsedShown(used: readonly UsedRecord[], shown: readonly UsedRecord[]): UsedRecord[] {
  return shown.reduce<UsedRecord[]>((left, entry) => removeUsed(left, entry), [...used]);
}

/**
 * Used's Clear button: "Clear", or "Clear this project" with This project on; once
 * clicked, it asks with the number it will clear: "Clear 3?".
 */
export function clearButtonText(armed: boolean, count: number, thisProject: boolean): string {
  if (armed) return `Clear ${count.toLocaleString("en-US")}?`;
  return thisProject ? "Clear this project" : "Clear";
}

/** Waits for `promise` for at most `ms`; never throws. */
export async function waitAtMost(promise: Promise<unknown> | null, ms: number): Promise<void> {
  if (!promise) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([promise.catch(() => undefined), new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

/** What a row's ▶ does: play the audio in the list, or open the record (a YouTube video, or no audio file). */
export function previewAction(record: DigRecord): "audio" | "open" {
  return record.source !== "discogs" && safeUrl(record.audioUrl) ? "audio" : "open";
}

/**
 * The active row after moving by `delta`, kept within `count` rows; -1 for an empty list.
 * With no active row (-1), either way goes to the first. A row past the end (the list
 * shrank) counts as the last.
 */
export function moveIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (index < 0) return 0;
  const from = Math.min(index, count - 1);
  return Math.min(count - 1, Math.max(0, from + delta));
}

export type CrateKeyAction = CrateTab | "up" | "down" | "open" | "preview" | "close";

/**
 * The shortcut for a key while My Crate is open. Escape closes it anywhere. In the filter
 * field only Down counts (it moves into the list). Elsewhere: 1 and 2 pick Saved or Used,
 * Up and Down move through the rows, M closes, and Enter opens and Space previews the
 * active row, unless focus is on a button (which handles them itself).
 */
export function crateKeyAction(key: string, focus: FocusKind): CrateKeyAction | null {
  if (key === "Escape") return "close";
  const inField = focus === "text" || focus === "setting" || focus === "field" || focus === "select";
  if (inField) return key === "ArrowDown" ? "down" : null;
  if (key === "1") return "saved";
  if (key === "2") return "used";
  if (key === "ArrowDown") return "down";
  if (key === "ArrowUp") return "up";
  if (key === "m" || key === "M") return "close";
  if (focus === "button") return null;
  if (key === "Enter") return "open";
  if (key === " ") return "preview";
  return null;
}

// --- The digging toast ---

/** Whether a provider is on archive.org, which can be slow. */
export function isArchiveSource(source: CrateSource): boolean {
  return source === "archive78" || source === "netlabels" || source === "radio" || source === "archivesfx";
}

/**
 * The toast while a dig runs: "Digging…", "Digging in Archive 78s…", or "Nothing in
 * Discogs, trying Europeana…". When the dig is `slow` and the provider is on archive.org,
 * it adds "archive.org can be slow".
 */
export function digToastText(step: DigStep | null, slow: boolean): string {
  if (!step) return "Digging…";
  const name = SOURCE_LABELS[step.source];
  const prev = step.previous;
  const head = !prev
    ? `Digging in ${name}…`
    : prev.outcome === "none"
      ? `Nothing in ${SOURCE_LABELS[prev.source]}, trying ${name}…`
      : prev.outcome === "refused"
        ? `${SOURCE_LABELS[prev.source]} refused the key, trying ${name}…`
        : `${SOURCE_LABELS[prev.source]} didn't answer, trying ${name}…`;
  return slow && isArchiveSource(step.source) ? `${head} archive.org can be slow` : head;
}

// --- This project ---

/** A project path to compare: "/" separators, no trailing one; lower case for a Windows path (C:\…). */
function projectKey(path: string): string {
  const p = path.trim().replace(/[\\/]+/g, "/").replace(/\/$/, "");
  return /^[a-z]:\//i.test(p) ? p.toLowerCase() : p;
}

/** Whether two project paths name the same folder. Never for "". */
export function sameProjectPath(a: string, b: string): boolean {
  return Boolean(a.trim() && b.trim()) && projectKey(a) === projectKey(b);
}

/** The used records from the project at `current`; none when it isn't known (""). */
export function inProject(used: readonly UsedRecord[], current: string): UsedRecord[] {
  return used.filter((u) => sameProjectPath(u.projectPath, current));
}
