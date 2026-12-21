import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AudioTrack,
  ClipSlot,
  DataModelObject,
  DrumRack,
  initialize,
  MidiTrack,
  Simpler,
  TakeLane,
  Track,
  type ActivationContext,
  type ArrangementSelection,
  type ContextMenuScope,
  type ExtensionContext,
  type Handle,
} from "@ableton-extensions/sdk";
import pageHtml from "page-html";
import { showMessage } from "./dialog.js";
import { downloadRecordInfo, progressReporter, realDownloadDeps, removeDownload, type Downloaded } from "./download.js";
import { platformOf } from "./model.js";
import { parseDialogResult } from "./protocol.js";
import { placeRecord, type PlaceTarget } from "./place.js";
import { currentProjectPath, type SongLike } from "./project.js";
import { redactSettings } from "./redact.js";
import { LOGGED_OUT, loginForDownload } from "./sources/freesound-auth.js";
import { startPageServer } from "./server.js";
import { appendUsed, loadState, putFirstInHistory, saveState } from "./state.js";
import { findFfmpeg, isCancelled, throwIfCancelled, ytDlpFinder } from "./ytdlp.js";

/** Finds yt-dlp once per path setting (running it takes about a second). */
const findYtDlp = ytDlpFinder();

/** ffmpeg, found once: with it, downloads under 10 minutes become WAV files, which Live loads about twice as fast. */
let ffmpegLookup: Promise<string | null> | null = null;
const ffmpeg = (): Promise<string | null> => {
  if (!ffmpegLookup) {
    ffmpegLookup = findFfmpeg();
    // Remember only a found ffmpeg, so an install made while Live is open is picked up.
    void ffmpegLookup.then((path) => {
      if (path === null) ffmpegLookup = null;
    });
  }
  return ffmpegLookup;
};

type V = "1.0.0";
type Context = ExtensionContext<V>;

const TITLE = "Crate Dig";
const DIALOG_WIDTH = 640;
const DIALOG_HEIGHT = 540;
/** Development only: log each step (set CRATE_DIG_DEBUG). Never logs the Discogs token. */
const DEBUG = Boolean(process.env.CRATE_DIG_DEBUG);

function debug(message: string): void {
  if (DEBUG) console.log(`[crate-dig] ${message}`);
}

/** The handle a context-menu command receives: a Handle, or (in some versions) its bare bigint id. */
function toHandle(arg: unknown): Handle {
  return typeof arg === "bigint" ? { id: arg } : (arg as Handle);
}

/**
 * Where an Arrangement selection places a record: its start, on the first selected track
 * (or the track of a selected take lane), if any.
 */
function arrangementTarget(context: Context, arg: unknown): PlaceTarget {
  const selection = arg as ArrangementSelection;
  let track: Track<V> | null = null;
  for (const handle of selection.selected_lanes ?? []) {
    const lane = context.getObjectFromHandle(handle, DataModelObject);
    if (lane instanceof Track) track = lane;
    else if (lane instanceof TakeLane && lane.parent instanceof Track) track = lane.parent;
    if (track) break;
  }
  return { kind: "arrangement", track, start: selection.time_selection_start };
}

/** Developer Mode may not set the storage or temp folder; installed extensions always get them. */
function statePath(context: Context): string {
  return join(context.environment.storageDirectory ?? tmpdir(), "state.json");
}

