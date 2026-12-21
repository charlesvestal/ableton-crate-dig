/**
 * The two combined crates, Records and Sounds: which sources each mixes, the shared filter
 * lists, and how the shared filters map onto each source. Pure.
 *
 * The rule: use a source's own filter where it has one; otherwise add the value as a
 * search word.
 */

import type {
  ArchiveFilters,
  CrateSource,
  DigRecord,
  DiscogsFilters,
  EuropeanaFilters,
  FreesoundFilters,
  Mode,
  Settings,
  WikimediaFilters,
} from "../model.js";
import { EUROPEANA_SOUND_PROVIDERS } from "./europeana.js";
import { ARCHIVE_STYLES, archiveCrate, COUNTRY_GROUPS, EUROPEANA_COUNTRIES, FREESOUND_LENGTHS } from "./filters.js";

/** The sources each crate digs from, in Settings order. */
export const MODE_SOURCES: Readonly<Record<Mode, readonly CrateSource[]>> = {
  records: ["archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio"],
  sounds: ["freesound", "archivesfx", "europeanasounds"],
};

/** Names for the mode switch and messages. */
export const MODE_NAMES: Readonly<Record<Mode, { name: string; noun: string }>> = {
  records: { name: "Records", noun: "records" },
  sounds: { name: "Sounds", noun: "sounds" },
};

/** Each source's name, as in "via Discogs". */
export const SOURCE_LABELS: Readonly<Record<CrateSource, string>> = {
  archive78: "Archive 78s",
  netlabels: "Netlabels",
  europeana: "Europeana",
  discogs: "Discogs",
  wikimedia: "Wikimedia Commons",
  radio: "Old-time radio",
  freesound: "Freesound",
  archivesfx: "Archive sound effects",
  europeanasounds: "Europeana sounds",
};

/** The crate source a record came from: archive.org and Europeana records by their crate. */
export function recordSource(record: DigRecord): CrateSource {
  if (record.source === "europeana") return record.collection === "sounds" ? "europeanasounds" : "europeana";
  if (record.source !== "archive") return record.source;
  const crate = archiveCrate(record.collection ?? "").id;
  const sources: Record<string, CrateSource> = { netlabels: "netlabels", oldtimeradio: "radio", soundeffects: "archivesfx" };
  return sources[crate] ?? "archive78";
}

/** The mode a source belongs to. */
export function modeOf(source: CrateSource): Mode {
  return MODE_SOURCES.sounds.includes(source) ? "sounds" : "records";
}

/** Decades for Records: from the first 78s to now. */
export const RECORD_DECADES: readonly string[] = [
  "1900s", "1910s", "1920s", "1930s", "1940s", "1950s", "1960s", "1970s", "1980s", "1990s", "2000s", "2010s", "2020s",
];

/** The genre that digs only Old-time radio. */
export const RADIO_GENRE = "Radio";

export interface RecordGenre {
  label: string;
  /** The Discogs genre. */
  discogs?: string;
  /** Great 78 subject tags, any of which matches. Without them, Archive 78s searches for `word`. */
  subjects78?: readonly string[];
  /** Wikimedia Commons' category tree for the genre, where there is one. */
  commons?: string;
  /** The search word for sources without a genre filter. */
  word?: string;
}

/** The subject terms of some 78s styles. */
function styleTerms(...labels: string[]): string[] {
  return labels.flatMap((label) => ARCHIVE_STYLES.find((s) => s.label === label)?.terms ?? []);
}

