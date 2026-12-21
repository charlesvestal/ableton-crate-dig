import { describe, expect, it } from "vitest";
import { CRATE_SOURCES, defaultSettings, type CrateSource, type RecordFilters, type Settings, type SoundFilters } from "../../src/model.js";
import {
  countryWord,
  MODE_SOURCES,
  modeOf,
  RADIO_GENRE,
  RECORD_COUNTRIES,
  RECORD_DECADES,
  RECORD_GENRES,
  setFilterLabels,
  sizeKey,
  SOUND_LICENSES,
  SOURCE_LABELS,
  sourceQuery,
  splitTerms,
  takesPart,
} from "../../src/sources/combined.js";
import { GENRES } from "../../src/sources/filters.js";

function records(over: Partial<RecordFilters> = {}): Settings {
  const s = defaultSettings();
  s.records = { ...s.records, ...over };
  return s;
}
function sounds(over: Partial<SoundFilters> = {}): Settings {
  const s = defaultSettings();
  s.mode = "sounds";
  s.sounds = { ...s.sounds, ...over };
  return s;
}
/** The filters a source gets for these settings. */
function mapped(source: CrateSource, settings: Settings): Record<string, unknown> {
  return sourceQuery(source, settings).filters as unknown as Record<string, unknown>;
}

describe("the crates", () => {
  it("mixes five music sources and Old-time radio in Records, and Freesound and two sound sources in Sounds", () => {
    expect(MODE_SOURCES.records).toEqual(["archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio"]);
    expect(MODE_SOURCES.sounds).toEqual(["freesound", "archivesfx", "europeanasounds"]);
    expect([...MODE_SOURCES.records, ...MODE_SOURCES.sounds].sort()).toEqual([...CRATE_SOURCES].sort());
    expect(modeOf("freesound")).toBe("sounds");
    expect(modeOf("archivesfx")).toBe("sounds");
    expect(modeOf("europeanasounds")).toBe("sounds");
    expect(modeOf("radio")).toBe("records");
  });

  it("names each source", () => {
    expect(SOURCE_LABELS).toEqual({
      archive78: "Archive 78s",
      netlabels: "Netlabels",
      europeana: "Europeana",
      discogs: "Discogs",
      wikimedia: "Wikimedia Commons",
      radio: "Old-time radio",
      freesound: "Freesound",
      archivesfx: "Archive sound effects",
      europeanasounds: "Europeana sounds",
    });
  });

  it("has the shared filter lists", () => {
    expect(RECORD_DECADES[0]).toBe("1900s");
    expect(RECORD_DECADES.at(-1)).toBe("2020s");
    expect(RECORD_GENRES.map((g) => g.label)).toEqual([
      "Blues", "Classical", "Electronic", "Folk/World/Country", "Funk/Soul", "Hip Hop", "Jazz", "Latin", "Pop",
      "Reggae", "Rock", "Stage & Screen", "Radio",
    ]);
    // Every genre but Radio is a Discogs genre and has a search word.
    for (const g of RECORD_GENRES.filter((g) => g.label !== RADIO_GENRE)) {
      expect(GENRES).toContain(g.discogs);
      expect(g.word).toBeTruthy();
    }
    expect(RECORD_COUNTRIES).toContain("Brazil");
    expect(SOUND_LICENSES.map((l) => l.value)).toEqual(["", "pd"]);
  });

  it("splits additional terms into words", () => {
    expect(splitTerms(' ska,  "mambo" cuban ')).toEqual(["ska", "mambo", "cuban"]);
    expect(splitTerms("")).toEqual([]);
  });
});

describe("which sources take part", () => {
  it("leaves Old-time radio out of every genre but Radio, and digs only it with Radio", () => {
    for (const genre of ["", ...RECORD_GENRES.map((g) => g.label)]) {
      const s = records({ genre });
      const taking = MODE_SOURCES.records.filter((source) => takesPart(source, s));
      if (genre === RADIO_GENRE) expect(taking).toEqual(["radio"]);
      else expect(taking).toEqual(["archive78", "netlabels", "europeana", "discogs", "wikimedia"]);
    }
  });

  it("keeps each mode's sources to that mode", () => {
    expect(takesPart("freesound", records())).toBe(false);
    expect(takesPart("discogs", sounds())).toBe(false);
    expect(takesPart("freesound", sounds())).toBe(true);
  });

  it("keeps Freesound under public domain only (it has CC0)", () => {
    expect(takesPart("freesound", sounds({ license: "pd" }))).toBe(true);
  });

  it("digs every Sounds source with no filters", () => {
    expect(MODE_SOURCES.sounds.filter((source) => takesPart(source, sounds()))).toEqual(["freesound", "archivesfx", "europeanasounds"]);
  });

  it("keeps Archive sound effects under public domain only, and leaves Europeana sounds out (none of its items are)", () => {
    expect(MODE_SOURCES.sounds.filter((source) => takesPart(source, sounds({ license: "pd" })))).toEqual(["freesound", "archivesfx"]);
  });

  it("keeps Archive sound effects for lengths of 2 minutes and more, and leaves Europeana sounds out of any length", () => {
    const taking = (maxSeconds: string) => MODE_SOURCES.sounds.filter((source) => takesPart(source, sounds({ maxSeconds })));
    expect(taking("5")).toEqual(["freesound"]);
    expect(taking("30")).toEqual(["freesound"]);
    expect(taking("120")).toEqual(["freesound", "archivesfx"]);
    expect(taking("600")).toEqual(["freesound", "archivesfx"]);
  });
});

