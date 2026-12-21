import { describe, expect, it } from "vitest";
import { currentProjectPath, PROJECT_WALK_MAX_MS, PROJECT_WALK_MAX_OBJECTS, type SongLike } from "../src/project.js";

const IN = "/Users/me/Music/My Song Project/Samples/Imported/a.wav";
const OUT = "/Users/me/Music/Ableton/User Library/Samples/kick.wav";

const audioClip = (filePath: string) => ({ filePath });
const midiClip = () => ({ notes: [] });
const slot = (clip: unknown) => ({ clip });
const simpler = (filePath: string | null) => ({ sample: filePath === null ? null : { filePath } });
const rack = (...chains: unknown[][]) => ({ chains: chains.map((devices) => ({ devices })) });
const track = (over: { clipSlots?: unknown[]; arrangementClips?: unknown[]; devices?: unknown[] }) => ({ clipSlots: [], arrangementClips: [], devices: [], ...over });
const song = (...tracks: unknown[]) => ({ tracks }) as unknown as SongLike;

describe("currentProjectPath", () => {
  it("finds the project from a Session clip, an Arrangement clip, a Simpler or a Drum Rack pad", () => {
    expect(currentProjectPath(song(track({ clipSlots: [slot(null), slot(midiClip()), slot(audioClip(IN))] })))).toBe("/Users/me/Music/My Song Project");
    expect(currentProjectPath(song(track({ arrangementClips: [audioClip(OUT), audioClip(IN)] })))).toBe("/Users/me/Music/My Song Project");
    expect(currentProjectPath(song(track({ devices: [{ name: "EQ" }, simpler(null), simpler(IN)] })))).toBe("/Users/me/Music/My Song Project");
    expect(currentProjectPath(song(track({ devices: [rack([simpler(OUT)], [simpler(IN)])] })))).toBe("/Users/me/Music/My Song Project");
  });

  it("gives \"\" when no file sits in a project folder", () => {
    expect(currentProjectPath(song())).toBe("");
    expect(currentProjectPath(song(track({ clipSlots: [slot(audioClip(OUT))], devices: [simpler(OUT)] })))).toBe("");
  });

  it("stops at the first match", () => {
    let read = 0;
    const counted = { get filePath() { read++; return IN; } };
    const later = { get filePath() { read++; return "/b/Other Project/Samples/Imported/b.wav"; } };
    expect(currentProjectPath(song(track({ clipSlots: [slot(counted), slot(later)] })))).toBe("/Users/me/Music/My Song Project");
    expect(read).toBe(1);
  });

  it("gives up after PROJECT_WALK_MAX_OBJECTS objects", () => {
    const tracks = Array.from({ length: 400 }, () => track({ clipSlots: [slot(audioClip(OUT))] }));
    tracks.push(track({ clipSlots: [slot(audioClip(IN))] }));
    const stats = { objects: 0, ms: 0 };
    expect(currentProjectPath(song(...tracks), { stats })).toBe("");
    expect(stats.objects).toBe(PROJECT_WALK_MAX_OBJECTS);
    expect(PROJECT_WALK_MAX_OBJECTS).toBe(500);
  });

  it("gives up after PROJECT_WALK_MAX_MS", () => {
    let t = 0;
    const clock = () => (t += 50); // each object read takes 50 ms
    const tracks = Array.from({ length: 20 }, () => track({ clipSlots: [slot(audioClip(OUT))] }));
    tracks.push(track({ clipSlots: [slot(audioClip(IN))] }));
    const stats = { objects: 0, ms: 0 };
    expect(currentProjectPath(song(...tracks), { clock, stats })).toBe("");
    expect(stats.ms).toBeGreaterThanOrEqual(PROJECT_WALK_MAX_MS);
    expect(PROJECT_WALK_MAX_MS).toBe(300);
  });

  it("survives objects that throw", () => {
    const broken = { get filePath(): string { throw new Error("gone"); } };
    expect(currentProjectPath(song(track({ clipSlots: [slot(broken), slot(audioClip(IN))] })))).toBe("/Users/me/Music/My Song Project");
    const badSong = { get tracks(): unknown[] { throw new Error("no song"); } } as unknown as SongLike;
    expect(currentProjectPath(badSong)).toBe("");
  });

  it("walks 500 fake objects in well under the time limit", () => {
    const tracks = Array.from({ length: 100 }, () =>
      track({ clipSlots: [slot(audioClip(OUT)), slot(null)], arrangementClips: [audioClip(OUT)], devices: [simpler(OUT)] }),
    );
    const stats = { objects: 0, ms: 0 };
    const start = performance.now();
    currentProjectPath(song(...tracks), { stats });
    const ms = performance.now() - start;
    console.log(`project walk: ${stats.objects} fake objects in ${ms.toFixed(2)} ms`);
    expect(stats.objects).toBe(PROJECT_WALK_MAX_OBJECTS);
    expect(ms).toBeLessThan(50);
  });
});
