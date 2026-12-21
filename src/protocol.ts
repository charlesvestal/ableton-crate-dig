import {
  CRATE_SOURCES,
  defaultSettings,
  HISTORY_LIMIT,
  MODES,
  NOTE_MAX,
  SAVED_LIMIT,
  SOURCES,
  TARGET_MAX,
  PATH_MAX,
  USED_LIMIT,
  type CrateSource,
  type DialogResult,
  type DigRecord,
  type FreesoundAuth,
  type Mode,
  type RecordFilters,
  type SavedRecord,
  type Settings,
  type SoundFilters,
  type SourceId,
  type UsedRecord,
} from "./model.js";
import { RECORD_GENRES, SOUND_LICENSES } from "./sources/combined.js";
import { GENRES } from "./sources/filters.js";

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function obj(value: unknown): Obj {
  return isObject(value) ? value : {};
}

/**
 * Settings from untrusted input. Missing or wrong-typed fields come from `defaultSettings()`.
 * Settings saved before the Records and Sounds crates (a `source` and per-source filters)
 * load into the new shape: the source picks the mode, and its filters fill the shared ones.
 */
export function normalizeSettings(value: unknown): Settings {
  const d = defaultSettings();
  if (!isObject(value)) return d;
  const old = isObject(value.records) || isObject(value.sounds) ? null : oldFilters(value);
  const records = isObject(value.records) ? value.records : (old?.records ?? {});
  const sounds = isObject(value.sounds) ? value.sounds : (old?.sounds ?? {});
  const switches = obj(value.sources);
  const license = str(sounds.license, d.sounds.license);
  return {
    mode: MODES.includes(value.mode as Mode) ? (value.mode as Mode) : (old?.mode ?? d.mode),
    records: {
      decade: str(records.decade, d.records.decade),
      genre: str(records.genre, d.records.genre),
      country: str(records.country, d.records.country),
      terms: str(records.terms, d.records.terms),
    },
    sounds: {
      terms: str(sounds.terms, d.sounds.terms),
      maxSeconds: str(sounds.maxSeconds, d.sounds.maxSeconds),
      license: SOUND_LICENSES.some((l) => l.value === license) ? license : d.sounds.license,
    },
    sources: Object.fromEntries(
      CRATE_SOURCES.map((s) => [s, typeof switches[s] === "boolean" ? switches[s] : d.sources[s]]),
    ) as Record<CrateSource, boolean>,
    discogsToken: str(value.discogsToken, d.discogsToken).trim(),
    europeanaKey: str(value.europeanaKey, d.europeanaKey).trim(),
    freesoundKey: str(value.freesoundKey, d.freesoundKey).trim(),
    ...freesoundAuthOf(value.freesoundAuth),
    freesoundOriginals: typeof value.freesoundOriginals === "boolean" ? value.freesoundOriginals : d.freesoundOriginals,
    ytDlpPath: str(value.ytDlpPath, d.ytDlpPath).trim(),
    autoplay: typeof value.autoplay === "boolean" ? value.autoplay : d.autoplay,
    volume: typeof value.volume === "number" && value.volume >= 0 && value.volume <= 1 ? value.volume : d.volume,
    wav: typeof value.wav === "boolean" ? value.wav : d.wav,
    usedThisProject: typeof value.usedThisProject === "boolean" ? value.usedThisProject : d.usedThisProject,
  };
}

/** `{ freesoundAuth }` from untrusted input when it is a whole login; otherwise nothing. */
function freesoundAuthOf(value: unknown): { freesoundAuth?: FreesoundAuth } {
  if (!isObject(value)) return {};
  const { accessToken, refreshToken, expiresAt, username } = value;
  if (typeof accessToken !== "string" || !accessToken || typeof refreshToken !== "string" || !refreshToken) return {};
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return {};
  return { freesoundAuth: { accessToken, refreshToken, expiresAt, username: str(username, "") } };
}

/** A Discogs genre name as a Records genre: "Funk / Soul" -> "Funk/Soul"; "" if none matches. */
function recordGenre(discogs: string): string {
  return RECORD_GENRES.find((g) => g.discogs === discogs)?.label ?? "";
}

/**
 * The mode and shared filters from settings saved with a `source` (archive, europeana,
 * discogs, freesound, wikimedia or nasa) and per-source filters.
 */
function oldFilters(value: Obj): { mode: Mode; records: Partial<RecordFilters>; sounds: Partial<SoundFilters> } {
  const source = str(value.source, "archive");
  const text = (v: unknown) => str(v, "");
  switch (source) {
    case "freesound": {
      const f = obj(value.freesound);
      return { mode: "sounds", records: {}, sounds: { terms: text(f.word), maxSeconds: text(f.maxSeconds), license: f.license === "cc0" ? "pd" : "" } };
    }
    case "nasa":
      // NASA is gone; its word carries over to Sounds.
      return { mode: "sounds", records: {}, sounds: { terms: text(obj(value.nasa).word) } };
    case "discogs": {
      const f = obj(value.discogs);
      const genre = GENRES.includes(text(f.genre)) ? recordGenre(text(f.genre)) : "";
      return { mode: "records", records: { genre, decade: text(f.decade), country: text(f.country) }, sounds: {} };
    }
    case "europeana": {
      const f = obj(value.europeana);
      return { mode: "records", records: { decade: text(f.decade), country: text(f.country), terms: text(f.word) }, sounds: {} };
    }
    case "wikimedia":
      return { mode: "records", records: { terms: text(obj(value.wikimedia).word) }, sounds: {} };
    default: {
      const f = obj(value.archive);
      const radio = f.collection === "oldtimeradio";
      return { mode: "records", records: { decade: text(f.decade), terms: text(f.word), genre: radio ? "Radio" : "" }, sounds: {} };
    }
  }
}

