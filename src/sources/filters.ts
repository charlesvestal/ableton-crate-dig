/**
 * Filter lists for the sources. Discogs genres and countries are the same as Webstream's
 * Crate Dig. "" means "any" everywhere, so no list holds "Any".
 */

/** The 15 top-level Discogs genres. */
export const GENRES: readonly string[] = [
  "Blues", "Brass & Military", "Children's", "Classical", "Electronic", "Folk, World, & Country",
  "Funk / Soul", "Hip Hop", "Jazz", "Latin", "Non-Music", "Pop", "Reggae", "Rock", "Stage & Screen",
];

/** Discogs countries, grouped by region for the menu. */
export const COUNTRY_GROUPS: readonly { region: string; countries: readonly string[] }[] = [
  { region: "Americas", countries: [
    "Argentina", "Brazil", "Canada", "Chile", "Colombia", "Cuba", "Haiti", "Jamaica", "Mexico", "Peru",
    "Puerto Rico", "Trinidad & Tobago", "US", "Venezuela",
  ] },
  { region: "Europe", countries: [
    "Austria", "Belgium", "Bulgaria", "Croatia", "Czech Republic", "Denmark", "Finland", "France",
    "Germany", "Greece", "Hungary", "Iceland", "Ireland", "Italy", "Netherlands", "Norway", "Poland",
    "Portugal", "Romania", "Russia", "Serbia", "Spain", "Sweden", "Switzerland", "Turkey", "UK",
    "Ukraine",
  ] },
  { region: "Africa", countries: [
    "Algeria", "Benin", "Cameroon", "Cape Verde", "Congo", "Egypt", "Ethiopia", "Ghana", "Guinea",
    "Ivory Coast", "Kenya", "Mali", "Morocco", "Nigeria", "Senegal", "South Africa", "Tanzania",
    "Zimbabwe",
  ] },
  { region: "Asia", countries: [
    "China", "India", "Indonesia", "Iran", "Israel", "Japan", "Lebanon", "Pakistan", "Philippines",
    "South Korea", "Taiwan", "Thailand", "Vietnam",
  ] },
  { region: "Oceania", countries: [
    "Australia", "New Zealand",
  ] },
];

/** All Discogs countries, in menu order. */
export const COUNTRIES: readonly string[] = COUNTRY_GROUPS.flatMap((g) => g.countries);

export interface ArchiveCrate {
  /** archive.org collection id. */
  id: string;
  label: string;
  /** 78rpm records: one side per item, styles, and "78rpm" on the record. Otherwise an item is an album or series. */
  is78: boolean;
  /** The search for a crate that isn't one collection; without it, the crate is `collection:<id>`. */
  query?: string;
}

/**
 * archive.org crates to dig in: Great 78 (187,034 items in December 2026), Netlabels
 * (77,500), Old-time radio (57,502) and sound effects (92,721). The sound effects crate is
 * every audio item tagged as a sound effect or field recording (most are Radio Aporee's
 * field recordings), without Framework radio's hour-long shows.
 */
export const ARCHIVE_COLLECTIONS: readonly ArchiveCrate[] = [
  { id: "georgeblood", label: "Great 78 Project", is78: true },
  { id: "netlabels", label: "Netlabels (CC)", is78: false },
  { id: "oldtimeradio", label: "Old-time radio", is78: false },
  {
    id: "soundeffects",
    label: "Archive sound effects",
    is78: false,
    query: '(subject:"sound effects" OR subject:"sound effect" OR subject:"sfx" OR subject:"field recording") AND -collection:frameworkradio',
  },
];

/** The crate with this id; Great 78 for an id that isn't a crate (any more, such as "78rpm"). */
export function archiveCrate(id: string): ArchiveCrate {
  return ARCHIVE_COLLECTIONS.find((c) => c.id === id) ?? ARCHIVE_COLLECTIONS[0];
}

/**
 * Styles for the 78s crates, each matched as any of its archive.org subject terms. Based on
 * the subject tags of Great 78 items (December 2026); only about 1 in 5 items has any.
 */
export const ARCHIVE_STYLES: readonly { label: string; terms: readonly string[] }[] = [
  { label: "Popular & vocal", terms: ["popular music", "vocal"] },
  { label: "Dance band", terms: ["fox trot", "fox-trot", "waltz", "dance orchestra"] },
  { label: "Classical & orchestral", terms: ["classical", "orchestral", "symphony"] },
  { label: "Folk & world", terms: ["folk", "ethnic", "folk dance", "african", "hawaiian", "latin", "tango", "jewish"] },
  { label: "Jazz", terms: ["jazz", "dixieland", "ragtime"] },
  { label: "Polka", terms: ["polka", "oberek"] },
  { label: "Opera", terms: ["opera"] },
  { label: "Gospel & religious", terms: ["gospel", "religious", "spiritual", "sacred", "hymn"] },
  { label: "Country", terms: ["country", "hillbilly", "western", "cowboy", "bluegrass"] },
  { label: "Novelty & comedy", terms: ["novelty", "comedy", "comic song"] },
  { label: "Blues", terms: ["blues"] },
  { label: "Marches & brass", terms: ["march", "band"] },
  { label: "Library music", terms: ["library music"] },
  { label: "Children's", terms: ["children"] },
  { label: "Christmas", terms: ["christmas"] },
  { label: "Sound effects", terms: ["sound effects", "descriptive"] },
];

/** The style the filters dig with: null for any style, an unknown one, or a crate without styles. */
export function archiveStyle(filters: { collection: string; style: string }): (typeof ARCHIVE_STYLES)[number] | null {
  if (!filters.style || !archiveCrate(filters.collection).is78) return null;
  return ARCHIVE_STYLES.find((s) => s.label === filters.style) ?? null;
}

/** "1970s" -> [1970, 1979]; null for "" or anything else. */
export function decadeRange(decade: string): [number, number] | null {
  const m = /^(\d{3}0)s$/.exec(decade);
  if (!m) return null;
  const start = Number(m[1]);
  return [start, start + 9];
}

/** Europeana countries with at least 10 open MP3 sound items (counted December 2026). */
export const EUROPEANA_COUNTRIES: readonly string[] = [
  "Finland", "Germany", "Hungary", "Ireland", "Netherlands", "Poland", "Romania", "Spain", "Sweden",
];

/** Freesound length limits, in seconds as strings; "" for any length. */
export const FREESOUND_LENGTHS: readonly { value: string; label: string }[] = [
  { value: "", label: "Any length" },
  { value: "5", label: "Up to 5 s" },
  { value: "30", label: "Up to 30 s" },
  { value: "120", label: "Up to 2 min" },
  { value: "600", label: "Up to 10 min" },
];