function downloadFolder(context: Context): string {
  return join(context.environment.tempDirectory ?? tmpdir(), "crate-dig");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Opens the dig dialog; on Use This, downloads the record and places it at `target`. */
async function dig(context: Context, target: PlaceTarget): Promise<void> {
  const path = statePath(context);
  const state = loadState(path, (message) => console.log(message));
  const ytDlp = await findYtDlp(state.settings.ytDlpPath);
  debug(`state ${path}: settings ${JSON.stringify(redactSettings(state.settings))}, ${state.history.length} in history`);
  debug(`yt-dlp ${ytDlp ?? "not found"}`);

  // For This project in Used: the Set's project folder, from the files its clips and Simplers use.
  const walk = { objects: 0, ms: 0 };
  let project = "";
  try {
    project = currentProjectPath(context.application.song as unknown as SongLike, { stats: walk });
  } catch (error) {
    debug(`project walk failed: ${errorMessage(error)}`);
  }
  debug(`project ${project ? "found" : "not known"} after ${walk.objects} objects in ${walk.ms.toFixed(1)} ms`);

  const server = await startPageServer(
    pageHtml,
    { ...state, ytDlpFound: ytDlp !== null, ffmpegFound: (await ffmpeg()) !== null, platform: platformOf(process.platform), currentProjectPath: project },
    { onRequest: (line) => debug(`page ${line}`) },
  );
  let resultText = "";
  try {
    debug(`dialog ${server.url}`);
    const opened = Date.now();
    resultText = await context.ui.showModalDialog(server.url, DIALOG_WIDTH, DIALOG_HEIGHT);
    // Never log the text itself: it holds the keys.
    debug(`dialog closed after ${Date.now() - opened} ms: ${resultText.trim() ? `${resultText.length} characters from the page` : "nothing (window closed?)"}`);
  } catch (error) {
    debug(`dialog failed, treated as cancel: ${errorMessage(error)}`);
  } finally {
    await server.close();
  }

  // The raw result holds the token, so only the parsed, redacted result is logged.
  const parsed = parseDialogResult(resultText, state.settings);
  debug(`dialog result ${parsed.action}, settings ${JSON.stringify(redactSettings(parsed.settings))}`);
  try {
    // An empty or broken result (the page failed to load, or the window was closed)
    // carries no settings or history: keep what was saved.
    if (resultText.trim().startsWith("{")) {
      saveState(path, { settings: parsed.settings, history: parsed.history, saved: parsed.saved, used: parsed.used });
    }
  } catch (error) {
    console.error(`[crate-dig] could not save state: ${errorMessage(error)}`);
  }
  if (parsed.action !== "use") return;

  const record = parsed.record;
  debug(`use ${record.source} ${record.id}: ${record.artist} - ${record.title}`);
  const warnings: string[] = [];
  const log = (m: string) => console.log(m);
  let downloaded: Downloaded | null = null;
  try {
    await context.ui.withinProgressDialog(`Getting "${record.title}"…`, {}, async (update, signal) => {
      const progress = progressReporter(update, record.title);
      // ffmpeg makes WAV files only with Save as WAV on, but always converts formats Live can't open (Opus, WebM).
      const ff = await ffmpeg();
      throwIfCancelled(signal);
      // Freesound originals need the login, refreshed first if it expires within a minute.
      // Cancel doesn't stop the refresh: Freesound may already have swapped the tokens, and
      // the new ones must be saved. It has its own time limit instead.
      const login = await loginForDownload(record, parsed.settings, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS) }));
      if (login.settings) {
        debug(login.loggedOut ? "Freesound refused the refresh token: logged out, downloading the preview" : "Freesound login refreshed");
        try {
          saveState(path, { settings: login.settings, history: parsed.history });
        } catch (error) {
          console.error(`[crate-dig] could not save state: ${errorMessage(error)}`);
        }
      }
      throwIfCancelled(signal);
      if (login.loggedOut) warnings.push(`Freesound logged you out, so this sound came in as its MP3 preview. ${LOGGED_OUT}`);
      const deps = {
        ...realDownloadDeps(await findYtDlp(parsed.settings.ytDlpPath), parsed.settings.wav ? ff : null, ff),
        log,
        freesoundToken: login.token,
        signal,
        onProgress: progress,
      };
      debug(
        record.source === "discogs"
          ? `downloading with yt-dlp ${deps.ytDlp ?? "not found"}`
          : login.token && record.fileType
            ? `downloading Freesound original ${record.id} (${record.fileType})`
            : `downloading ${record.audioUrl}`,
      );
      downloaded = await downloadRecordInfo(record, downloadFolder(context), deps);
      const { path: file, seconds, tagged } = downloaded;
      debug(`downloaded ${file}, ${seconds === null ? "length unknown" : `${seconds} s`}, ${tagged ? "tagged" : "not tagged"}`);
      throwIfCancelled(signal);
      progress({ stage: "place" });
      const placed = await placeRecord(context, target, file, record, seconds);
      console.log(`[crate-dig] ${placed.log}`);
      // Once per unsaved Set (its temp project) per session.
      if (placed.warning && !warnedProjects.has(placed.projectPath)) {
        warnedProjects.add(placed.projectPath);
        warnings.push(placed.warning);
      }
      // The page can't know the import worked (the dialog is closed by now), so Used is added to here.
      try {
        appendUsed(path, { record, usedAt: Date.now(), target: placed.target, project: placed.project, projectPath: placed.projectPath }, log);
      } catch (error) {
        console.error(`[crate-dig] could not save Used: ${errorMessage(error)}`);
      }
    });
  } catch (error) {
    // The record goes first in History, so the dialog shows it again next time.
    try {
      putFirstInHistory(path, record, log);
    } catch (saveError) {
      console.error(`[crate-dig] could not save state: ${errorMessage(saveError)}`);
    }
    if (isCancelled(error)) {
      debug("progress dialog cancelled: stopped, nothing placed");
      return;
    }
    console.error("[crate-dig] failed", error);
    await showMessage(context.ui, TITLE, [errorMessage(error)]).catch(() => undefined);
    return;
  } finally {
    // importIntoProject copied the file into the project (or it failed): the download goes.
    const done = downloaded as Downloaded | null;
    if (done) await removeDownload(done.folder, { log });
  }
  if (warnings.length) await showMessage(context.ui, TITLE, warnings).catch(() => undefined);
}

