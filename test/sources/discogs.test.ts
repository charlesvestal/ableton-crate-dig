import { describe, expect, it } from "vitest";
import {
  authHeaders,
  discogsSearchUrl,
  masterUrl,
  parseDiscogsMaster,
  parseDiscogsSearch,
  pickPage,
  youtubeId,
} from "../../src/sources/discogs.js";
import { fixture } from "../fixtures.js";

function params(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const q = url.split("?")[1] ?? "";
  for (const part of q.split("&")) {
    const [k, v = ""] = part.split("=");
    out[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return out;
}

describe("discogsSearchUrl", () => {
  it("searches masters with only the set filters", () => {
    const url = discogsSearchUrl({ genre: "", style: "", decade: "", country: "" }, 3, 5);
    expect(url.startsWith("https://api.discogs.com/database/search?")).toBe(true);
    expect(params(url)).toEqual({ type: "master", per_page: "5", page: "3" });
  });

  it("builds the saved master search, with the decade as a year range", () => {
    const saved = fixture("discogs-master-search.json");
    const url = discogsSearchUrl({ genre: "Funk / Soul", style: "", decade: "", country: "Brazil" }, 37, 5);
    expect(params(url)).toEqual(params(saved.pagination.urls.prev.replace("page=36", "page=37").replace(/\+/g, "%20")));
    const decade = discogsSearchUrl({ genre: "Funk / Soul", style: "", decade: "1970s", country: "Brazil" }, 37, 5);
    expect(params(decade)).toEqual({ ...params(url), year: "1970-1979" });
  });

  it("adds genre, style, country and the decade as a year range", () => {
    const url = discogsSearchUrl(
      { genre: "Folk, World, & Country", style: "P.Funk", decade: "1970s", country: "Trinidad & Tobago" },
      1,
      1,
    );
    expect(params(url)).toEqual({
      type: "master",
      per_page: "1",
      genre: "Folk, World, & Country",
      style: "P.Funk",
      country: "Trinidad & Tobago",
      year: "1970-1979",
      page: "1",
    });
  });
});

describe("authHeaders", () => {
  it("sends the token, and no User-Agent", () => {
    expect(authHeaders("abc")).toEqual({ Authorization: "Discogs token=abc" });
  });
});

describe("pickPage", () => {
  it("picks 1..pages", () => {
    expect(pickPage(261, () => 0)).toBe(1);
    expect(pickPage(261, () => 0.9999999)).toBe(261);
    expect(pickPage(1, () => 0.5)).toBe(1);
  });

  it("stays within 2000 pages", () => {
    expect(pickPage(10000, () => 0.9999999)).toBe(2000);
  });

  it("returns 0 when there are no pages", () => {
    expect(pickPage(0, () => 0.5)).toBe(0);
  });
});

describe("parseDiscogsSearch", () => {
  it("reads the total and each master's id, first label and country", () => {
    const { total, results } = parseDiscogsSearch(fixture("discogs-master-search.json"));
    expect(total).toBe(2480);
    expect(results.map((r) => r.id)).toEqual(["3643764", "2587145", "1058967", "4359126", "1044266"]);
    expect(results[0]).toEqual({ id: "3643764", label: "Voz Da Libertação", country: "Brazil" });
    expect(results[1].label).toBe("Tapecar");
  });

  it("copes with junk", () => {
    expect(parseDiscogsSearch(undefined)).toEqual({ total: 0, results: [] });
    expect(parseDiscogsSearch({ pagination: {}, results: [{ id: 5 }, {}, null] })).toEqual({
      total: 0,
      results: [{ id: "5", label: "", country: "" }],
    });
  });
});

describe("masterUrl", () => {
  it("builds the master URL", () => {
    expect(masterUrl("16216")).toBe("https://api.discogs.com/masters/16216");
  });
});

describe("youtubeId", () => {
  it("reads the id from the usual URL forms", () => {
    expect(youtubeId("https://www.youtube.com/watch?v=OFT54grpRZE")).toBe("OFT54grpRZE");
    expect(youtubeId("http://youtube.com/watch?feature=share&v=zg_-872I_Cs&t=3")).toBe("zg_-872I_Cs");
    expect(youtubeId("https://m.youtube.com/watch?v=3sACN0_Rc_8")).toBe("3sACN0_Rc_8");
    expect(youtubeId("https://youtu.be/OFT54grpRZE?t=10")).toBe("OFT54grpRZE");
    expect(youtubeId("https://www.youtube.com/embed/OFT54grpRZE")).toBe("OFT54grpRZE");
  });

  it("returns null for anything else", () => {
    expect(youtubeId("https://vimeo.com/12345")).toBeNull();
    expect(youtubeId("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(youtubeId("https://www.youtube.com/channel/UC123")).toBeNull();
    expect(youtubeId("")).toBeNull();
  });
});

const knee = { id: "16216", label: "Warner Bros. Records", country: "US" };

describe("parseDiscogsMaster", () => {
  it("parses the saved master, with label and country from the search result", () => {
    const json = fixture("discogs-master.json");
    expect(parseDiscogsMaster(json, knee, () => 0)).toEqual({
      source: "discogs",
      id: "16216",
      artist: "Funkadelic",
      title: "(Not Just) Knee Deep",
      year: "1979",
      label: "Warner Bros. Records",
      country: "US",
      detail: "Funk / Soul · P.Funk",
      cover: json.images[0].uri,
      pageUrl: "https://www.discogs.com/master/16216-Funkadelic-Not-Just-Knee-Deep",
      youtubeId: "zg_-872I_Cs",
    });
  });

  it("picks a random video", () => {
    expect(parseDiscogsMaster(fixture("discogs-master.json"), knee, () => 0.99)?.youtubeId).toBe("OFT54grpRZE");
  });

  it("strips number suffixes and joins artists; handles missing fields", () => {
    const r = parseDiscogsMaster(
      {
        id: 7,
        title: "T",
        year: 0,
        artists: [{ name: "Prince (2)" }, { name: "The Band (12)" }],
        genres: ["Folk, World, & Country", "Jazz"],
        styles: ["Funk", "Disco"],
        videos: [{ uri: "https://vimeo.com/1" }, { uri: "https://youtu.be/OFT54grpRZE" }],
      },
      { id: "7", label: "", country: "" },
      () => 0,
    );
    expect(r?.artist).toBe("Prince, The Band");
    expect(r?.year).toBe("");
    expect(r?.label).toBe("");
    expect(r?.country).toBeUndefined();
    expect(r?.cover).toBeUndefined();
    // Genres can hold commas, so every genre and style is set apart with " · ".
    expect(r?.detail).toBe("Folk, World, & Country · Jazz · Funk · Disco");
    expect(r?.pageUrl).toBe("https://www.discogs.com/master/7");
    expect(r?.youtubeId).toBe("OFT54grpRZE");
  });

  it("returns null without a YouTube video", () => {
    expect(parseDiscogsMaster(fixture("discogs-master-novideos.json"), knee, () => 0)).toBeNull();
    expect(parseDiscogsMaster({ id: 1, title: "T", videos: [] }, knee, () => 0)).toBeNull();
    expect(parseDiscogsMaster({ id: 1, title: "T", videos: [{ uri: "https://vimeo.com/1" }] }, knee, () => 0)).toBeNull();
    expect(parseDiscogsMaster(null, knee, () => 0)).toBeNull();
  });
});