const REQUIRED = ["id", "artist", "title", "year", "label", "pageUrl"] as const;
const OPTIONAL = ["country", "detail", "license", "cover", "audioUrl", "youtubeId", "collection", "fileType"] as const;

function isSource(value: unknown): value is SourceId {
  return SOURCES.includes(value as SourceId);
}

/**
 * Whether `value` is a record we can play and download: Discogs needs `youtubeId`, the others
 * `audioUrl`. Records from sources that are gone (NASA) are not.
 */
export function isDigRecord(value: unknown): value is DigRecord {
  if (!isObject(value)) return false;
  if (!isSource(value.source)) return false;
  if (!REQUIRED.every((key) => typeof value[key] === "string")) return false;
  if (!OPTIONAL.every((key) => value[key] === undefined || typeof value[key] === "string")) return false;
  if (value.loop !== undefined && typeof value.loop !== "boolean") return false;
  if (value.fileSize !== undefined && (typeof value.fileSize !== "number" || !Number.isFinite(value.fileSize))) return false;
  return value.source === "discogs" ? Boolean(value.youtubeId) : Boolean(value.audioUrl);
}

/** A copy of a valid record with only the known fields. */
function cleanRecord(record: DigRecord): DigRecord {
  const clean: DigRecord = {
    source: record.source,
    id: record.id,
    artist: record.artist,
    title: record.title,
    year: record.year,
    label: record.label,
    pageUrl: record.pageUrl,
  };
  for (const key of OPTIONAL) if (record[key] !== undefined) clean[key] = record[key];
  if (record.loop !== undefined) clean.loop = record.loop;
  if (record.fileSize !== undefined) clean.fileSize = record.fileSize;
  return clean;
}

/** The valid records in `value`, at most HISTORY_LIMIT. Anything else gives []. */
export function normalizeHistory(value: unknown): DigRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isDigRecord).slice(0, HISTORY_LIMIT).map(cleanRecord);
}

/**
 * My Crate from untrusted input: entries with a valid record, newest first as given, one
 * per record (the first wins), at most SAVED_LIMIT. A time that isn't a number becomes 0;
 * a note is trimmed to NOTE_MAX characters, and an empty one dropped. Anything but an
 * array gives [] (state saved before My Crate).
 */
export function normalizeSaved(value: unknown): SavedRecord[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const saved: SavedRecord[] = [];
  for (const entry of value) {
    if (saved.length >= SAVED_LIMIT) break;
    if (!isObject(entry) || !isDigRecord(entry.record)) continue;
    const key = `${entry.record.source}:${entry.record.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const savedAt = typeof entry.savedAt === "number" && Number.isFinite(entry.savedAt) ? entry.savedAt : 0;
    const note = typeof entry.note === "string" ? entry.note.trim().slice(0, NOTE_MAX).trim() : "";
    saved.push({ record: cleanRecord(entry.record), savedAt, ...(note ? { note } : {}) });
  }
  return saved;
}

/** Trimmed text of at most `max` characters; "" for anything but a string. */
function shortText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max).trim() : "";
}

/**
 * Used from untrusted input: entries with a valid record, newest first as given, at most
 * USED_LIMIT. The same record may be there more than once. A time that isn't a number
 * becomes 0; a target or project that isn't text becomes "". Anything but an array gives
 * [] (state saved before Used).
 */
export function normalizeUsed(value: unknown): UsedRecord[] {
  if (!Array.isArray(value)) return [];
  const used: UsedRecord[] = [];
  for (const entry of value) {
    if (used.length >= USED_LIMIT) break;
    if (!isObject(entry) || !isDigRecord(entry.record)) continue;
    const usedAt = typeof entry.usedAt === "number" && Number.isFinite(entry.usedAt) ? entry.usedAt : 0;
    used.push({ record: cleanRecord(entry.record), usedAt, target: shortText(entry.target, TARGET_MAX), project: shortText(entry.project, TARGET_MAX), projectPath: shortText(entry.projectPath, PATH_MAX) });
  }
  return used;
}

/**
 * Parses the string the dialog page returns. Empty or invalid input cancels with
 * `fallbackSettings` and no history. "use" without a valid record cancels with the
 * page's settings, History, Saved and Used, as a real cancel does.
 */
export function parseDialogResult(text: string, fallbackSettings: Settings): DialogResult {
  const cancel: DialogResult = { action: "cancel", settings: fallbackSettings, history: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return cancel;
  }
  if (!isObject(value)) return cancel;
  const settings = isObject(value.settings) ? normalizeSettings(value.settings) : fallbackSettings;
  const history = normalizeHistory(value.history);
  const lists = {
    ...(Array.isArray(value.saved) ? { saved: normalizeSaved(value.saved) } : {}),
    ...(Array.isArray(value.used) ? { used: normalizeUsed(value.used) } : {}),
  };
  if (value.action === "use" && isDigRecord(value.record)) {
    return { action: "use", record: cleanRecord(value.record), settings, history, ...lists };
  }
  if (value.action === "cancel" || value.action === "use") return { action: "cancel", settings, history, ...lists };
  return cancel;
}
