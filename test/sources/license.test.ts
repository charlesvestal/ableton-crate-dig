import { describe, expect, it } from "vitest";
import { licenseName } from "../../src/sources/license.js";

describe("licenseName", () => {
  it.each([
    ["http://creativecommons.org/publicdomain/zero/1.0/", "CC0"],
    ["https://creativecommons.org/publicdomain/zero/1.0/", "CC0"],
    ["http://creativecommons.org/publicdomain/mark/1.0/", "Public Domain Mark"],
    ["http://creativecommons.org/licenses/by/4.0/", "CC BY 4.0"],
    ["http://creativecommons.org/licenses/by-sa/3.0/", "CC BY-SA 3.0"],
    ["https://creativecommons.org/licenses/by-nc/3.0/", "CC BY-NC 3.0"],
    ["http://creativecommons.org/licenses/by-sa/4.0/deed.ro", "CC BY-SA 4.0"],
    ["http://creativecommons.org/licenses/sampling+/1.0/", "Sampling+"],
  ])("%s -> %s", (url, name) => {
    expect(licenseName(url)).toBe(name);
  });

  it("calls anything else an open licence", () => {
    expect(licenseName("http://rightsstatements.org/vocab/NoC-OKLR/1.0/")).toBe("Open licence");
    expect(licenseName("")).toBe("Open licence");
  });

  it("keeps a plain licence name", () => {
    expect(licenseName("Creative Commons 0")).toBe("Creative Commons 0");
  });
});
