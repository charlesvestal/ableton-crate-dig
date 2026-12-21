import { describe, expect, it } from "vitest";
import { dialogUrl, escapeHtml, messageHtml, showMessage } from "../src/dialog.js";

describe("escapeHtml", () => {
  it("escapes &, <, > and quotes", () => {
    expect(escapeHtml(`<a href="x">&</a>'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;&#39;");
  });
});

describe("messageHtml", () => {
  const html = messageHtml("Crate <Dig>", ["one & two", "<b>three</b>"]);

  it("escapes the title and lines", () => {
    expect(html).toContain("Crate &lt;Dig&gt;");
    expect(html).toContain("<p>one &amp; two</p>");
    expect(html).toContain("<p>&lt;b&gt;three&lt;/b&gt;</p>");
  });

  it("closes through the host message handler on both platforms", () => {
    expect(html).toContain("close_and_send");
    expect(html).toContain("window.webkit");
    expect(html).toContain("window.chrome");
  });

  it("has only an OK button by default", () => {
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(">OK</button>");
  });

  it("adds extra buttons before OK, each sending its value", () => {
    const withMore = messageHtml("T", ["x"], [{ label: "Try Again", value: "retry" }]);
    expect(withMore.indexOf("Try Again")).toBeLessThan(withMore.indexOf(">OK<"));
    expect(withMore).toContain(`data-value="retry"`);
    expect(withMore).toContain(`data-value="ok"`);
  });

  it("contains no single quotes", () => {
    expect(messageHtml("It's", ["Don't"], [{ label: "Can't", value: "x" }])).not.toContain("'");
  });
});

describe("dialogUrl", () => {
  it("encodes quotes and parentheses too", () => {
    const url = dialogUrl("<p>it's (fine)</p>");
    expect(url.startsWith("data:text/html,")).toBe(true);
    expect(url).not.toMatch(/['()]/);
    expect(decodeURIComponent(url.slice("data:text/html,".length))).toBe("<p>it's (fine)</p>");
  });
});

describe("showMessage", () => {
  it("opens a data: URL in the modal dialog", async () => {
    const calls: [string, number, number][] = [];
    await showMessage(
      {
        showModalDialog: async (url, width, height) => {
          calls.push([url, width, height]);
          return "ok";
        },
      },
      "Crate Dig",
      ["yt-dlp failed"],
    );
    expect(calls).toHaveLength(1);
    expect(calls[0][0].startsWith("data:text/html,")).toBe(true);
    expect(decodeURIComponent(calls[0][0].slice("data:text/html,".length))).toContain("<p>yt-dlp failed</p>");
  });

  it("returns what the dialog sent back", async () => {
    const ui = { showModalDialog: async () => "retry" };
    expect(await showMessage(ui, "T", ["x"], [{ label: "Try Again", value: "retry" }])).toBe("retry");
  });
});
