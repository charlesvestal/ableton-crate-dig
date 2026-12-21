import { describe, expect, it } from "vitest";
import {
  creatorName,
  europeanaSearchUrl,
  parseEuropeanaItem,
  parseEuropeanaSearch,
} from "../../src/sources/europeana.js";
import { fixture } from "../fixtures.js";

/** Every query parameter, repeated ones in order. */
function params(url: string): [string, string][] {
  const q = url.split("?")[1] ?? "";
  return q.split("&").map((part) => {
    const [k, v = ""] = part.split("=");
    return [decodeURIComponent(k), decodeURIComponent(v)];
  });
}
const values = (url: string, name: string) => params(url).filter(([k]) => k === name).map(([, v]) => v);

const ANY = { decade: "", country: "", word: "" };

describe("europeanaSearchUrl", () => {
  it("searches openly licensed MP3 sound items", () => {
    const url = europeanaSearchUrl(ANY, "KEY", 3, 1);
    expect(url.startsWith("https://api.europeana.eu/record/v2/search.json?")).toBe(true);
    expect(values(url, "wskey")).toEqual(["KEY"]);
    expect(values(url, "query")).toEqual(["*"]);
    expect(values(url, "qf")).toEqual([
      "TYPE:SOUND",
      "MIME_TYPE:audio/mpeg",
      '-DATA_PROVIDER:"National Library of France"',
      '-DATA_PROVIDER:"National Library of Latvia"',
      '-DATA_PROVIDER:"National Library of Finland"',
    ]);
    expect(values(url, "reusability")).toEqual(["open"]);
    expect(values(url, "media")).toEqual(["true"]);
    expect(values(url, "profile")).toEqual(["rich"]);
    expect(values(url, "rows")).toEqual(["3"]);
    expect(values(url, "start")).toEqual(["1"]);
    expect(values(url, "sort")).toEqual([]);
  });

  it("adds the word, the decade, the country and a sort", () => {
    const url = europeanaSearchUrl({ decade: "1930s", country: "Romania", word: " hora " }, "KEY", 1, 5, "random_42");
    expect(values(url, "query")).toEqual(["hora"]);
    expect(values(url, "qf")).toEqual([
      "TYPE:SOUND",
      "MIME_TYPE:audio/mpeg",
      '-DATA_PROVIDER:"National Library of France"',
      '-DATA_PROVIDER:"National Library of Latvia"',
      '-DATA_PROVIDER:"National Library of Finland"',
      "YEAR:[1930 TO 1939]",
      'COUNTRY:"Romania"',
    ]);
    expect(values(url, "start")).toEqual(["5"]);
    expect(values(url, "sort")).toEqual(["random_42"]);
  });

  it("drops quotes from the country", () => {
    const url = europeanaSearchUrl({ ...ANY, country: '"France"' }, "KEY", 1, 1);
    expect(values(url, "qf")).toContain('COUNTRY:"France"');
  });
});

describe("parseEuropeanaSearch", () => {
  it("reads the total and items", () => {
    const r = parseEuropeanaSearch(fixture("europeana-search.json"));
    expect(r.total).toBe(3);
    expect(r.items).toHaveLength(3);
  });

  it("copes with junk", () => {
    expect(parseEuropeanaSearch(null)).toEqual({ total: 0, items: [] });
    expect(parseEuropeanaSearch({ totalResults: "x", items: "y" })).toEqual({ total: 0, items: [] });
  });
});

