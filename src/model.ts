/** Types shared by the extension (Node) and the dialog page (browser). */

/** Crate Dig's version, as in manifest.json and package.json (a test checks). Wikimedia's Api-User-Agent names it. */
export const VERSION = "0.2.3";

/** Where a record came from. Records saved before NASA was dropped are left out when history loads. */
export type SourceId = "archive" | "europeana" | "discogs" | "freesound" | "wikimedia";

export const SOURCES: SourceId[] = ["archive", "europeana", "discogs", "freesound", "wikimedia"];

/** The two crates: music, or sample material such as one-shots and effects. */
export type Mode = "records" | "sounds";

export const MODES: Mode[] = ["records", "sounds"];

/**
 * A source a crate digs from. archive.org gives four: Great 78 (archive78), Netlabels,
 * Old-time radio (radio) and sound effects (archivesfx). Europeana gives two: music
 * (europeana) and nature and everyday sounds (europeanasounds).
 */
export type CrateSource =
  | "archive78"
  | "netlabels"
  | "europeana"
  | "discogs"
  | "wikimedia"
  | "radio"
  | "freesound"
  | "archivesfx"
  | "europeanasounds";

export const CRATE_SOURCES: CrateSource[] = [
  "archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio", "freesound", "archivesfx", "europeanasounds",
];

/** One record found by a shuffle. */
export interface DigRecord {
  source: SourceId;
  /**
   * archive.org identifier, Europeana or Freesound id, Discogs master id or Wikimedia Commons
   * page id. Compared within a source.
   */
  id: string;
  artist: string;
  title: string;
  /** "" if unknown. */
  year: string;
  /** Record label, archive or provider, or the Freesound user; "" if unknown. */
  label: string;
  /** Discogs: the country the record was first released in, if known. */
  country?: string;
  /** A second detail line, such as "Funk / Soul · P.Funk", or a licence and duration; "" if none. */
  detail?: string;
  /** Licence name or URL, when the source gives one (Europeana, Freesound, Netlabels, Wikimedia Commons). */
  license?: string;
  /** Cover image URL, if any. */
  cover?: string;
  /** The record's page on archive.org or Discogs. */
  pageUrl: string;
  /** archive.org, Europeana, Freesound: the audio file to preview and download. */
  audioUrl?: string;
  /** Discogs: the YouTube video id to preview and download. */
  youtubeId?: string;
  /**
   * The crate the record came from: archive.org's collection id (or "soundeffects"), or
   * "sounds" for Europeana's nature and everyday sounds. Records saved before there were
   * other crates have none.
   */
  collection?: string;
  /** True when the source says this is a loop (such as a Freesound sound tagged "loop"). Placed warped and looping. */
  loop?: boolean;
  /** Freesound: the original file's type ("wav", "aif", "flac", "mp3", "ogg", "m4a"), for downloading it when logged in. */
  fileType?: string;
  /** Freesound: the original file's size in bytes. */
  fileSize?: number;
}

/** archive.org search filters for one crate. */
export interface ArchiveFilters {
  /** archive.org collection id, for example "georgeblood" or "netlabels". */
  collection: string;
  /** "" for any, or a decade such as "1930s". */
  decade: string;
  /** Optional word matched in subject or title; "" for none. */
  word: string;
  /** A 78s style label from ARCHIVE_STYLES, or "" for any style. Only used in the 78s crates. */
  style: string;
  /** Subject tags, any of which must match (a genre's 78s styles); none for any. */
  subjects?: string[];
  /** Words or phrases that must all appear somewhere in the item's text. */
  words?: string[];
  /** Only items whose licence is CC0 or the Public Domain Mark. */
  publicDomain?: boolean;
  /** The longest file to pick, in seconds; files of unknown length are left out. None for any length. */
  maxSeconds?: number;
}

