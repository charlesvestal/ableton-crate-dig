import {
  AudioTrack,
  ClipSlot,
  DrumChain,
  MidiTrack,
  Simpler,
  Track,
  type AudioClip,
  type DataModelObject,
  type DrumRack,
  type ExtensionContext,
} from "@ableton-extensions/sdk";
import type { DigRecord } from "./model.js";

type V = "1.0.0";
type Context = ExtensionContext<V>;

/** Where Use This puts the record. */
export type PlaceTarget =
  | { kind: "slot"; slot: ClipSlot<V> }
  | { kind: "track"; track: MidiTrack<V> }
  | { kind: "audioTrack"; track: AudioTrack<V> }
  | { kind: "arrangement"; track: Track<V> | null; start: number }
  | { kind: "simpler"; simpler: Simpler<V> }
  | { kind: "pad"; rack: DrumRack<V> };

/** Recordings shorter than this, in seconds, come in warped and looping. */
export const LOOP_MAX_SECONDS = 30;

/** True for a record that should come in warped and looping: under 30 seconds, or marked as a loop. */
export function isLoopLike(record: DigRecord, seconds: number | null): boolean {
  return record.loop === true || (seconds !== null && seconds < LOOP_MAX_SECONDS);
}

/**
 * What to do with a Session slot: a clip in it (an empty slot on an audio track), load
 * the track's Simpler (a MIDI track with one), or a clip on a new audio track in the same
 * scene row (anything else).
 */
export function slotPlacement(slot: { audioTrack: boolean; hasSimpler: boolean; slotEmpty: boolean }): "slot" | "simpler" | "newTrack" {
  if (slot.audioTrack) return slot.slotEmpty ? "slot" : "newTrack";
  return slot.hasSimpler ? "simpler" : "newTrack";
}

/** The index of the first slot without a clip, or null if every slot has one. */
export function firstEmptySlot(hasClip: boolean[]): number | null {
  const index = hasClip.indexOf(false);
  return index === -1 ? null : index;
}

export function secondsToBeats(seconds: number, tempo: number): number {
  return (seconds * tempo) / 60;
}

/** Beats in a 4/4 bar. The SDK gives no Set-level time signature. */
const BAR_BEATS = 4;

/**
 * The new Arrangement clip's length in beats at the Set's tempo, or null if the length is
 * unknown. A loop is rounded up to whole bars: Live's warping usually makes it a whole
 * number of bars, which may be a little longer than the recording at the Set's tempo.
 */
export function arrangementLength(seconds: number | null, tempo: number, loop: boolean): number | null {
  if (seconds === null) return null;
  const beats = secondsToBeats(seconds, tempo);
  return loop ? Math.max(1, Math.ceil(beats / BAR_BEATS - 1e-9)) * BAR_BEATS : beats;
}

/**
 * "here" if a clip from `startBeats`, `lengthBeats` long, overlaps none of `clips`
 * (touching is fine), else "newTrack". An unknown length (null) runs to the end of the
 * Arrangement.
 */
export function arrangementPlacement(
  clips: { startTime: number; endTime: number }[],
  startBeats: number,
  lengthBeats: number | null,
): "here" | "newTrack" {
  const end = lengthBeats === null ? Infinity : startBeats + lengthBeats;
  return clips.some((clip) => clip.startTime < end && clip.endTime > startBeats) ? "newTrack" : "here";
}

/**
 * "Artist - Title (Year, Label)", leaving out empty parts and a label the artist already
 * names ("Wikimedia Commons" after "Wikimedia Commons uploads").
 */
export function clipName(record: DigRecord): string {
  const artist = record.artist.trim();
  const trimmed = record.label.trim();
  const label = trimmed === artist || (trimmed && artist.startsWith(`${trimmed} `)) ? "" : record.label;
  const head = [artist, record.title].map((s) => s.trim()).filter(Boolean).join(" - ");
  const extra = [record.year, label].map((s) => s.trim()).filter(Boolean).join(", ");
  return [head, extra && `(${extra})`].filter(Boolean).join(" ");
}

