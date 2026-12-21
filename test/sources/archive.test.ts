import { describe, expect, it } from "vitest";
import {
  archiveSearchUrl,
  metadataUrl,
  parseArchiveItem,
  parseArchiveSearch,
} from "../../src/sources/archive.js";
import { fixture } from "../fixtures.js";

const ID = "78_play-to-me-gypsy_troise-and-his-mandoliers-kennedy-vacek_gbia0538276a";

function query(url: string): string {
  const m = /[?&]q=([^&]*)/.exec(url);
  return m ? decodeURIComponent(m[1]) : "";
}

describe("archiveSearchUrl", () => {
  it("searches the collection's audio items", () => {
    const url = archiveSearchUrl({ collection: "georgeblood", decade: "", word: "", style: "" }, 1, 1);
    expect(url.startsWith("https://archive.org/advancedsearch.php?")).toBe(true);
    expect(query(url)).toBe("collection:georgeblood AND mediatype:audio");
    expect(url).toContain("rows=1");
    expect(url).toContain("page=1");
    expect(url).toContain("output=json");
    for (const f of ["identifier", "title", "creator", "year", "date", "publisher"]) {
      expect(url).toContain(`fl%5B%5D=${f}`);
    }
    expect(url).not.toContain("sort");
  });

  it("adds the decade and the word", () => {
    const url = archiveSearchUrl({ collection: "georgeblood", decade: "1930s", word: "blues", style: "" }, 42, 1);
    expect(query(url)).toBe(
      'collection:georgeblood AND mediatype:audio AND year:[1930 TO 1939] AND (subject:"blues" OR title:"blues")',
    );
    expect(url).toContain("page=42");
  });

  it("drops quotes from the word", () => {
    const url = archiveSearchUrl({ collection: "georgeblood", decade: "", word: ' "mambo" ', style: "" }, 1, 1);
    expect(query(url)).toContain('(subject:"mambo" OR title:"mambo")');
  });

  it("adds the style's subject terms in a 78s crate", () => {
    const url = archiveSearchUrl({ collection: "georgeblood", decade: "", word: "", style: "Jazz" }, 1, 1);
    expect(query(url)).toBe(
      'collection:georgeblood AND mediatype:audio AND (subject:"jazz" OR subject:"dixieland" OR subject:"ragtime")',
    );
    const both = archiveSearchUrl({ collection: "georgeblood", decade: "1920s", word: "love", style: "Blues" }, 1, 1);
    expect(query(both)).toBe(
      'collection:georgeblood AND mediatype:audio AND year:[1920 TO 1929] AND (subject:"blues") AND (subject:"love" OR title:"love")',
    );
  });

  it("leaves out a style in a crate without styles", () => {
    const url = archiveSearchUrl({ collection: "netlabels", decade: "", word: "", style: "Jazz" }, 1, 1);
    expect(query(url)).toBe("collection:netlabels AND mediatype:audio");
  });

  it("adds a sort when given", () => {
    const url = archiveSearchUrl({ collection: "georgeblood", decade: "", word: "", style: "" }, 1, 1, "identifier desc");
    expect(url).toContain("sort%5B%5D=identifier%20desc");
  });
});

describe("parseArchiveSearch", () => {
  it("reads the total and identifiers", () => {
    const r = parseArchiveSearch(fixture("archive-search.json"));
    expect(r.total).toBe(7490);
    expect(r.identifiers[0]).toBe(ID);
    expect(r.identifiers).toHaveLength(3);
  });

  it("copes with junk", () => {
    expect(parseArchiveSearch(null)).toEqual({ total: 0, identifiers: [] });
    expect(parseArchiveSearch({ response: { numFound: 3, docs: [{}, { identifier: 5 }] } })).toEqual({
      total: 3,
      identifiers: [],
    });
  });
});

describe("metadataUrl", () => {
  it("builds the metadata URL", () => {
    expect(metadataUrl("a b")).toBe("https://archive.org/metadata/a%20b");
  });
});