export interface EuropeanaFilters {
  /** "" for any, or a decade such as "1930s". */
  decade: string;
  /** "" for any, or a Europeana country name such as "Romania". */
  country: string;
  /** Optional search word; "" for any. */
  word: string;
  /** Words or phrases that must all match. */
  words?: string[];
  /** Only Europeana's Music collection (the search API's theme=music). */
  music?: boolean;
  /** Only items from these data providers. */
  providers?: string[];
  /** Only public domain and CC0 items. */
  publicDomain?: boolean;
  /** Stamped on each record as its collection, such as "sounds". */
  crate?: string;
}

export interface FreesoundFilters {
  /** Search word; "" for any sound. */
  word: string;
  /** "" for any length, or the most seconds as a string, such as "10". */
  maxSeconds: string;
  /** "" for any Creative Commons licence, or "cc0" for public domain only. */
  license: string;
}

export interface WikimediaFilters {
  /** Search word; "" for any file. */
  word: string;
  /** "pd" for public domain and CC0 only, "any" for any free licence. */
  license: string;
  /** Words or phrases that must all match. */
  words?: string[];
  /** Only files in Commons' "Audio files of music" category tree. */
  music?: boolean;
  /** A genre's category tree, such as "Audio files of jazz music"; it stands in for `music`. */
  category?: string;
  /** "" for any, or a decade such as "1920s", matched by the "Audio files of the 1920s" category tree. */
  decade?: string;
}

export interface DiscogsFilters {
  /** "" for any. */
  genre: string;
  /** "" for any. */
  style: string;
  /** "" for any, or a decade such as "1970s". */
  decade: string;
  /** "" for any. */
  country: string;
  /** Free text for Discogs' q parameter; "" for none. */
  query?: string;
}

/** The Records filters, shared by every source in the crate. "" means any. */
export interface RecordFilters {
  /** A decade such as "1950s". */
  decade: string;
  /** A genre from RECORD_GENRES, such as "Jazz" or "Radio". */
  genre: string;
  /** A country from RECORD_COUNTRIES, such as "Brazil". */
  country: string;
  /** Extra search words, separated by spaces. */
  terms: string;
}

/** The Sounds filters, shared by every source in the crate. */
export interface SoundFilters {
  /** Search words, separated by spaces. */
  terms: string;
  /** "" for any length, or the most seconds, such as "30". */
  maxSeconds: string;
  /** "" for any licence, "pd" for public domain and CC0 only. */
  license: string;
}

/** A Freesound login (OAuth2): the tokens, when the access token expires, and the user's name. */
export interface FreesoundAuth {
  accessToken: string;
  refreshToken: string;
  /** When the access token expires, in milliseconds since 1970. */
  expiresAt: number;
  /** The Freesound user name; "" if Freesound didn't say. */
  username: string;
}

export interface Settings {
  mode: Mode;
  records: RecordFilters;
  sounds: SoundFilters;
  /** Which sources take part in their crate. All on by default. */
  sources: Record<CrateSource, boolean>;
  /** Discogs personal access token; "" if not set. */
  discogsToken: string;
  /** Europeana API key; "" if not set. */
  europeanaKey: string;
  /** Freesound API key; "" if not set. Kept as a fallback when logged in. */
  freesoundKey: string;
  /** The Freesound login, if logged in. Searches then use it instead of the key. */
  freesoundAuth?: FreesoundAuth;
  /** When logged in to Freesound: download the original file instead of the MP3 preview. */
  freesoundOriginals: boolean;
  /** Custom yt-dlp path; "" to look in the usual places. */
  ytDlpPath: string;
  /** Whether a new record starts playing when it loads. */
  autoplay: boolean;
  /** The preview's volume, from 0 to 1. */
  volume: number;
  /** Save records as WAV (needs ffmpeg): Live loads them about twice as fast; larger files. */
  wav: boolean;
  /** My Crate's Used tab shows only the records used in the current project. */
  usedThisProject: boolean;
}