describe("Decade", () => {
  const s = records({ decade: "1950s" });
  it("is each Records source's own year filter, or Commons' decade category", () => {
    for (const source of ["archive78", "netlabels", "radio", "europeana", "discogs", "wikimedia"] as const) {
      expect(mapped(source, source === "radio" ? records({ decade: "1950s", genre: "Radio" }) : s).decade).toBe("1950s");
    }
  });
  it("adds no search word anywhere", () => {
    for (const source of MODE_SOURCES.records) expect(JSON.stringify(mapped(source, s))).not.toMatch(/"words":\[[^\]]*1950s/);
  });
});

describe("Genre", () => {
  it("is Discogs' exact genre, without a search word", () => {
    expect(mapped("discogs", records({ genre: "Funk/Soul" }))).toEqual({ genre: "Funk / Soul", style: "", decade: "", country: "", query: "" });
    expect(mapped("discogs", records({ genre: "Folk/World/Country" })).genre).toBe("Folk, World, & Country");
    for (const g of RECORD_GENRES.filter((g) => g.label !== RADIO_GENRE)) {
      expect(mapped("discogs", records({ genre: g.label })).genre).toBe(g.discogs);
    }
  });

  it("is Great 78's style tags where they correspond, otherwise a word", () => {
    const jazz = mapped("archive78", records({ genre: "Jazz" }));
    expect(jazz.subjects).toEqual(["jazz", "dixieland", "ragtime"]);
    expect(jazz.words).toEqual([]);
    expect(mapped("archive78", records({ genre: "Blues" })).subjects).toEqual(["blues"]);
    expect(mapped("archive78", records({ genre: "Classical" })).subjects).toEqual(["classical", "orchestral", "symphony", "opera"]);
    const folk = mapped("archive78", records({ genre: "Folk/World/Country" })).subjects as string[];
    expect(folk).toContain("folk");
    expect(folk).toContain("hillbilly");
    expect(mapped("archive78", records({ genre: "Latin" })).subjects).toEqual(
      expect.arrayContaining(["latin", "tango", "rumba", "mambo"]),
    );
    expect(mapped("archive78", records({ genre: "Pop" })).subjects).toEqual(["popular music", "vocal"]);
    const rock = mapped("archive78", records({ genre: "Rock" }));
    expect(rock.subjects).toEqual([]);
    expect(rock.words).toEqual(["rock"]);
    expect(mapped("archive78", records({ genre: "Hip Hop" })).words).toEqual(["hip hop"]);
  });

  it("is a search word in Netlabels and Europeana", () => {
    for (const source of ["netlabels", "europeana"] as const) {
      expect(mapped(source, records({ genre: "Jazz" })).words).toEqual(["jazz"]);
      expect(mapped(source, records({ genre: "Funk/Soul" })).words).toEqual(["soul"]);
      expect(mapped(source, records({ genre: "Stage & Screen" })).words).toEqual(["soundtrack"]);
    }
    expect(mapped("netlabels", records({ genre: "Jazz" })).subjects).toEqual([]);
  });

  it("is Wikimedia Commons' genre category where it has one, otherwise a word", () => {
    // A Swedish archive's name ("… Folk Music and Jazz Research") is on thousands of Commons files, so words match too much.
    expect(mapped("wikimedia", records({ genre: "Jazz" }))).toMatchObject({ category: "Audio files of jazz music", words: [] });
    expect(mapped("wikimedia", records({ genre: "Folk/World/Country" })).category).toBe("Audio files of folk music");
    const withCategory = RECORD_GENRES.filter((g) => g.commons).map((g) => g.label);
    expect(withCategory).toEqual(["Classical", "Electronic", "Folk/World/Country", "Hip Hop", "Jazz", "Pop", "Rock"]);
    for (const genre of ["Blues", "Funk/Soul", "Latin", "Reggae", "Stage & Screen"]) {
      const f = mapped("wikimedia", records({ genre }));
      expect(f.category).toBeUndefined();
      expect(f.words).toEqual([RECORD_GENRES.find((g) => g.label === genre)!.word]);
    }
  });

  it("Radio adds no word to Old-time radio", () => {
    expect(mapped("radio", records({ genre: "Radio" }))).toMatchObject({ collection: "oldtimeradio", subjects: [], words: [] });
  });
});