/** Where a record was placed, for Used. Track names are as Live shows them. */
export type Placement =
  | { kind: "clip"; track: string; trackNumber?: number; scene: number; newTrack: boolean }
  | { kind: "arrangement"; track: string; trackNumber?: number; beat: number; newTrack: boolean }
  | { kind: "simpler"; track: string | null; newDevice?: boolean }
  | { kind: "pad"; note: string; rack: string; track: string | null };

/** The longest track or device name in a target, in characters. */
const NAME_MAX = 28;

function shortName(name: string): string {
  const text = name.trim();
  return text.length > NAME_MAX ? `${text.slice(0, NAME_MAX - 1).trimEnd()}…` : text;
}

/** "New track 4", or "New track" when its number is unknown. */
function newTrackName(trackNumber: number | undefined, capital = true): string {
  return `${capital ? "New" : "new"} track${trackNumber ? ` ${trackNumber}` : ""}`;
}

/** "bar 5" on a bar line, else "bar 5, beat 2" (4/4). */
function barText(beat: number): string {
  const bar = Math.floor(beat / BAR_BEATS + 1e-9);
  const inBar = Math.floor(beat - bar * BAR_BEATS + 1e-9);
  return inBar > 0 ? `bar ${bar + 1}, beat ${inBar + 1}` : `bar ${bar + 1}`;
}

/**
 * A short description of where a record went, for Used: "Clip in 1-Audio, scene 3",
 * "New track 4, scene 3", "Simpler on 2-Drums", "Pad D1 in Drum Rack on 3-Kit",
 * "Arrangement 2-Audio at bar 5".
 */
export function placementTarget(p: Placement): string {
  switch (p.kind) {
    case "clip":
      return p.newTrack ? `${newTrackName(p.trackNumber)}, scene ${p.scene}` : `Clip in ${shortName(p.track)}, scene ${p.scene}`;
    case "arrangement":
      return `Arrangement ${p.newTrack ? newTrackName(p.trackNumber, false) : shortName(p.track)} at ${barText(p.beat)}`;
    case "simpler":
      return `${p.newDevice ? "New Simpler" : "Simpler"}${p.track ? ` on ${shortName(p.track)}` : ""}`;
    case "pad":
      return `Pad ${p.note} in ${shortName(p.rack)}${p.track ? ` on ${shortName(p.track)}` : ""}`;
  }
}

/** What Used shows for a record placed in a Set that hasn't been saved yet. */
export const UNSAVED_SET = "Unsaved Set";

/**
 * The project a file was imported into, from the path importIntoProject returns: the
 * folder that holds Samples/Imported ("…/My Song Project/Samples/Imported/x.wav" ->
 * "My Song Project"). Live's temp project (a name ending in "Temp Project", or anything
 * under "Live Recordings") gives "Unsaved Set". "" when the path doesn't match. The SDK
 * can't read the Set's own name, so this is the project folder, not the Set file.
 */
export function projectFromImportedPath(path: string): string {
  const parts = path.split(/[\\/]+/);
  const index = parts.findIndex((part, i) => i > 0 && part === "Samples" && parts[i + 1] === "Imported");
  if (index < 1) return "";
  const project = parts[index - 1].trim();
  if (!project) return "";
  if (/Temp Project$/i.test(project) || parts.slice(0, index).includes("Live Recordings")) return UNSAVED_SET;
  return project;
}

/**
 * The project folder a file sits in: the folder that holds Samples/Imported, Recorded,
 * Processed or Collected, as Live makes them, with the path's own separators
 * ("/…/My Song Project/Samples/Recorded/a.wav" -> "/…/My Song Project"). Live's temp project
 * counts, so an unsaved Set matches its own imports. "" for a file outside a project, such
 * as the User Library's Samples folder or a pack.
 */