/** The Records genres: roughly Discogs' top-level genres, then Radio. */
export const RECORD_GENRES: readonly RecordGenre[] = [
  { label: "Blues", discogs: "Blues", subjects78: styleTerms("Blues"), word: "blues" },
  { label: "Classical", discogs: "Classical", commons: "Audio files of classical music", subjects78: styleTerms("Classical & orchestral", "Opera"), word: "classical" },
  { label: "Electronic", discogs: "Electronic", commons: "Audio files of electronic music", word: "electronic" },
  { label: "Folk/World/Country", discogs: "Folk, World, & Country", commons: "Audio files of folk music", subjects78: styleTerms("Folk & world", "Country"), word: "folk" },
  { label: "Funk/Soul", discogs: "Funk / Soul", word: "soul" },
  { label: "Hip Hop", discogs: "Hip Hop", commons: "Audio files of hip hop music", word: "hip hop" },
  { label: "Jazz", discogs: "Jazz", commons: "Audio files of jazz music", subjects78: styleTerms("Jazz"), word: "jazz" },
  {
    label: "Latin",
    discogs: "Latin",
    subjects78: ["latin", "tango", "rumba", "mambo", "bolero", "samba", "conga", "habanera"],
    word: "latin",
  },
  { label: "Pop", discogs: "Pop", commons: "Audio files of pop music", subjects78: styleTerms("Popular & vocal"), word: "pop" },
  { label: "Reggae", discogs: "Reggae", word: "reggae" },
  { label: "Rock", discogs: "Rock", commons: "Audio files of rock music", word: "rock" },
  { label: "Stage & Screen", discogs: "Stage & Screen", word: "soundtrack" },
  { label: RADIO_GENRE },
];

/** Countries for Records, grouped by region: Discogs' list. */
export const RECORD_COUNTRY_GROUPS = COUNTRY_GROUPS;
export const RECORD_COUNTRIES: readonly string[] = COUNTRY_GROUPS.flatMap((g) => g.countries);

/** Search words for countries whose Discogs names don't read well as words. */
const COUNTRY_WORDS: Readonly<Record<string, string>> = {
  US: "United States",
  UK: "United Kingdom",
  "Trinidad & Tobago": "Trinidad",
};

/** A country as a search word: "US" -> "United States". */
export function countryWord(country: string): string {
  return COUNTRY_WORDS[country] ?? country;
}

/** The Sounds licence filter. */
export const SOUND_LICENSES: readonly { value: string; label: string }[] = [
  { value: "", label: "Any licence" },
  { value: "pd", label: "Public domain & CC0 only" },
];

/**
 * Sounds sources that can keep to public domain and CC0. The others sit out when that is
 * chosen. Archive sound effects has 27,470 such items (December 2026); Europeana sounds' providers
 * have none.
 */
const PUBLIC_DOMAIN_SOUNDS: ReadonlySet<CrateSource> = new Set(["freesound", "archivesfx"]);

/**
 * The shortest Length each Sounds source digs with, in seconds; 0 for any. Archive sound
 * effects can only check a file's length after picking an item, and few are under 2
 * minutes; Europeana gives no length at all. A source sits out of shorter lengths.
 */
const SHORTEST_LENGTH: Readonly<Partial<Record<CrateSource, number>>> = { archivesfx: 120, europeanasounds: Infinity };

/** The Sounds lengths: Freesound's. */
export const SOUND_LENGTHS = FREESOUND_LENGTHS;

