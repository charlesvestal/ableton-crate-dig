import { describe, expect, it } from "vitest";
import { buildPageHtml } from "../scripts/page-html.js";

describe("the dialog page's fonts", () => {
  it("are inside the page, with nothing loaded from Google Fonts", async () => {
    const html = await buildPageHtml(true);
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic/);
    expect(html.match(/@font-face/g)).toHaveLength(2);
    expect(html).toMatch(/font-family: "Inter";[^}]*font-weight: 100 900;[^}]*src: url\("data:font\/woff2;base64,d09GMg/);
    expect(html).toMatch(/font-family: "DM Serif Display";[^}]*src: url\("data:font\/woff2;base64,d09GMg/);
    // The fonts' copyright and licence (SIL OFL) travel with them.
    expect(html).toContain("Copyright 2016 The Inter Project Authors");
    expect(html).toContain("Copyright 2014 - 2017 Adobe Systems Incorporated");
    expect(html.match(/SIL OPEN FONT LICENSE Version 1\.1/g)).toHaveLength(2);
  });
});
