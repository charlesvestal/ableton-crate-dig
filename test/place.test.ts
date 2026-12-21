import { describe, expect, it } from "vitest";
import type { DigRecord } from "../src/model.js";
import {
  arrangementLength,
  arrangementPlacement,
  clipName,
  firstEmptySlot,
  isLoopLike,
  nextFreePadNote,
  noteName,
  secondsToBeats,
  slotPlacement,
  unsavedSampleWarning,
  UNSAVED_SET,
} from "../src/place.js";

const record: DigRecord = {
  source: "archive",
  id: "x",
  artist: "Bessie Smith",
  title: "St. Louis Blues",
  year: "1925",
  label: "Columbia",
  pageUrl: "https://archive.org/details/x",
  audioUrl: "https://archive.org/download/x/a.mp3",
};

describe("clipName", () => {
  it("names the clip Artist - Title (Year, Label)", () => {
    expect(clipName(record)).toBe("Bessie Smith - St. Louis Blues (1925, Columbia)");
  });
  it("leaves out the label or the year", () => {
    expect(clipName({ ...record, label: "" })).toBe("Bessie Smith - St. Louis Blues (1925)");
    expect(clipName({ ...record, year: "" })).toBe("Bessie Smith - St. Louis Blues (Columbia)");
  });
  it("leaves out the brackets when both are empty", () => {
    expect(clipName({ ...record, year: " ", label: "" })).toBe("Bessie Smith - St. Louis Blues");
  });
  it("leaves out an empty artist or title", () => {
    expect(clipName({ ...record, artist: "" })).toBe("St. Louis Blues (1925, Columbia)");
    expect(clipName({ ...record, title: "", year: "", label: "" })).toBe("Bessie Smith");
  });

  it("reads well for a Freesound sound", () => {
    const sound: DigRecord = { ...record, source: "freesound", artist: "tapedeck_tom", title: "Old Snare Hit 03", year: "", label: "Freesound" };
    expect(clipName(sound)).toBe("tapedeck_tom - Old Snare Hit 03 (Freesound)");
  });
  it("reads well for Wikimedia Commons, and doesn't repeat a label the artist starts with", () => {
    const file: DigRecord = { ...record, source: "wikimedia", artist: "Montesquieu", title: "Delespritdeslois 01 01 montesquieu", year: "2010", label: "Wikimedia Commons" };
    expect(clipName(file)).toBe("Montesquieu - Delespritdeslois 01 01 montesquieu (2010, Wikimedia Commons)");
    expect(clipName({ ...file, artist: "", year: "" })).toBe("Delespritdeslois 01 01 montesquieu (Wikimedia Commons)");
    const victor: DigRecord = { ...record, artist: "Victor Orchestra", title: "Waltz", year: "1925", label: "Victor" };
    expect(clipName(victor)).toBe("Victor Orchestra - Waltz (1925)");
    expect(clipName({ ...victor, artist: "Victor" })).toBe("Victor - Waltz (1925)");
    expect(clipName({ ...victor, artist: "Victoria Choir" })).toBe("Victoria Choir - Waltz (1925, Victor)");
  });
  it("doesn't repeat a label that is also the artist", () => {
    const item: DigRecord = { ...record, source: "europeana", artist: "Romanian Radio", title: "Hora", year: "1930", label: "Romanian Radio" };
    expect(clipName(item)).toBe("Romanian Radio - Hora (1930)");
    expect(clipName({ ...item, year: "" })).toBe("Romanian Radio - Hora");
  });
});

describe("nextFreePadNote", () => {
  it("starts at C1 (note 36)", () => {
    expect(nextFreePadNote([])).toBe(36);
  });
  it("takes the first free note at or above C1", () => {
    expect(nextFreePadNote([36, 37, 39])).toBe(38);
  });
  it("uses notes below C1 once C1 and up are full", () => {
    const full = Array.from({ length: 128 - 36 }, (_, i) => 36 + i);
    expect(nextFreePadNote(full)).toBe(35);
  });
  it("returns null when every note has a pad", () => {
    expect(nextFreePadNote(Array.from({ length: 128 }, (_, i) => i))).toBeNull();
  });
});

describe("noteName", () => {
  it("names notes the way Live's Drum Rack does (C1 = 36)", () => {
    expect(noteName(36)).toBe("C1");
    expect(noteName(37)).toBe("C#1");
    expect(noteName(60)).toBe("C3");
    expect(noteName(0)).toBe("C-2");
  });
});

describe("isLoopLike", () => {
  it("is true for a recording under 30 seconds", () => {
    expect(isLoopLike(record, 29.9)).toBe(true);
    expect(isLoopLike(record, 2)).toBe(true);
  });
  it("is false at 30 seconds or more, or when the length is unknown", () => {
    expect(isLoopLike(record, 30)).toBe(false);
    expect(isLoopLike(record, 180)).toBe(false);
    expect(isLoopLike(record, null)).toBe(false);
  });
  it("is true when the record says it is a loop, whatever its length", () => {
    expect(isLoopLike({ ...record, loop: true }, 95)).toBe(true);
    expect(isLoopLike({ ...record, loop: true }, null)).toBe(true);
    expect(isLoopLike({ ...record, loop: false }, 95)).toBe(false);
  });
});

