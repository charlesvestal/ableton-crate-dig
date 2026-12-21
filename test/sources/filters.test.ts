import { describe, expect, it } from "vitest";
import {
  ARCHIVE_COLLECTIONS,
  ARCHIVE_STYLES,
  archiveCrate,
  archiveStyle,
  COUNTRIES,
  COUNTRY_GROUPS,
  EUROPEANA_COUNTRIES,
  FREESOUND_LENGTHS,
  GENRES,
  decadeRange,
} from "../../src/sources/filters.js";

describe("filters", () => {
  it("has the 15 Discogs genres", () => {
    expect(GENRES).toHaveLength(15);
    expect(GENRES).toContain("Funk / Soul");
    expect(GENRES).toContain("Folk, World, & Country");
  });

  it("has no 'Any' entries (\"\" means any)", () => {
    expect(GENRES).not.toContain("Any");
    expect(COUNTRIES).not.toContain("Any");
  });

  it("has countries, flat and grouped by region", () => {
    expect(COUNTRIES).toContain("US");
    expect(COUNTRIES).toContain("Jamaica");
    expect(COUNTRY_GROUPS.map((g) => g.region)).toEqual(["Americas", "Europe", "Africa", "Asia", "Oceania"]);
    expect(COUNTRIES).toEqual(COUNTRY_GROUPS.flatMap((g) => g.countries));
  });

  it("has the archive.org crates, Great 78 first; only it holds 78s", () => {
    expect(ARCHIVE_COLLECTIONS.map((c) => [c.id, c.label, c.is78])).toEqual([
      ["georgeblood", "Great 78 Project", true],
      ["netlabels", "Netlabels (CC)", false],
      ["oldtimeradio", "Old-time radio", false],
      ["soundeffects", "Archive sound effects", false],
    ]);
  });

  it("searches a collection, or the sound effects crate's own query", () => {
    expect(archiveCrate("netlabels").query).toBeUndefined();
    expect(archiveCrate("soundeffects").query).toContain('subject:"field recording"');
  });

  it("falls back to Great 78 for a crate that no longer exists", () => {
    expect(archiveCrate("78rpm_bostonpubliclibrary").id).toBe("georgeblood");
    expect(archiveCrate("78rpm").id).toBe("georgeblood");
    expect(archiveCrate("").id).toBe("georgeblood");
    expect(archiveCrate("netlabels").id).toBe("netlabels");
  });

  it("has the 78s styles, each with subject terms", () => {
    expect(ARCHIVE_STYLES.map((s) => s.label)).toEqual([
      "Popular & vocal", "Dance band", "Classical & orchestral", "Folk & world", "Jazz", "Polka", "Opera",
      "Gospel & religious", "Country", "Novelty & comedy", "Blues", "Marches & brass", "Library music",
      "Children's", "Christmas", "Sound effects",
    ]);
    expect(ARCHIVE_STYLES.find((s) => s.label === "Jazz")?.terms).toEqual(["jazz", "dixieland", "ragtime"]);
    for (const s of ARCHIVE_STYLES) expect(s.terms.length).toBeGreaterThan(0);
  });

  it("uses a style only in a 78s crate", () => {
    expect(archiveStyle({ collection: "georgeblood", decade: "", word: "", style: "Jazz" })?.label).toBe("Jazz");
    expect(archiveStyle({ collection: "netlabels", decade: "", word: "", style: "Jazz" })).toBeNull();
    expect(archiveStyle({ collection: "georgeblood", decade: "", word: "", style: "" })).toBeNull();
    expect(archiveStyle({ collection: "georgeblood", decade: "", word: "", style: "Vaporwave" })).toBeNull();
  });

  it("turns a decade into a year range", () => {
    expect(decadeRange("1970s")).toEqual([1970, 1979]);
    expect(decadeRange("1900s")).toEqual([1900, 1909]);
    expect(decadeRange("")).toBeNull();
    expect(decadeRange("seventies")).toBeNull();
  });

  it("has Europeana countries", () => {
    expect(EUROPEANA_COUNTRIES).toContain("Romania");
    // France and Latvia only had records from providers that block downloads.
    expect(EUROPEANA_COUNTRIES).not.toContain("France");
    expect(EUROPEANA_COUNTRIES).not.toContain("Latvia");
    expect(EUROPEANA_COUNTRIES).toContain("Romania");
    expect(EUROPEANA_COUNTRIES).not.toContain("Any");
    expect([...EUROPEANA_COUNTRIES].sort()).toEqual([...EUROPEANA_COUNTRIES]);
  });

  it("has Freesound lengths, 'any' first", () => {
    expect(FREESOUND_LENGTHS.map((l) => l.value)).toEqual(["", "5", "30", "120", "600"]);
    expect(FREESOUND_LENGTHS[0].label).toBe("Any length");
    expect(FREESOUND_LENGTHS[1].label).toBe("Up to 5 s");
  });
});
