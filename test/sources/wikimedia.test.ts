import { describe, expect, it } from "vitest";
import { VERSION } from "../../src/model.js";
import {
  isPublicDomain,
  parseWikimediaFile,
  parseWikimediaSearch,
  stripHtml,
  WIKIMEDIA_HEADERS,
  wikimediaQuery,
  wikimediaSearchUrl,
} from "../../src/sources/wikimedia.js";
import { fixture } from "../fixtures.js";

function param(url: string, name: string): string | undefined {
  const m = new RegExp(`[?&]${name}=([^&]*)`).exec(url);
  return m ? decodeURIComponent(m[1]) : undefined;
}

const BASE = "filetype:audio -filemime:audio/midi -hastemplate:Lingua_Libre_record filesize:>100";
const PD = "haswbstatement:P6216=Q19652|P275=Q6938433";

describe("wikimediaQuery", () => {
  it("searches audio files, leaving out MIDI and word pronunciations", () => {
    expect(wikimediaQuery({ word: "", license: "any" })).toBe(BASE);
  });
  it("keeps to public domain and CC0 with structured data", () => {
    expect(wikimediaQuery({ word: "", license: "pd" })).toBe(`${BASE} ${PD}`);
  });
  it("adds the word, without quotes", () => {
    expect(wikimediaQuery({ word: ' "rain" ', license: "pd" })).toBe(`${BASE} ${PD} rain`);
  });
  it("reads an unknown licence value as public domain only", () => {
    expect(wikimediaQuery({ word: "", license: "cc-by" })).toBe(`${BASE} ${PD}`);
  });
});

describe("wikimediaSearchUrl", () => {
  it("asks for random files with their file info and the total, in one request", () => {
    const url = wikimediaSearchUrl({ word: "drum", license: "pd" }, 5, "4711");
    expect(url.startsWith("https://commons.wikimedia.org/w/api.php?")).toBe(true);
    expect(param(url, "action")).toBe("query");
    expect(param(url, "format")).toBe("json");
    expect(param(url, "formatversion")).toBe("2");
    expect(param(url, "origin")).toBe("*");
    expect(param(url, "generator")).toBe("search");
    expect(param(url, "gsrnamespace")).toBe("6");
    expect(param(url, "gsrsearch")).toBe(`${BASE} ${PD} drum`);
    expect(param(url, "gsrlimit")).toBe("5");
    expect(param(url, "gsrsort")).toBe("random");
    expect(param(url, "gsrinfo")).toBe("totalhits");
    expect(param(url, "prop")).toBe("imageinfo");
    expect(param(url, "iiprop")).toBe("url|mime|size|extmetadata");
    // Commons' cache answers the same URL with the same "random" files, so each search has its own request id.
    expect(param(url, "requestid")).toBe("4711");
    expect(param(url, "iiextmetadatafilter")).toBe(
      "LicenseShortName|LicenseUrl|Artist|DateTimeOriginal|ObjectName|ImageDescription",
    );
  });
});

describe("WIKIMEDIA_HEADERS", () => {
  it("names Crate Dig in Api-User-Agent, as Wikimedia asks", () => {
    expect(WIKIMEDIA_HEADERS).toEqual({ "Api-User-Agent": `CrateDig/${VERSION} (https://github.com/charlesvestal)` });
  });
});

describe("parseWikimediaSearch", () => {
  it("reads the total and the files in search order", () => {
    const r = parseWikimediaSearch(fixture("wikimedia-search.json"));
    expect(r.total).toBe(68916);
    expect(r.files.map((f: any) => f.index)).toEqual([1, 2, 3, 4, 5]);
  });
  it("gives 0 and no files for no results or junk", () => {
    expect(parseWikimediaSearch({ batchcomplete: true })).toEqual({ total: 0, files: [] });
    expect(parseWikimediaSearch({ query: { searchinfo: { totalhits: 0 } } })).toEqual({ total: 0, files: [] });
    expect(parseWikimediaSearch(null)).toEqual({ total: 0, files: [] });
  });
});

describe("stripHtml", () => {
  it("drops tags, decodes entities and tidies spaces", () => {
    expect(stripHtml('<div class="fn">\n<b>Gud trefaldig, statt oss bi</b></div>')).toBe("Gud trefaldig, statt oss bi");
    expect(stripHtml("Tom &amp; Jerry &lt;3 &quot;x&quot; &#39;y&#39; &#x41;")).toBe("Tom & Jerry <3 \"x\" 'y' A");
    expect(stripHtml("  plain  ")).toBe("plain");
  });
});