describe("parseEuropeanaItem", () => {
  it("parses a saved item without a creator", () => {
    const item = fixture("europeana-search.json").items[0];
    expect(parseEuropeanaItem(item)).toEqual({
      source: "europeana",
      id: "/937/Culturalia_4324c337_c652_4147_94ac_a9d0c2589b5a",
      artist: "Romanian Radio Broadcasting Company",
      title: "Sârba și Hora din Teiș",
      year: "1930",
      label: "Romanian Radio Broadcasting Company",
      detail: "Romania · CC BY-SA 4.0",
      license: "http://creativecommons.org/licenses/by-sa/4.0/",
      cover: item.edmPreview[0],
      pageUrl: "https://www.europeana.eu/item/937/Culturalia_4324c337_c652_4147_94ac_a9d0c2589b5a",
      audioUrl:
        "https://resource.culturalia.ro/public/2000/01/01/_Z:/B-SRR/2021/Aprilie/Marta/EB-401-515_02.mp3",
    });
  });

  it("parses every item in the saved searches", () => {
    for (const name of ["europeana-search.json", "europeana-mixed.json"]) {
      for (const item of fixture(name).items) {
        const r = parseEuropeanaItem(item);
        expect(r?.audioUrl).toMatch(/^https?:\/\//);
        expect(r?.pageUrl).not.toContain("utm_");
        expect(r?.title).not.toBe("");
      }
    }
  });

  it("takes the creator's name from dcCreatorLangAware, and cuts the title at ' / '", () => {
    const items = fixture("europeana-mixed.json").items;
    const bruant = parseEuropeanaItem(items.find((i: any) => i.id.includes("cb421531944")));
    expect(bruant).toMatchObject({
      artist: "Aristide Bruant",
      title: "Serrez vos rangs",
      year: "",
      label: "National Library of France",
      detail: "France · Public Domain Mark",
    });
  });

  it("uses the first language when there is no 'def'", () => {
    const items = fixture("europeana-mixed.json").items;
    const kivi = parseEuropeanaItem(items.find((i: any) => i.id.includes("doria")));
    expect(kivi).toMatchObject({ artist: "Erik Kivi", title: "Childhood home", year: "1926", detail: "Finland · Public Domain Mark" });
  });

  it("never uses a URI as the artist", () => {
    const items = fixture("europeana-mixed.json").items;
    const spain = parseEuropeanaItem(items.find((i: any) => i.id.includes("hispana")));
    expect(spain).toMatchObject({
      artist: "Digital Library of Castilla y León",
      label: "Digital Library of Castilla y León",
      title: "Una encantadora joven sostenía relación",
      year: "1978",
      detail: "Spain · CC0",
    });
  });

  it("handles missing optional fields", () => {
    const r = parseEuropeanaItem({
      id: "/1/x",
      title: ["T"],
      edmIsShownBy: ["https://a/b.mp3"],
      year: ["1121970"],
    });
    expect(r).toEqual({
      source: "europeana",
      id: "/1/x",
      artist: "",
      title: "T",
      year: "",
      label: "",
      detail: "Open licence",
      license: "",
      pageUrl: "https://www.europeana.eu/item/1/x",
      audioUrl: "https://a/b.mp3",
    });
  });

  it("keeps a guid query that isn't utm_*", () => {
    const r = parseEuropeanaItem({
      id: "/1/x",
      title: ["T"],
      edmIsShownBy: ["https://a/b.mp3"],
      guid: "https://www.europeana.eu/item/1/x?utm_source=api&lang=en&utm_campaign=k",
    });
    expect(r?.pageUrl).toBe("https://www.europeana.eu/item/1/x?lang=en");
  });

  it("returns null without audio or an id", () => {
    expect(parseEuropeanaItem({ id: "/1/x", title: ["T"] })).toBeNull();
    expect(parseEuropeanaItem({ id: "/1/x", title: ["T"], edmIsShownBy: [""] })).toBeNull();
    expect(parseEuropeanaItem({ title: ["T"], edmIsShownBy: ["https://a/b.mp3"] })).toBeNull();
    expect(parseEuropeanaItem(null)).toBeNull();
  });
});

describe("creatorName", () => {
  it.each([
    ["Bruant,\u00a0Aristide\u00a0(1851-1925).\u00a0Compositeur", "Aristide Bruant"],
    ["Wagner, Richard, 1813-1883", "Richard Wagner"],
    ["Kivi, Erik (esitt.)", "Erik Kivi"],
    ["Maria Tănase", "Maria Tănase"],
    ["Linguistic survey of India.\u00a0Éditeur scientifique", "Linguistic survey of India. Éditeur scientifique"],
    ["https://hispana.mcu.es/lod/oai:x#ent2", ""],
    ["http://data.europeana.eu/agent/123", ""],
    ["  ", ""],
  ])("%s -> %s", (raw, name) => {
    expect(creatorName(raw)).toBe(name);
  });
});

describe("Europeana sounds", () => {
  const PROVIDERS = ["Naturalis Biodiversity Center", "Natural History Museum, Berlin", "Sounds of Changes"];

  it("keeps to the given providers (Europeana ORs repeated filters on one field)", () => {
    const url = europeanaSearchUrl({ ...ANY, providers: PROVIDERS }, "KEY", 3, 1);
    expect(values(url, "qf").filter((q) => q.startsWith("DATA_PROVIDER:"))).toEqual([
      'DATA_PROVIDER:"Naturalis Biodiversity Center"',
      'DATA_PROVIDER:"Natural History Museum, Berlin"',
      'DATA_PROVIDER:"Sounds of Changes"',
    ]);
    expect(values(url, "theme")).toEqual([]);
  });

  it("keeps to public domain and CC0 with the rights filter", () => {
    expect(values(europeanaSearchUrl({ ...ANY, publicDomain: true }, "KEY", 3, 1), "qf")).toContain("RIGHTS:*publicdomain*");
    expect(values(europeanaSearchUrl(ANY, "KEY", 3, 1), "qf").some((q) => q.startsWith("RIGHTS:"))).toBe(false);
  });

  it("parses the saved sounds search: species recordings with the provider as artist", () => {
    const { total, items } = parseEuropeanaSearch(fixture("europeana-sounds.json"));
    expect(total).toBe(13424);
    const r = parseEuropeanaItem(items[0], "sounds");
    expect(r).toMatchObject({
      source: "europeana",
      artist: "Natural History Museum, Berlin",
      title: "Acrocephalus scirpaceus (Hermann, 1804)",
      label: "Natural History Museum, Berlin",
      license: "http://creativecommons.org/licenses/by-sa/4.0/",
      audioUrl: "https://suche.tierstimmenarchiv.de/download.mp3?unique_identifier=TSA:Acrocephalus_scirpaceus_Tre_N_138_1_1",
      collection: "sounds",
    });
    expect(parseEuropeanaItem(items[0])?.collection).toBeUndefined();
  });

  it("adds a second title, such as the common name, to the detail", () => {
    const { items } = parseEuropeanaSearch(fixture("europeana-sounds.json"));
    expect(parseEuropeanaItem(items[2], "sounds")).toMatchObject({ title: "Dryocopus pileatus", detail: "Pileated Woodpecker · Netherlands · CC BY-SA 3.0" });
  });
});
