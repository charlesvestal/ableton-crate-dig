import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CRATE_SOURCES, MODES, SOURCES, VERSION } from "../src/model.js";

describe("model", () => {
  it("has the version in manifest.json and package.json (Wikimedia's Api-User-Agent names it)", () => {
    const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).version;
    expect(VERSION).toBe(read("manifest.json"));
    expect(VERSION).toBe(read("package.json"));
  });
  it("lists the record sources, the modes and the crate sources", () => {
    expect(SOURCES).toEqual(["archive", "europeana", "discogs", "freesound", "wikimedia"]);
    expect(MODES).toEqual(["records", "sounds"]);
    expect(CRATE_SOURCES).toEqual(["archive78", "netlabels", "europeana", "discogs", "wikimedia", "radio", "freesound", "archivesfx", "europeanasounds"]);
  });
});