describe("isPublicDomain", () => {
  it.each([
    ["Public domain", true],
    ["Public Domain", true],
    ["PD-US", true],
    ["PD-old-70", true],
    ["CC0", true],
    ["Public Domain Mark", true],
    ["CC BY-SA 3.0", false],
    ["Attribution", false],
    ["", false],
  ])("%j -> %s", (name, pd) => {
    expect(isPublicDomain(name)).toBe(pd);
  });
});

describe("parseWikimediaFile", () => {
  const files = () => parseWikimediaSearch(fixture("wikimedia-search.json")).files;

  it("reads a CC0 file with an HTML name and no artist or date", () => {
    expect(parseWikimediaFile(files()[0])).toEqual({
      source: "wikimedia",
      id: "141715180",
      artist: "",
      title: "Gud trefaldig, statt oss bi",
      year: "",
      label: "Wikimedia Commons",
      detail: "CC0 · 2:14",
      license: "http://creativecommons.org/publicdomain/zero/1.0/deed.en",
      pageUrl: "https://commons.wikimedia.org/wiki/File:Gud_trefaldig,_statt_oss_bi_-_Koral_nr_22_-_SMV_-_MMF7_0539_20.wav",
      audioUrl: "https://upload.wikimedia.org/wikipedia/commons/1/1d/Gud_trefaldig%2C_statt_oss_bi_-_Koral_nr_22_-_SMV_-_MMF7_0539_20.wav",
    });
  });

  it("takes the year from a written-out date, and the licence name when there is no licence URL", () => {
    const r = parseWikimediaFile(files()[2]);
    expect(r?.year).toBe("1946");
    expect(r?.artist).toMatch(/^Department of Defense\. European Command\./);
    expect(r?.license).toBe("Public domain");
    expect(r?.detail).toBe("Public domain · 7:30");
  });

  it("strips the artist's HTML", () => {
    const r = parseWikimediaFile(files()[3]);
    expect(r?.artist).toBe("Montesquieu");
    expect(r?.year).toBe("2010");
    expect(r?.audioUrl).toBe("https://upload.wikimedia.org/wikipedia/commons/6/6b/Delespritdeslois_01_01_montesquieu.mp3");
  });

  it("falls back to the file name without File: and the extension", () => {
    const page = structuredClone(files()[0]);
    delete page.imageinfo[0].extmetadata.ObjectName;
    expect(parseWikimediaFile(page)?.title).toBe("Gud trefaldig, statt oss bi - Koral nr 22 - SMV - MMF7 0539 20");
  });

  it("reads a file under another licence (Any free licence)", () => {
    const any = parseWikimediaSearch(fixture("wikimedia-search-any.json")).files;
    const r = parseWikimediaFile(any[2]);
    expect(r?.detail).toBe("CC BY-SA 3.0 · 1:51");
    expect(r?.license).toBe("https://creativecommons.org/licenses/by-sa/3.0");
    expect(r?.audioUrl).toMatch(/\.ogg$/);
  });

  it("with public domain only, skips a file whose licence isn't public domain or CC0", () => {
    const any = parseWikimediaSearch(fixture("wikimedia-search-any.json")).files;
    expect(parseWikimediaFile(any[2], true)).toBeNull();
    expect(parseWikimediaFile(any[0], true)?.detail).toBe("Public domain · 10:25");
  });

  it.each(["audio/ogg", "application/ogg", "audio/x-wav", "audio/wav", "audio/flac", "audio/x-flac", "audio/mpeg", "audio/webm", "audio/ogg; codecs=opus"])(
    "accepts %s",
    (mime) => {
      const page = structuredClone(files()[0]);
      page.imageinfo[0].mime = mime;
      expect(parseWikimediaFile(page)).not.toBeNull();
    },
  );

  it.each(["audio/midi", "video/webm", "image/png", ""])("skips %j", (mime) => {
    const page = structuredClone(files()[0]);
    page.imageinfo[0].mime = mime;
    expect(parseWikimediaFile(page)).toBeNull();
  });

  it("skips junk and files without a URL", () => {
    expect(parseWikimediaFile(null)).toBeNull();
    expect(parseWikimediaFile({ pageid: 1, title: "File:x.ogg" })).toBeNull();
    const page = structuredClone(files()[0]);
    delete page.imageinfo[0].url;
    expect(parseWikimediaFile(page)).toBeNull();
  });
});