describe("Country", () => {
  it("is Discogs' exact country", () => {
    expect(mapped("discogs", records({ country: "Brazil" })).country).toBe("Brazil");
    expect(mapped("discogs", records({ country: "UK" })).country).toBe("UK");
  });

  it("is Europeana's exact country where it has one, otherwise a word", () => {
    expect(mapped("europeana", records({ country: "Romania" }))).toMatchObject({ country: "Romania", words: [] });
    expect(mapped("europeana", records({ country: "Brazil" }))).toMatchObject({ country: "", words: ["Brazil"] });
    expect(mapped("europeana", records({ country: "US" }))).toMatchObject({ country: "", words: ["United States"] });
  });

  it("is a search word in the archive.org crates and Wikimedia Commons", () => {
    for (const source of ["archive78", "netlabels", "wikimedia"] as const) {
      expect(mapped(source, records({ country: "Brazil" })).words).toEqual(["Brazil"]);
      expect(mapped(source, records({ country: "UK" })).words).toEqual(["United Kingdom"]);
    }
    expect(mapped("radio", records({ genre: "Radio", country: "US" })).words).toEqual(["United States"]);
    expect(countryWord("Trinidad & Tobago")).toBe("Trinidad");
    expect(countryWord("Japan")).toBe("Japan");
  });
});

describe("Additional terms", () => {
  const s = records({ terms: "ska  mambo" });
  it("go into every source's search", () => {
    expect(mapped("discogs", s).query).toBe("ska mambo");
    for (const source of ["archive78", "netlabels", "europeana", "wikimedia"] as const) {
      expect(mapped(source, s).words).toEqual(["ska", "mambo"]);
    }
    expect(mapped("radio", records({ genre: "Radio", terms: "shadow" })).words).toEqual(["shadow"]);
  });

  it("follow the genre and country words", () => {
    expect(mapped("europeana", records({ genre: "Jazz", country: "Brazil", terms: "live" })).words).toEqual(["jazz", "Brazil", "live"]);
    expect(mapped("wikimedia", records({ genre: "Blues", country: "Brazil", terms: "live" })).words).toEqual(["blues", "Brazil", "live"]);
  });
});

describe("fixed parts of each source", () => {
  it("keeps Europeana and Wikimedia Commons to music, and Commons to public domain", () => {
    expect(mapped("europeana", records()).music).toBe(true);
    expect(mapped("wikimedia", records())).toMatchObject({ music: true, license: "pd" });
  });

  it("digs each archive.org source in its crate", () => {
    expect(mapped("archive78", records()).collection).toBe("georgeblood");
    expect(mapped("netlabels", records()).collection).toBe("netlabels");
    expect(mapped("radio", records({ genre: "Radio" })).collection).toBe("oldtimeradio");
  });
});

describe("Sounds filters on Freesound", () => {
  it("maps terms, length and licence", () => {
    expect(mapped("freesound", sounds({ terms: "drum, kick", maxSeconds: "5", license: "pd" }))).toEqual({
      word: "drum kick",
      maxSeconds: "5",
      license: "cc0",
    });
    expect(mapped("freesound", sounds())).toEqual({ word: "", maxSeconds: "", license: "" });
  });
});

describe("Sounds filters on Archive sound effects", () => {
  it("digs the sound effects crate with the terms as words", () => {
    expect(mapped("archivesfx", sounds({ terms: "rain, thunder" }))).toEqual({
      collection: "soundeffects",
      decade: "",
      word: "",
      style: "",
      words: ["rain", "thunder"],
    });
  });

  it("maps public domain only and the length", () => {
    expect(mapped("archivesfx", sounds({ license: "pd", maxSeconds: "120" }))).toMatchObject({ publicDomain: true, maxSeconds: 120 });
  });
});

describe("Sounds filters on Europeana sounds", () => {
  it("keeps to the nature and soundscape providers, with the terms as words", () => {
    expect(mapped("europeanasounds", sounds({ terms: "bird song" }))).toEqual({
      decade: "",
      country: "",
      word: "",
      words: ["bird", "song"],
      providers: ["Naturalis Biodiversity Center", "Natural History Museum, Berlin", "Sounds of Changes"],
      crate: "sounds",
    });
  });

  it("maps public domain only to Europeana's rights filter", () => {
    expect(mapped("europeanasounds", sounds({ license: "pd" })).publicDomain).toBe(true);
  });
});

describe("messages and keys", () => {
  it("lists the filters that are set, in filter order", () => {
    expect(setFilterLabels(records({ decade: "1950s", genre: "Jazz", country: "Brazil", terms: "ska" }))).toEqual([
      "1950s", "Jazz", "Brazil", '"ska"',
    ]);
    expect(setFilterLabels(records())).toEqual([]);
    expect(setFilterLabels(sounds({ terms: "drum", maxSeconds: "30", license: "pd" }))).toEqual([
      '"drum"', "Up to 30 s", "Public domain & CC0 only",
    ]);
  });

  it("keys crate sizes by source and its filters", () => {
    const jazz = records({ genre: "Jazz" });
    expect(sizeKey("discogs", sourceQuery("discogs", jazz))).toBe(sizeKey("discogs", sourceQuery("discogs", jazz)));
    expect(sizeKey("discogs", sourceQuery("discogs", jazz))).not.toBe(sizeKey("discogs", sourceQuery("discogs", records())));
    expect(sizeKey("archive78", sourceQuery("archive78", jazz))).not.toBe(sizeKey("netlabels", sourceQuery("netlabels", jazz)));
  });
});