export function projectPathFromPath(path: string): string {
  const m = /^(.*?[^\\/])[\\/]+Samples[\\/]+(?:Imported|Recorded|Processed|Collected)[\\/]/.exec(path);
  return m ? m[1] : "";
}

/** The project folder of the first path that sits in one (see projectPathFromPath); "" if none. Reads no further than that. */
export function projectPathOf(filePaths: Iterable<string>): string {
  for (const path of filePaths) {
    const project = path ? projectPathFromPath(path) : "";
    if (project) return project;
  }
  return "";
}

/** The track an object belongs to, found by walking up its parents. */
function trackOf(object: DataModelObject<V>): Track<V> | null {
  let current = object.parent;
  while (current && !(current instanceof Track)) current = current.parent;
  return current;
}

function slotIndex(track: Track<V>, slot: ClipSlot<V>): number {
  return track.clipSlots.findIndex((s) => s.handle.id === slot.handle.id);
}

function findSimpler(track: Track<V> | null): Simpler<V> | null {
  if (!(track instanceof MidiTrack)) return null;
  return track.devices.find((device): device is Simpler<V> => device instanceof Simpler) ?? null;
}

/** What a placement did: a line for the log, and where it went. */
interface Placed {
  log: string;
  placement: Placement;
}

async function placeInTrackSimpler(context: Context, track: MidiTrack<V>, filePath: string): Promise<Placed> {
  let simpler = findSimpler(track);
  const inserted = simpler === null;
  if (!simpler) simpler = context.getObjectFromHandle((await track.insertDevice("Simpler", track.devices.length)).handle, Simpler);
  await simpler.replaceSample(filePath);
  return {
    log: `sample in ${inserted ? "new " : ""}Simpler on "${track.name}"`,
    placement: { kind: "simpler", track: track.name, newDevice: inserted },
  };
}

/**
 * A new audio track. Live inserts it after the selected track, which is the one the user
 * right-clicked; the SDK can't choose the position. Notes in the result if it landed elsewhere.
 */
async function newAudioTrack(context: Context, after: Track<V> | null): Promise<{ track: AudioTrack<V>; note: string; number?: number }> {
  const song = context.application.song;
  const track = await song.createAudioTrack();
  const tracks = song.tracks.map((t) => t.handle.id);
  const index = tracks.indexOf(track.handle.id);
  const number = index >= 0 ? { number: index + 1 } : {};
  if (!after) return { track, note: "", ...number };
  const next = tracks.indexOf(after.handle.id) + 1 === index;
  return { track, note: next ? "" : ` (not next to "${after.name}")`, ...number };
}

/** Names the clip, and the new track if there is one, and turns looping on for a loop, as one undo step. */
function finishClip(context: Context, clip: AudioClip<V>, record: DigRecord, loop: boolean, newTrack: Track<V> | null): void {
  const name = clipName(record);
  context.withinTransaction(() => {
    clip.name = name;
    // Live names a track made by dropping a sample after the sample.
    if (newTrack) newTrack.name = name;
    if (loop) clip.looping = true;
  });
}

/** A Session clip in `slot`, warped (Live finds the tempo) and looping when `loop`. */
async function clipInSlot(context: Context, slot: ClipSlot<V>, filePath: string, record: DigRecord, loop: boolean, newTrack: Track<V> | null): Promise<void> {
  const clip = await slot.createAudioClip({ filePath, isWarped: loop });
  finishClip(context, clip, record, loop, newTrack);
}

function loopNote(loop: boolean): string {
  return loop ? ", warped and looping" : "";
}

