import { describe, expect, it } from "vitest";
import { metadataArgs, recordTags } from "../src/metadata.js";
import type { DigRecord } from "../src/model.js";

const netlabel: DigRecord = {
  source: "archive",
  id: "rel",
  artist: "Some Artist",
  title: "Track \"One\"; & more",
  year: "2009-04-01",
  label: "Some Netlabel",
  pageUrl: "https://archive.org/details/rel",
  audioUrl: "https://archive.org/download/rel/01.mp3",
  collection: "netlabels",
  license: "http://creativecommons.org/licenses/by-nc-sa/3.0/",
};
const discogs: DigRecord = {
  source: "discogs",
  id: "1",
  artist: "Band",
  title: "Album",
  year: "1977",
  label: "",
  pageUrl: "https://www.discogs.com/master/1",
  youtubeId: "abc123",
};

describe("recordTags", () => {
  it("gives title, artist, year, label as album, the page and provider as comment, and the licence", () => {
    expect(recordTags(netlabel)).toEqual([
      ["title", "Track \"One\"; & more"],
      ["artist", "Some Artist"],
      ["date", "2009"],
      ["album", "Some Netlabel"],
      ["comment", "https://archive.org/details/rel · via Netlabels"],
      ["copyright", "CC BY-NC-SA 3.0 http://creativecommons.org/licenses/by-nc-sa/3.0/"],
    ]);
  });
  it("adds the YouTube link for Discogs, uses the provider as album without a label, and leaves out what is missing", () => {
    expect(recordTags(discogs)).toEqual([
      ["title", "Album"],
      ["artist", "Band"],
      ["date", "1977"],
      ["album", "Discogs"],
      ["comment", "https://www.discogs.com/master/1 · via Discogs · YouTube https://www.youtube.com/watch?v=abc123"],
    ]);
    expect(recordTags({ ...discogs, year: "", artist: " " }).map(([k]) => k)).toEqual(["title", "album", "comment"]);
  });
  it("keeps a licence given as a name", () => {
    expect(recordTags({ ...netlabel, license: "Public domain" }).at(-1)).toEqual(["copyright", "Public domain"]);
  });
  it("drops line breaks and control characters", () => {
    expect(recordTags({ ...netlabel, title: "a\nb\u0000c" })[0]).toEqual(["title", "a b c"]);
  });
});

describe("metadataArgs", () => {
  it("passes each tag as its own -metadata argument, unescaped", () => {
    expect(metadataArgs(discogs)).toEqual([
      "-metadata", "title=Album",
      "-metadata", "artist=Band",
      "-metadata", "date=1977",
      "-metadata", "album=Discogs",
      "-metadata", "comment=https://www.discogs.com/master/1 · via Discogs · YouTube https://www.youtube.com/watch?v=abc123",
    ]);
    expect(metadataArgs(netlabel)).toContain("title=Track \"One\"; & more");
  });
});
