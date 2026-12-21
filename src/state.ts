import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { defaultSettings, HISTORY_LIMIT, SAVED_LIMIT, USED_LIMIT, type DigRecord, type SavedRecord, type Settings, type UsedRecord } from "./model.js";
import { normalizeHistory, normalizeSaved, normalizeSettings, normalizeUsed } from "./protocol.js";

/** What `state.json` holds: the last settings, the records heard (most recent first), Saved (My Crate) and Used. */
export interface SavedState {
  settings: Settings;
  history: DigRecord[];
  saved: SavedRecord[];
  used: UsedRecord[];
}

function defaults(): SavedState {
  return { settings: defaultSettings(), history: [], saved: [], used: [] };
}

/**
 * Reads `state.json`. Missing gives defaults quietly. A file that can't be read or isn't
 * valid is renamed to `state.json.bad-<time>` first, so nothing saves over it, and the
 * defaults come with a log line.
 */
export function loadState(path: string, log: (message: string) => void = () => {}, now: () => number = Date.now): SavedState {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaults();
    return setAside(path, `could not read state: ${String(error)}`, log, now);
  }
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object");
    const obj = value as Record<string, unknown>;
    return {
      settings: normalizeSettings(obj.settings),
      history: normalizeHistory(obj.history),
      saved: normalizeSaved(obj.saved),
      used: normalizeUsed(obj.used),
    };
  } catch (error) {
    return setAside(path, `state.json is not valid: ${String(error)}`, log, now);
  }
}

/** Renames a bad state file to `<path>.bad-<time>` and logs it; the defaults. */
function setAside(path: string, why: string, log: (message: string) => void, now: () => number): SavedState {
  const aside = `${path}.bad-${new Date(now()).toISOString().replace(/[:.]/g, "-")}`;
  try {
    renameSync(path, aside);
    log(`[crate-dig] ${why}. Moved it to ${aside} and started with defaults.`);
  } catch (error) {
    log(`[crate-dig] ${why}. Couldn't move it aside (${String(error)}); using defaults.`);
  }
  return defaults();
}

/**
 * Writes `state.json` through a temp file and a rename, so a crash never leaves half a file.
 * Without `saved` or `used`, the lists already in the file are kept.
 */
export function saveState(
  path: string,
  state: { settings: Settings; history: DigRecord[]; saved?: SavedRecord[]; used?: UsedRecord[] },
): void {
  mkdirSync(dirname(path), { recursive: true });
  const old = state.saved && state.used ? null : loadState(path);
  const saved = state.saved ?? old!.saved;
  const used = state.used ?? old!.used;
  const data = {
    settings: state.settings,
    history: state.history.slice(0, HISTORY_LIMIT),
    saved: saved.slice(0, SAVED_LIMIT),
    used: used.slice(0, USED_LIMIT),
  };
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(data, null, 2));
  renameSync(temp, path);
}

/** Adds `entry` first in Used in `state.json`, keeping everything else. Keeps the last USED_LIMIT. */
export function appendUsed(path: string, entry: UsedRecord, log: (message: string) => void = () => {}): void {
  const state = loadState(path, log);
  saveState(path, { ...state, used: [entry, ...state.used].slice(0, USED_LIMIT) });
}

/** Puts `record` first in History in `state.json`, once, keeping everything else (after a Use This that failed). */
export function putFirstInHistory(path: string, record: DigRecord, log: (message: string) => void = () => {}): void {
  const state = loadState(path, log);
  const rest = state.history.filter((r) => r.source !== record.source || r.id !== record.id);
  saveState(path, { ...state, history: [record, ...rest] });
}