async function placeInSlot(context: Context, slot: ClipSlot<V>, filePath: string, record: DigRecord, loop: boolean): Promise<Placed> {
  const track = trackOf(slot);
  const simpler = findSimpler(track);
  const rule = slotPlacement({ audioTrack: track instanceof AudioTrack, hasSimpler: simpler !== null, slotEmpty: slot.clip === null });
  if (rule === "simpler") {
    await simpler!.replaceSample(filePath);
    return { log: `sample in Simpler on "${track!.name}"`, placement: { kind: "simpler", track: track!.name } };
  }
  if (rule === "slot") {
    await clipInSlot(context, slot, filePath, record, loop, null);
    const scene = slotIndex(track!, slot) + 1;
    return {
      log: `clip in "${track!.name}" slot ${scene}${loopNote(loop)}`,
      placement: { kind: "clip", track: track!.name, scene, newTrack: false },
    };
  }
  // Same scene row on a new audio track.
  const row = Math.max(0, track ? slotIndex(track, slot) : 0);
  const { track: added, note, number } = await newAudioTrack(context, track);
  const target = added.clipSlots[row];
  if (!target) throw new Error("The new audio track has no clip slot in this scene");
  await clipInSlot(context, target, filePath, record, loop, added);
  return {
    log: `clip in new track "${added.name}" slot ${row + 1}${note}${loopNote(loop)}`,
    placement: { kind: "clip", track: added.name, trackNumber: number, scene: row + 1, newTrack: true },
  };
}

/** A clip in the track's first empty Session slot, or in a new scene at the end if none is empty. */
async function placeOnAudioTrack(context: Context, track: AudioTrack<V>, filePath: string, record: DigRecord, loop: boolean): Promise<Placed> {
  let index = firstEmptySlot(track.clipSlots.map((slot) => slot.clip !== null));
  if (index === null) {
    index = track.clipSlots.length;
    await context.application.song.createScene(-1);
  }
  const slot = track.clipSlots[index];
  if (!slot) throw new Error("Couldn't find an empty clip slot on this track");
  await clipInSlot(context, slot, filePath, record, loop, null);
  return {
    log: `clip in "${track.name}" slot ${index + 1}${loopNote(loop)}`,
    placement: { kind: "clip", track: track.name, scene: index + 1, newTrack: false },
  };
}

/**
 * An Arrangement clip at `start` on `track`, or on a new audio track after it when `track`
 * isn't an audio track or the clip would overlap one already there.
 */
async function placeInArrangement(
  context: Context,
  track: Track<V> | null,
  start: number,
  filePath: string,
  record: DigRecord,
  seconds: number | null,
  loop: boolean,
): Promise<Placed> {
  const length = arrangementLength(seconds, context.application.song.tempo, loop);
  const here = track instanceof AudioTrack && arrangementPlacement(track.arrangementClips, start, length) === "here" ? track : null;
  const { track: target, note, number } = here ? { track: here, note: "", number: undefined } : await newAudioTrack(context, track);
  // A loop is cut to `length`, which the overlap check used. Live may warp it a little longer.
  const duration = loop && length !== null ? { duration: length } : {};
  const clip = await target.createAudioClip({ filePath, startTime: start, isWarped: loop, ...duration });
  finishClip(context, clip, record, loop, here ? null : target);
  return {
    log: `Arrangement clip at beat ${start} on ${here ? "" : "new track "}"${target.name}"${note}${loopNote(loop)}`,
    placement: { kind: "arrangement", track: target.name, trackNumber: number, beat: start, newTrack: !here },
  };
}

/**
 * The note for a new Drum Rack pad: the first free one from C1 (36) up, then below C1
 * going down. Null when every note has a pad.
 */