describe("parseArchiveItem", () => {
  it("parses the saved item", () => {
    const r = parseArchiveItem(fixture("archive-metadata.json"));
    expect(r).toEqual({
      source: "archive",
      id: ID,
      artist: "TROISE AND HIS MANDOLIERS",
      title: "PLAY TO ME, GYPSY",
      year: "1934",
      label: "Rex",
      cover: `https://archive.org/download/${ID}/__ia_thumb.jpg`,
      pageUrl: `https://archive.org/details/${ID}`,
      audioUrl: `https://archive.org/download/${ID}/${encodeURIComponent("PLAY TO ME, GYPSY - TROISE AND HIS MANDOLIERS.mp3")}`,
    });
  });

  it("takes a string creator, the year from the date, and any .mp3", () => {
    const r = parseArchiveItem({
      metadata: { identifier: "x", creator: "Bessie Smith", title: "Blues", date: "1925-03-01", publisher: ["Columbia"] },
      files: [
        { name: "x.flac", format: "Flac" },
        { name: "side a.MP3", format: "128Kbps MP3" },
      ],
    });
    expect(r?.artist).toBe("Bessie Smith");
    expect(r?.year).toBe("1925");
    expect(r?.label).toBe("Columbia");
    expect(r?.audioUrl).toBe("https://archive.org/download/x/side%20a.MP3");
    expect(r?.cover).toBe("https://archive.org/services/img/x");
  });

  it("prefers the VBR MP3", () => {
    const r = parseArchiveItem({
      metadata: { identifier: "x", title: "T" },
      files: [
        { name: "a_64kb.mp3", format: "64Kbps MP3" },
        { name: "a.mp3", format: "VBR MP3" },
      ],
    });
    expect(r?.audioUrl).toBe("https://archive.org/download/x/a.mp3");
    expect(r?.artist).toBe("");
    expect(r?.year).toBe("");
    expect(r?.label).toBe("");
  });

  it("returns null without an MP3", () => {
    const r = parseArchiveItem({
      metadata: { identifier: "x", title: "T" },
      files: [{ name: "a.flac", format: "Flac" }],
    });
    expect(r).toBeNull();
  });

  it("returns null for junk", () => {
    expect(parseArchiveItem(null)).toBeNull();
    expect(parseArchiveItem({})).toBeNull();
  });
});

describe("archive titles", () => {
  const item = (title: string) =>
    parseArchiveItem({
      metadata: { identifier: "x", title, creator: "Brass Orchestra" },
      files: [{ name: "x.mp3", format: "VBR MP3" }],
    });
  it("drops quotes around the whole title", () => {
    expect(item('"The Glory of the Yankee Navy March"')?.title).toBe("The Glory of the Yankee Navy March");
  });
  it("keeps quotes inside a title", () => {
    expect(item('Song of "Home"')?.title).toBe('Song of "Home"');
  });
});

describe("parseArchiveItem in a 78s crate", () => {
  it("notes the crate and keeps the first VBR MP3", () => {
    const r = parseArchiveItem(fixture("archive-metadata.json"), { collection: "georgeblood", random: () => 0.99 });
    expect(r?.collection).toBe("georgeblood");
    expect(r?.title).toBe("PLAY TO ME, GYPSY");
    expect(r?.audioUrl).toBe(
      `https://archive.org/download/${ID}/${encodeURIComponent("PLAY TO ME, GYPSY - TROISE AND HIS MANDOLIERS.mp3")}`,
    );
    expect(r?.detail).toBeUndefined();
  });
});

describe("parseArchiveItem for albums and series (Netlabels, Old-time radio)", () => {
  const NET = "AthmosfearSoundcontrolTheDogAteMyGuitar";
  const OTR = "b2beb225-4503-4e57-b522-7706550c4ad9";

  it("picks a random track of a Netlabels album, with its title, the album and the licence", () => {
    const r = parseArchiveItem(fixture("archive-netlabels.json"), { collection: "netlabels", random: () => 0 });
    expect(r).toEqual({
      source: "archive",
      id: NET,
      artist: "Athmosfear Soundcontrol",
      title: "Earthghost in the Hellshell",
      year: "2013",
      label: "",
      detail: "The Dog Ate My Guitar · CC BY-NC-ND 3.0 · 3:00",
      license: "http://creativecommons.org/licenses/by-nc-nd/3.0/",
      cover: `https://archive.org/download/${NET}/__ia_thumb.jpg`,
      pageUrl: `https://archive.org/details/${NET}`,
      audioUrl: `https://archive.org/download/${NET}/1.AthmosfearSoundcontrol-EarthghostInTheHellshell.mp3`,
      collection: "netlabels",
    });
  });

  it("can pick any track", () => {
    const last = parseArchiveItem(fixture("archive-netlabels.json"), { collection: "netlabels", random: () => 0.99 });
    expect(last?.title).toBe("Feartone");
    expect(last?.audioUrl).toMatch(/7\.AthmosfearSoundcontrol-Feartone\.mp3$/);
    const middle = parseArchiveItem(fixture("archive-netlabels.json"), { collection: "netlabels", random: () => 0.5 });
    expect(middle?.title).toBe("Demonic Bastard");
  });

  it("picks a random MP3 of an old-time radio item; no licence there", () => {
    const r = parseArchiveItem(fixture("archive-oldtimeradio.json"), { collection: "oldtimeradio", random: () => 0.99 });
    expect(r).toMatchObject({
      id: OTR,
      artist: "",
      title: "Incident At Apogee-1964-08-28",
      year: "1964",
      detail: "Theater Five · 20:07",
      collection: "oldtimeradio",
      audioUrl: `https://archive.org/download/${OTR}/ffa307080e8f9d54060564b3eb75bb0ecab1164eda8ec40fba3c1518af8c6bc5.mp3`,
    });
    expect(r?.license).toBeUndefined();
  });

  it("uses the item title when the file has none, and the item title as the album when the file names none", () => {
    const r = parseArchiveItem(
      {
        metadata: { identifier: "x", title: "My Album", creator: "Band", licenseurl: "https://creativecommons.org/licenses/by/4.0/" },
        files: [{ name: "a.mp3", format: "VBR MP3" }],
      },
      { collection: "netlabels", random: () => 0 },
    );
    expect(r?.title).toBe("My Album");
    expect(r?.detail).toBe("CC BY 4.0");
    const titled = parseArchiveItem(
      { metadata: { identifier: "x", title: "My Album" }, files: [{ name: "a.mp3", format: "VBR MP3", title: "Song", length: "01:02" }] },
      { collection: "netlabels", random: () => 0 },
    );
    expect(titled?.title).toBe("Song");
    expect(titled?.detail).toBe("My Album · 1:02");
  });

  it("leaves out a length of 0 and an album that is the title (a one-track release)", () => {
    const r = parseArchiveItem(
      { metadata: { identifier: "x", title: "Lime Kilns" }, files: [{ name: "a.mp3", format: "VBR MP3", title: "Lime Kilns", album: "Lime Kilns", length: "0" }] },
      { collection: "netlabels", random: () => 0 },
    );
    expect(r?.title).toBe("Lime Kilns");
    expect(r?.detail).toBe("");
  });

  it("prefers VBR MP3s, else original MP3s over derived ones", () => {
    const files = [
      { name: "a_64kb.mp3", format: "64Kbps MP3", source: "derivative" },
      { name: "a.mp3", format: "MP3", source: "original" },
      { name: "b.mp3", format: "MP3", source: "original" },
    ];
    const pick = (random: number) =>
      parseArchiveItem({ metadata: { identifier: "x", title: "T" }, files }, { collection: "netlabels", random: () => random })?.audioUrl;
    expect(pick(0)).toBe("https://archive.org/download/x/a.mp3");
    expect(pick(0.99)).toBe("https://archive.org/download/x/b.mp3");
    const vbr = [...files, { name: "c.mp3", format: "VBR MP3" }];
    expect(
      parseArchiveItem({ metadata: { identifier: "x", title: "T" }, files: vbr }, { collection: "oldtimeradio", random: () => 0 })?.audioUrl,
    ).toBe("https://archive.org/download/x/c.mp3");
  });

  it("returns null for an album with no MP3 (a ZIP only)", () => {
    const r = parseArchiveItem(
      { metadata: { identifier: "x", title: "T" }, files: [{ name: "x.zip", format: "ZIP" }] },
      { collection: "netlabels", random: () => 0 },
    );
    expect(r).toBeNull();
  });
});