describe("slotPlacement", () => {
  it("puts a clip in an empty slot on an audio track", () => {
    expect(slotPlacement({ audioTrack: true, hasSimpler: false, slotEmpty: true })).toBe("slot");
  });
  it("uses a new audio track for a slot that already holds a clip", () => {
    expect(slotPlacement({ audioTrack: true, hasSimpler: false, slotEmpty: false })).toBe("newTrack");
  });
  it("loads into the Simpler of a MIDI track that has one, empty slot or not", () => {
    expect(slotPlacement({ audioTrack: false, hasSimpler: true, slotEmpty: true })).toBe("simpler");
    expect(slotPlacement({ audioTrack: false, hasSimpler: true, slotEmpty: false })).toBe("simpler");
  });
  it("uses a new audio track for a MIDI track without a Simpler", () => {
    expect(slotPlacement({ audioTrack: false, hasSimpler: false, slotEmpty: true })).toBe("newTrack");
    expect(slotPlacement({ audioTrack: false, hasSimpler: false, slotEmpty: false })).toBe("newTrack");
  });
});

describe("firstEmptySlot", () => {
  it("finds the first slot without a clip", () => {
    expect(firstEmptySlot([true, true, false, false])).toBe(2);
    expect(firstEmptySlot([false])).toBe(0);
  });
  it("is null when every slot holds a clip, or there are none", () => {
    expect(firstEmptySlot([true, true])).toBeNull();
    expect(firstEmptySlot([])).toBeNull();
  });
});

describe("secondsToBeats", () => {
  it("converts at the Set's tempo", () => {
    expect(secondsToBeats(2, 120)).toBe(4);
    expect(secondsToBeats(60, 90)).toBe(90);
  });
});

describe("arrangementLength", () => {
  it("is the recording's length in beats", () => {
    expect(arrangementLength(10, 120, false)).toBe(20);
  });
  it("rounds a loop up to whole 4/4 bars, so Live's warping fits", () => {
    expect(arrangementLength(1.9, 120, true)).toBe(4);
    expect(arrangementLength(2, 120, true)).toBe(4);
    expect(arrangementLength(2.1, 120, true)).toBe(8);
  });
  it("is null when the length is unknown", () => {
    expect(arrangementLength(null, 120, false)).toBeNull();
    expect(arrangementLength(null, 120, true)).toBeNull();
  });
});

describe("arrangementPlacement", () => {
  const clip = (startTime: number, endTime: number) => ({ startTime, endTime });

  it("places on an empty track", () => {
    expect(arrangementPlacement([], 16, 8)).toBe("here");
  });
  it("places in a gap between clips", () => {
    expect(arrangementPlacement([clip(0, 8), clip(32, 40)], 16, 8)).toBe("here");
  });
  it("may touch a clip at either end", () => {
    expect(arrangementPlacement([clip(0, 16), clip(24, 30)], 16, 8)).toBe("here");
  });
  it("uses a new track when the clip would overlap one", () => {
    expect(arrangementPlacement([clip(20, 30)], 16, 8)).toBe("newTrack");
    expect(arrangementPlacement([clip(0, 17)], 16, 8)).toBe("newTrack");
    expect(arrangementPlacement([clip(0, 64)], 16, 8)).toBe("newTrack");
    expect(arrangementPlacement([clip(18, 20)], 16, 8)).toBe("newTrack");
  });
  it("with an unknown length, only places where no clip starts later", () => {
    expect(arrangementPlacement([clip(0, 8)], 16, null)).toBe("here");
    expect(arrangementPlacement([clip(0, 8), clip(100, 104)], 16, null)).toBe("newTrack");
  });
});

describe("unsavedSampleWarning", () => {
  const simpler = { kind: "simpler", track: "1-Drums" } as const;
  const pad = { kind: "pad", note: "D1", rack: "Kit", track: "2-Kit" } as const;
  const clip = { kind: "clip", track: "Audio", scene: 1, newTrack: false } as const;

  it("warns for a Simpler or pad in an unsaved Set", () => {
    expect(unsavedSampleWarning(simpler, UNSAVED_SET)).toMatch(/Collect All and Save/);
    expect(unsavedSampleWarning(pad, UNSAVED_SET)).toMatch(/Manage Set > Locate/);
  });

  it("doesn't warn for clips or saved Sets", () => {
    expect(unsavedSampleWarning(clip, UNSAVED_SET)).toBeNull();
    expect(unsavedSampleWarning(simpler, "My Song Project")).toBeNull();
    expect(unsavedSampleWarning(simpler, "")).toBeNull();
  });
});