/** The computer Live runs on, for install steps and shortcuts in the page. */
export type Platform = "mac" | "windows";

/** "windows" for Node's "win32", "mac" for anything else. */
export function platformOf(nodePlatform: string): Platform {
  return nodePlatform === "win32" ? "windows" : "mac";
}

/** A record in Saved (called My Crate in code). */
export interface SavedRecord {
  record: DigRecord;
  /** When it was saved, in milliseconds since 1970; 0 if unknown. */
  savedAt: number;
  /** A short note, such as "snare at 1:15"; at most NOTE_MAX characters. */
  note?: string;
}

/** A record brought into the Set with Use This. */
export interface UsedRecord {
  record: DigRecord;
  /** When it was placed, in milliseconds since 1970; 0 if unknown. */
  usedAt: number;
  /** Where it went, such as "Clip in 1-Audio, scene 3"; "" if unknown. */
  target: string;
  /**
   * The project folder it was imported into, such as "My Song Project", or "Unsaved Set";
   * "" if unknown. The SDK can't read the Set's own name.
   */
  project: string;
  /**
   * The full path of that project folder, the one that holds Samples/
   * ("/Users/me/Music/My Song Project"), for This project in Used; "" if unknown (and for
   * entries saved before it was kept).
   */
  projectPath: string;
}

/** What the page gets from GET /state when it opens. */
export interface DialogState {
  settings: Settings;
  /** Most recent first, at most HISTORY_LIMIT. */
  history: DigRecord[];
  /** My Crate: newest first, at most SAVED_LIMIT, one per record. */
  saved: SavedRecord[];
  /** Used: newest first, at most USED_LIMIT; the same record can be in it more than once. */
  used: UsedRecord[];
  /** Whether yt-dlp was found (Discogs + YouTube needs it). */
  ytDlpFound: boolean;
  /** Whether ffmpeg was found (saving as WAV needs it). */
  ffmpegFound?: boolean;
  /**
   * The project folder of the Set open in Live, worked out from the files its clips and
   * Simplers use (see currentProjectPath); "" or missing when it isn't known.
   */
  currentProjectPath?: string;
  /** The computer Live runs on. */
  platform: Platform;
}

/**
 * The string the page returns when the dialog closes, parsed. `saved` and `used` are left
 * out when the page didn't send them: the lists on disk are then kept. The page sends
 * `used` only after Clear (the extension adds to Used itself, after placing a record).
 */
export type DialogResult =
  | { action: "use"; record: DigRecord; settings: Settings; history: DigRecord[]; saved?: SavedRecord[]; used?: UsedRecord[] }
  | { action: "cancel"; settings: Settings; history: DigRecord[]; saved?: SavedRecord[]; used?: UsedRecord[] };

export const HISTORY_LIMIT = 50;

/** The most records My Crate holds. */
export const SAVED_LIMIT = 2000;

/** The most records Used holds. */
export const USED_LIMIT = 500;

/** The longest target description on a used record, in characters. */
export const TARGET_MAX = 120;

/** The longest project path Used keeps. */
export const PATH_MAX = 1024;

/** The longest note on a saved record, in characters. */
export const NOTE_MAX = 140;

export function defaultSettings(): Settings {
  return {
    mode: "records",
    records: { decade: "", genre: "", country: "", terms: "" },
    sounds: { terms: "", maxSeconds: "", license: "" },
    sources: Object.fromEntries(CRATE_SOURCES.map((s) => [s, true])) as Record<CrateSource, boolean>,
    discogsToken: "",
    europeanaKey: "",
    freesoundKey: "",
    freesoundOriginals: true,
    ytDlpPath: "",
    autoplay: true,
    volume: 1,
    wav: true,
    usedThisProject: false,
  };
}

/**
 * A fetch the shuffle code can use in the page and in tests. Only what it needs:
 * GET with optional headers, and the JSON body. The Freesound login also POSTs a form.
 */
export type Fetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