describe("the sound effects crate", () => {
  const SFX = '(subject:"sound effects" OR subject:"sound effect" OR subject:"sfx" OR subject:"field recording") AND -collection:frameworkradio';
  const base = { collection: "soundeffects", decade: "", word: "", style: "" };

  it("searches sound effects and field recordings across archive.org, without Framework radio's hour-long shows", () => {
    expect(query(archiveSearchUrl(base, 1, 1))).toBe(`${SFX} AND mediatype:audio`);
  });

  it("adds words, and keeps to CC0 and the Public Domain Mark when asked", () => {
    const url = archiveSearchUrl({ ...base, words: ["rain"], publicDomain: true }, 1, 1);
    expect(query(url)).toBe(`${SFX} AND mediatype:audio AND licenseurl:(*publicdomain\\/zero* OR *publicdomain\\/mark*) AND "rain"`);
  });

  it("parses a field recording: the item title when the file title is only a code, the licence and the length", () => {
    const r = parseArchiveItem(fixture("archive-sfx-aporee.json"), { collection: "soundeffects", random: () => 0 });
    expect(r).toMatchObject({
      source: "archive",
      id: "aporee_16532_19634",
      artist: "OR poiesis",
      title: "all the mornings of the ... - feb 11 2013 mon",
      year: "2013",
      detail: "Public Domain Mark · 0:31",
      license: "http://creativecommons.org/publicdomain/mark/1.0/",
      audioUrl: "https://archive.org/download/aporee_16532_19634/feb1120138331.mp3",
      collection: "soundeffects",
    });
  });

  it("parses a sound effect with no creator or licence", () => {
    const r = parseArchiveItem(fixture("archive-sfx-bubbles.json"), { collection: "soundeffects", random: () => 0 });
    expect(r).toMatchObject({ id: "bubbles_202602", artist: "", title: "bubbles", detail: "0:05", collection: "soundeffects" });
    expect(r?.license).toBeUndefined();
  });

  it("picks only files no longer than the most seconds, and none when every file is longer or of unknown length", () => {
    const item = {
      metadata: { identifier: "x", title: "Sounds" },
      files: [
        { name: "long.mp3", format: "VBR MP3", title: "Long", length: "03:00" },
        { name: "short.mp3", format: "VBR MP3", title: "Short", length: "12.5" },
        { name: "unknown.mp3", format: "VBR MP3", title: "Unknown" },
      ],
    };
    expect(parseArchiveItem(item, { collection: "soundeffects", random: () => 0.99, maxSeconds: 120 })?.title).toBe("Short");
    expect(parseArchiveItem(item, { collection: "soundeffects", random: () => 0, maxSeconds: 10 })).toBeNull();
  });
});