export function nextFreePadNote(usedNotes: number[]): number | null {
  const used = new Set(usedNotes);
  for (let note = 36; note <= 127; note++) if (!used.has(note)) return note;
  for (let note = 35; note >= 0; note--) if (!used.has(note)) return note;
  return null;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** A MIDI note as Live names it: C3 is 60, so a Drum Rack's first pad, 36, is C1. */
export function noteName(note: number): string {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 2}`;
}

/** Adds a pad to `rack` on the next free note, with a Simpler holding `filePath`. */
async function placeOnNewPad(context: Context, rack: DrumRack<V>, filePath: string): Promise<Placed> {
  const note = nextFreePadNote(rack.chains.map((chain) => chain.receivingNote));
  if (note === null) throw new Error("This Drum Rack has no free pad: every note already has one.");
  const chain = context.getObjectFromHandle((await rack.insertChain(rack.chains.length)).handle, DrumChain);
  chain.receivingNote = note;
  const device = await chain.insertDevice("Simpler", 0);
  await context.getObjectFromHandle(device.handle, Simpler).replaceSample(filePath);
  return {
    log: `sample on new pad ${noteName(note)} of "${rack.name}"`,
    placement: { kind: "pad", note: noteName(note), rack: rack.name, track: trackOf(rack)?.name ?? null },
  };
}

/**
 * A note for a sample loaded into a Simpler or Drum Rack pad while the Set is unsaved, or
 * null. On the Set's first save Live copies the file out of its temp project but can leave the
 * Simpler pointing at the temp copy, which the user may then delete: the Simpler opens empty.
 */
export function unsavedSampleWarning(placement: Placement, project: string): string | null {
  if (project !== UNSAVED_SET || (placement.kind !== "simpler" && placement.kind !== "pad")) return null;
  return (
    "This Set isn't saved yet, so this sample is in Live's temporary project. " +
    "If Live asks to delete temporary files when you save, choose No, then use File > Collect All and Save: " +
    "otherwise the Simpler can lose its sample. If it does, use File > Manage Files, then Manage Set > Locate, " +
    "and search the project folder. That keeps your slices; loading the sample again loses them."
  );
}

/** What placeRecord did. */
export interface PlaceResult {
  /** For the log, such as `clip in "Audio 3" slot 2`. */
  log: string;
  /** For Used, such as "Clip in Audio 3, scene 2". */
  target: string;
  /** The project folder the file was imported into (see projectFromImportedPath); "" if unknown. */
  project: string;
  /** That folder's full path (see projectPathFromPath); "" if unknown. */
  projectPath: string;
  /** See unsavedSampleWarning. */
  warning: string | null;
}

/**
 * Imports `filePath` into the project and places it at `target`. `seconds` is the
 * recording's length, if known: under 30 seconds (or a record marked as a loop) comes in
 * warped and looping. Every target imports first, so the project is known for each.
 */
export async function placeRecord(
  context: Context,
  target: PlaceTarget,
  filePath: string,
  record: DigRecord,
  seconds: number | null = null,
): Promise<PlaceResult> {
  const imported = await context.resources.importIntoProject(filePath);
  const placed = await placeImported(context, target, imported, record, seconds);
  const project = projectFromImportedPath(imported);
  return {
    log: placed.log,
    target: placementTarget(placed.placement),
    project,
    projectPath: projectPathFromPath(imported),
    warning: unsavedSampleWarning(placed.placement, project),
  };
}

async function placeImported(context: Context, target: PlaceTarget, imported: string, record: DigRecord, seconds: number | null): Promise<Placed> {
  const loop = isLoopLike(record, seconds);
  switch (target.kind) {
    case "slot":
      return placeInSlot(context, target.slot, imported, record, loop);
    case "audioTrack":
      return placeOnAudioTrack(context, target.track, imported, record, loop);
    case "arrangement":
      return placeInArrangement(context, target.track, target.start, imported, record, seconds, loop);
    case "track":
      return placeInTrackSimpler(context, target.track, imported);
    case "pad":
      return placeOnNewPad(context, target.rack, imported);
    case "simpler": {
      await target.simpler.replaceSample(imported);
      const track = trackOf(target.simpler);
      return {
        log: `sample in Simpler "${target.simpler.name}"${track ? ` on "${track.name}"` : ""}`,
        placement: { kind: "simpler", track: track?.name ?? null },
      };
    }
  }
}