/** How long a Freesound login refresh may take before a download goes on without it. */
const LOGIN_TIMEOUT_MS = 15_000;

/** Unsaved Sets (temp project paths) already warned about this session. */
const warnedProjects = new Set<string>();

interface MenuItem {
  scope: ContextMenuScope<V>;
  title: string;
  command: string;
  target: (context: Context, arg: unknown) => PlaceTarget;
}

const MENU: MenuItem[] = [
  {
    scope: "ClipSlot",
    title: "Crate Dig…",
    command: "crateDig.slot",
    target: (context, arg) => ({ kind: "slot", slot: context.getObjectFromHandle(toHandle(arg), ClipSlot) }),
  },
  {
    scope: "MidiTrack",
    title: "Crate Dig into Simpler…",
    command: "crateDig.track",
    target: (context, arg) => ({ kind: "track", track: context.getObjectFromHandle(toHandle(arg), MidiTrack) }),
  },
  {
    scope: "AudioTrack",
    title: "Crate Dig onto This Track…",
    command: "crateDig.audioTrack",
    target: (context, arg) => ({ kind: "audioTrack", track: context.getObjectFromHandle(toHandle(arg), AudioTrack) }),
  },
  {
    scope: "AudioTrack.ArrangementSelection",
    title: "Crate Dig at This Time…",
    command: "crateDig.arrangement",
    target: arrangementTarget,
  },
  {
    scope: "MidiTrack.ArrangementSelection",
    title: "Crate Dig at This Time…",
    command: "crateDig.arrangementMidi",
    target: arrangementTarget,
  },
  {
    scope: "Simpler",
    title: "Crate Dig into This Simpler…",
    command: "crateDig.simpler",
    target: (context, arg) => ({ kind: "simpler", simpler: context.getObjectFromHandle(toHandle(arg), Simpler) }),
  },
  {
    scope: "DrumRack",
    title: "Crate Dig onto a New Pad…",
    command: "crateDig.pad",
    target: (context, arg) => ({ kind: "pad", rack: context.getObjectFromHandle(toHandle(arg), DrumRack) }),
  },
];

export function activate(activation: ActivationContext) {
  const context = initialize(activation, "1.0.0");
  console.log("[crate-dig] loaded");
  // Look for yt-dlp now, so the first dialog opens without waiting for it.
  void findYtDlp(loadState(statePath(context), (m) => console.log(m)).settings.ytDlpPath);
  void ffmpeg();

  let busy = false;
  for (const item of MENU) {
    context.commands.registerCommand(item.command, (arg: unknown) => {
      if (busy) {
        console.log(`[crate-dig] ${item.command} ignored: Crate Dig is already open`);
        return;
      }
      debug(`${item.command}`);
      busy = true;
      void (async () => {
        try {
          await dig(context, item.target(context, arg));
        } catch (error) {
          console.error("[crate-dig] failed", error);
          await showMessage(context.ui, TITLE, [errorMessage(error)]).catch(() => undefined);
        } finally {
          busy = false;
        }
      })();
    });
    void context.ui.registerContextMenuAction(item.scope, item.title, item.command);
  }
}
