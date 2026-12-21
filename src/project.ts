/**
 * The project folder of the Set open in Live. The SDK has no Set name or path, so it is
 * worked out from the files the Set uses: the first audio clip (Session or Arrangement) or
 * Simpler sample (Drum Rack pads too) whose file sits in a project folder. See
 * projectPathFromPath for the rule.
 *
 * The walk reads Live's objects one property at a time, so it is capped: it stops at the
 * first match, after PROJECT_WALK_MAX_OBJECTS objects or after PROJECT_WALK_MAX_MS,
 * whichever comes first. It only reads the shape it needs, so tests can pass plain objects.
 */

import { projectPathOf } from "./place.js";

/** The most objects the walk reads. */
export const PROJECT_WALK_MAX_OBJECTS = 500;
/** The longest the walk runs, in milliseconds. */
export const PROJECT_WALK_MAX_MS = 300;

/** The parts of Live's Song the walk reads. */
export interface SongLike {
  tracks: unknown[];
}

interface WalkOptions {
  /** Milliseconds, for the time cap; performance.now by default. */
  clock?: () => number;
  /** Filled in with how many objects the walk read and how long it took. */
  stats?: { objects: number; ms: number };
}

/** Reads a property, or undefined if reading it throws (an object Live has deleted). */
function read(object: unknown, key: string): unknown {
  try {
    return object !== null && typeof object === "object" ? (object as Record<string, unknown>)[key] : undefined;
  } catch {
    return undefined;
  }
}

function list(object: unknown, key: string): unknown[] {
  const value = read(object, key);
  return Array.isArray(value) ? value : [];
}

/**
 * The file paths of the Set's audio clips and Simpler samples, track by track: Session
 * clips, then Arrangement clips, then devices (into rack chains). `visit` is called for
 * each object read and returns false to stop.
 */
function* filePaths(song: SongLike, visit: () => boolean): Generator<string> {
  for (const track of list(song, "tracks")) {
    if (!visit()) return;
    for (const slot of list(track, "clipSlots")) {
      if (!visit()) return;
      const clip = read(slot, "clip");
      if (!clip) continue;
      if (!visit()) return;
      const path = read(clip, "filePath");
      if (typeof path === "string") yield path;
    }
    for (const clip of list(track, "arrangementClips")) {
      if (!visit()) return;
      const path = read(clip, "filePath");
      if (typeof path === "string") yield path;
    }
    yield* devicePaths(list(track, "devices"), visit);
  }
}

function* devicePaths(devices: unknown[], visit: () => boolean): Generator<string> {
  for (const device of devices) {
    if (!visit()) return;
    const sample = read(device, "sample");
    if (sample) {
      const path = read(sample, "filePath");
      if (typeof path === "string") yield path;
    }
    for (const chain of list(device, "chains")) {
      if (!visit()) return;
      yield* devicePaths(list(chain, "devices"), visit);
    }
  }
}

/** The project folder of the Set, or "" if no file within the walk's caps sits in one. */
export function currentProjectPath(song: SongLike, options: WalkOptions = {}): string {
  const clock = options.clock ?? (() => performance.now());
  const start = clock();
  let objects = 0;
  let ms = 0;
  const visit = () => {
    ms = clock() - start;
    if (objects >= PROJECT_WALK_MAX_OBJECTS || ms >= PROJECT_WALK_MAX_MS) return false;
    objects++;
    return true;
  };
  try {
    return projectPathOf(filePaths(song, visit));
  } catch {
    return "";
  } finally {
    if (options.stats) Object.assign(options.stats, { objects, ms });
  }
}
