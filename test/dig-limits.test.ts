import { describe, expect, it } from "vitest";
import { defaultSettings, type CrateSource, type Fetch } from "../src/model.js";
import { digCombined, type DigStep } from "../src/shuffle.js";

const RECORDS: CrateSource[] = ["archive78", "wikimedia"];
/** Picks the sources in the order given. */
const first = () => 0;

const archiveReply = (url: string): unknown =>
  url.includes("/metadata/")
    ? { metadata: { identifier: "x", title: "Found", creator: "A" }, files: [{ name: "a.mp3", format: "VBR MP3" }] }
    : { response: { numFound: 5, docs: [{ identifier: "x" }] } };

const never = <T>() => new Promise<T>(() => {});

describe("digCombined: a source that never answers", () => {
  it("moves on to the next source after the time limit, and aborts the request", async () => {
    const signals: AbortSignal[] = [];
    const fetch: Fetch = (url, init) => {
      if (url.includes("wikimedia")) {
        signals.push(init!.signal!);
        return never();
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => archiveReply(url) });
    };
    const steps: DigStep[] = [];
    const dig = await digCombined(defaultSettings(), ["wikimedia", "archive78"], fetch, first, new Map(), (s) => steps.push(s), { requestMs: 20 });
    expect(dig.record.title).toBe("Found");
    // No second try: a server that hangs once would hang again.
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(steps[1]).toEqual({ source: "archive78", previous: { source: "wikimedia", outcome: "error" } });
  });

  it("counts a body that never arrives too", async () => {
    const fetch: Fetch = async () => ({ ok: true, status: 200, json: () => never() });
    await expect(digCombined(defaultSettings(), ["archive78"], fetch, first, new Map(), undefined, { requestMs: 20 })).rejects.toThrow(
      "archive.org isn't answering right now.",
    );
  });
});

describe("digCombined: stopped", () => {
  it("aborts the request, tries no other source and reports no more progress", async () => {
    const stop = new AbortController();
    const signals: AbortSignal[] = [];
    const fetch: Fetch = (_url, init) => {
      signals.push(init!.signal!);
      return new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    };
    const steps: DigStep[] = [];
    const dig = digCombined(defaultSettings(), RECORDS, fetch, first, new Map(), (s) => steps.push(s), { signal: stop.signal });
    await Promise.resolve();
    stop.abort();
    await expect(dig).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(steps).toEqual([{ source: "archive78" }]);
  });

  it("sends no more requests when a reply that ignored the abort comes in late", async () => {
    const stop = new AbortController();
    let calls = 0;
    const fetch: Fetch = async (url) => {
      calls++;
      stop.abort();
      return { ok: true, status: 200, json: async () => archiveReply(url) };
    };
    await expect(digCombined(defaultSettings(), RECORDS, fetch, first, new Map(), undefined, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(1);
  });

  it("starts nothing when it was stopped before it began", async () => {
    let calls = 0;
    const fetch: Fetch = async () => (calls++, { ok: true, status: 200, json: async () => ({}) });
    await expect(digCombined(defaultSettings(), RECORDS, fetch, first, new Map(), undefined, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(0);
  });
});