/** Additional terms as words: split at spaces and commas, quotes dropped. */
export function splitTerms(text: string): string[] {
  return text
    .replace(/"/g, " ")
    .split(/[\s,]+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

function genreOf(label: string): RecordGenre | null {
  return RECORD_GENRES.find((g) => g.label === label) ?? null;
}

/**
 * Whether `source` takes part in a dig with these settings (whether it is on and set up is
 * the page's business). Genre Radio digs only Old-time radio, and Old-time radio digs only
 * with Genre Radio. In Sounds, "Public domain & CC0 only" leaves out sources that can't
 * keep to it.
 */
export function takesPart(source: CrateSource, settings: Settings): boolean {
  if (!MODE_SOURCES[settings.mode].includes(source)) return false;
  if (settings.mode === "records") return (settings.records.genre === RADIO_GENRE) === (source === "radio");
  if (settings.sounds.license === "pd" && !PUBLIC_DOMAIN_SOUNDS.has(source)) return false;
  const max = maxSeconds(settings.sounds.maxSeconds);
  return max === undefined || max >= (SHORTEST_LENGTH[source] ?? 0);
}

/** The Length filter as seconds; undefined for any length. */
function maxSeconds(value: string): number | undefined {
  return /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : undefined;
}

/** A source's own filters, for its API. */
export type SourceQuery =
  | { api: "archive"; filters: ArchiveFilters }
  | { api: "europeana"; filters: EuropeanaFilters }
  | { api: "discogs"; filters: DiscogsFilters }
  | { api: "wikimedia"; filters: WikimediaFilters }
  | { api: "freesound"; filters: FreesoundFilters };

const ARCHIVE_CRATES: Partial<Record<CrateSource, string>> = {
  archive78: "georgeblood",
  netlabels: "netlabels",
  radio: "oldtimeradio",
};

/** The shared filters of the settings' mode, mapped onto `source`'s own filters. */
export function sourceQuery(source: CrateSource, settings: Settings): SourceQuery {
  if (source === "freesound") {
    const f = settings.sounds;
    return {
      api: "freesound",
      filters: { word: splitTerms(f.terms).join(" "), maxSeconds: f.maxSeconds, license: f.license === "pd" ? "cc0" : "" },
    };
  }
  if (source === "archivesfx") {
    const f = settings.sounds;
    const max = maxSeconds(f.maxSeconds);
    return {
      api: "archive",
      filters: {
        collection: "soundeffects",
        decade: "",
        word: "",
        style: "",
        words: splitTerms(f.terms),
        ...(f.license === "pd" ? { publicDomain: true } : {}),
        ...(max !== undefined ? { maxSeconds: max } : {}),
      },
    };
  }
  if (source === "europeanasounds") {
    const f = settings.sounds;
    return {
      api: "europeana",
      filters: {
        decade: "",
        country: "",
        word: "",
        words: splitTerms(f.terms),
        providers: [...EUROPEANA_SOUND_PROVIDERS],
        ...(f.license === "pd" ? { publicDomain: true } : {}),
        crate: "sounds",
      },
    };
  }

  const f = settings.records;
  const genre = genreOf(f.genre);
  const genreWord = genre?.word ?? "";
  const country = f.country.trim();
  const terms = splitTerms(f.terms);
  const words = (...list: string[]) => list.filter(Boolean);

  switch (source) {
    case "discogs":
      return {
        api: "discogs",
        filters: { genre: genre?.discogs ?? "", style: "", decade: f.decade, country, query: terms.join(" ") },
      };
    case "europeana": {
      const exact = EUROPEANA_COUNTRIES.includes(country);
      return {
        api: "europeana",
        filters: {
          decade: f.decade,
          country: exact ? country : "",
          word: "",
          words: words(genreWord, exact ? "" : countryWord(country), ...terms),
          music: true,
        },
      };
    }
    case "wikimedia": {
      // A genre with a Commons category uses it; the others search for the genre's word.
      const category = genre?.commons ?? "";
      return {
        api: "wikimedia",
        filters: {
          word: "",
          license: "pd",
          music: true,
          ...(category ? { category } : {}),
          decade: f.decade,
          words: words(category ? "" : genreWord, countryWord(country), ...terms),
        },
      };
    }
    default: {
      const collection = ARCHIVE_CRATES[source] ?? "georgeblood";
      // Great 78 has style tags for some genres; the others, and the other crates, search for the genre's word.
      const subjects = source === "archive78" ? [...(genre?.subjects78 ?? [])] : [];
      const word = subjects.length ? "" : genreWord;
      return {
        api: "archive",
        filters: { collection, decade: f.decade, word: "", style: "", subjects, words: words(word, countryWord(country), ...terms) },
      };
    }
  }
}

/** The filters that are set, in filter order, for messages: ["1950s", "Jazz", "\"ska\""]. */
export function setFilterLabels(settings: Settings): string[] {
  if (settings.mode === "sounds") {
    const f = settings.sounds;
    const terms = splitTerms(f.terms).join(" ");
    return [
      terms ? `"${terms}"` : "",
      f.maxSeconds ? (SOUND_LENGTHS.find((l) => l.value === f.maxSeconds)?.label ?? f.maxSeconds) : "",
      f.license ? (SOUND_LICENSES.find((l) => l.value === f.license)?.label ?? f.license) : "",
    ].filter(Boolean);
  }
  const f = settings.records;
  const terms = splitTerms(f.terms).join(" ");
  return [f.decade, f.genre, f.country, terms ? `"${terms}"` : ""].filter(Boolean);
}

/** The crate-size cache key for a source's query: the same key means the same search. */
export function sizeKey(source: CrateSource, query: SourceQuery): string {
  return JSON.stringify([source, query.filters]);
}
