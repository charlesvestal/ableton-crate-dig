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

  it("hides both Freesound login tokens and keeps when it expires and the name", () => {
    const freesoundAuth = { accessToken: "accSECRET", refreshToken: "refSECRET", expiresAt: 123, username: "tom" };
    const settings = { ...defaultSettings(), freesoundAuth };
    const redacted = redactSettings(settings);
    expect(JSON.stringify(redacted)).not.toContain("SECRET");
    expect(redacted.freesoundAuth).toEqual({ accessToken: "<set>", refreshToken: "<set>", expiresAt: 123, username: "tom" });
    expect(settings.freesoundAuth.accessToken).toBe("accSECRET");
    expect(redactSettings(defaultSettings())).not.toHaveProperty("freesoundAuth");
  });
});
