import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/model.js";
import { redactSettings } from "../src/redact.js";

describe("redactSettings", () => {
  it("hides a set token and keeps everything else", () => {
    const settings = { ...defaultSettings(), discogsToken: "abcdefSECRET", ytDlpPath: "/x/yt-dlp" };
    const redacted = redactSettings(settings);
    expect(JSON.stringify(redacted)).not.toContain("SECRET");
    expect(redacted).toEqual({ ...settings, discogsToken: "<set>" });
    expect(settings.discogsToken).toBe("abcdefSECRET");
  });

  it("leaves an empty token empty", () => {
    expect(redactSettings(defaultSettings()).discogsToken).toBe("");
  });

  it("hides the Europeana and Freesound keys", () => {
    const settings = { ...defaultSettings(), europeanaKey: "euSECRET", freesoundKey: "fsSECRET" };
    const redacted = redactSettings(settings);
    expect(JSON.stringify(redacted)).not.toContain("SECRET");
    expect(redacted.europeanaKey).toBe("<set>");
    expect(redacted.freesoundKey).toBe("<set>");
    expect(redactSettings(defaultSettings()).freesoundKey).toBe("");
  });
});
