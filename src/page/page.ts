/**
 * The Crate Dig dialog page. Runs in Live's web dialog, served from http://localhost.
 * Loads the state from /state, shuffles in the page, and closes with close_and_send.
 * API data only ever goes into the DOM through textContent or attributes.
 */

import {
  CRATE_SOURCES,
  MODES,
  NOTE_MAX,
  type CrateSource,
  type DialogResult,
  type DialogState,
  type DigRecord,
  type Mode,
  type Platform,
  type SavedRecord,
  type Settings,
  type UsedRecord,
} from "../model.js";
import { normalizeSaved, normalizeUsed } from "../protocol.js";
import { digCombined, type CombinedDig, type DigStep } from "../shuffle.js";
import {
  authorizeUrl,
  codeChallenge,
  freshAuth,
  LOGGED_OUT,
  LOGIN_REJECTED,
  logIn,
  newState,
  newVerifier,
  pastedCode,
  refreshDue,
} from "../sources/freesound-auth.js";
import {
  MODE_SOURCES,
  RECORD_COUNTRY_GROUPS,
  RECORD_DECADES,
  RECORD_GENRES,
  SOUND_LENGTHS,
  SOUND_LICENSES,
  SOURCE_LABELS,
} from "../sources/combined.js";
import {
  availableSources,
  buildResult,
  chipLabel,
  historyLabel,
  coverUrl,
  restoreAt,
  freesoundLoginText,
  formatTime,
  COPIED_TOAST,
  copyHint,
  crateKey,
  digStatus,
  discName,
  modeName,
  previewErrorMessage,
  isFileMissing,
  digAheadFits,
  digKey,
  ffmpegHint,
  guideLinkParts,
  guidesFor,
  keyAction,
  linkAddress,
  loadedSettings,
  previousRecord,
  pushHistory,
  recordDetails,
  safeUrl,
  sameRecord,
  seekFraction,
  setupNote,
  setupSteps,
  shouldDigAhead,
  viaLabel,
  filterSaved,
  isSaved,
  removeSaved,
  removeUsed,
  savedCopyToast,
  savedListText,
  SAVED_FULL,
  setSavedNote,
  toggleSaved,
  usedListText,
  coverKind,
  thumbUrl,
  rowMeta,
  usedRowMeta,
  crateEmptyText,
  previewAction,
  moveIndex,
  crateKeyAction,
  digToastText,
  isArchiveSource,
  usedShown,
  THIS_PROJECT_UNKNOWN,
  clearUsedShown,
  clearButtonText,
  setupLines,
  waitAtMost,
  type CrateTab,
  type FocusKind,
  type Guide,
  type GuideId,
} from "./logic.js";

// --- Host and YouTube globals ---

interface YTPlayer {
  loadVideoById(id: string): void;
  cueVideoById(id: string): void;
  playVideo(): void;
  stopVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(percent: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  setSize(width: number, height: number): void;
}

/** YT.PlayerState values. */
const YT_PLAYING = 1;
const YT_BUFFERING = 3;

declare global {
  interface Window {
    webkit?: { messageHandlers?: { live?: { postMessage(message: unknown): void } } };
    chrome?: { webview?: { postMessage(message: unknown): void } };
    onYouTubeIframeAPIReady?: () => void;
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          width: number;
          height: number;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (event: { target: YTPlayer }) => void;
            onError?: (event: { data: number }) => void;
            onStateChange?: (event: { data: number }) => void;
          };
        },
      ) => YTPlayer;
    };
  }
}

// --- Elements ---

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const HINT = "Space digs · P plays · R restarts · S saves · M My Crate · Enter uses · Esc closes";

const ui = {
  modeSwitch: $("mode-switch"),
  modeButtons: Object.fromEntries(MODES.map((m) => [m, $<HTMLButtonElement>(`mode-${m}`)])) as Record<Mode, HTMLButtonElement>,
  filterSets: Object.fromEntries(MODES.map((m) => [m, $(`${m}-filters`)])) as Record<Mode, HTMLElement>,
  settingsButton: $<HTMLButtonElement>("settings-button"),
  crateButton: $<HTMLButtonElement>("crate-button"),
  crateBadge: $("crate-badge"),
  filters: $("filters"),
  panel: document.querySelector<HTMLElement>(".panel")!,
  footer: document.querySelector<HTMLElement>(".footer")!,
  recordsDecade: $<HTMLSelectElement>("records-decade"),
  recordsGenre: $<HTMLSelectElement>("records-genre"),
  recordsCountry: $<HTMLSelectElement>("records-country"),
  recordsTerms: $<HTMLInputElement>("records-terms"),
  soundsTerms: $<HTMLInputElement>("sounds-terms"),
  soundsLength: $<HTMLSelectElement>("sounds-length"),
  soundsLicense: $<HTMLSelectElement>("sounds-license"),
  shuffle: $<HTMLButtonElement>("shuffle"),
  shuffleLabel: $<HTMLElement>("shuffle-label"),
  empty: $("empty"),
  emptyTitle: $("empty-title"),
  emptyHint: $("empty-hint"),
  stage: $("stage"),
  staleLabel: $("stale-label"),
  setup: $("setup"),
  setupLead: $("setup-lead"),
  setupSteps: $("setup-steps"),
  setupSettings: $<HTMLButtonElement>("setup-settings"),
  record: $("record"),
  recordTop: $("record-top"),
  disc: $("disc"),
  discLabel: $("disc-label"),
  discImg: $<HTMLImageElement>("disc-img"),
  discName: $("disc-name"),
  discTitle: $("disc-title"),
  ytBox: $("yt-box"),
  tile: $("tile"),
  tileImg: $<HTMLImageElement>("tile-img"),
  details: $("details"),
  title: $("title"),
  artist: $("artist"),
  detailLine: $("detail-line"),
  via: $("via"),
  save: $<HTMLButtonElement>("save"),
  note: $<HTMLInputElement>("note"),
  url: $<HTMLButtonElement>("url"),
  urlText: $("url-text"),
  toast: $("toast"),
  toastText: $("toast-text"),
  toastUndo: $<HTMLButtonElement>("toast-undo"),
  toastOk: $("toast-ok"),
  player: $("player"),
  play: $<HTMLButtonElement>("play"),
  restart: $<HTMLButtonElement>("restart"),
  iconPlay: $("icon-play") as unknown as SVGElement,
  iconPause: $("icon-pause") as unknown as SVGElement,
  playSpinner: $<HTMLElement>("play-spinner"),
  elapsed: $("elapsed"),
  track: $("track"),
  progress: $("progress"),
  handle: $("handle"),
  duration: $("duration"),
  ytBar: $("yt-bar"),
  ytPlay: $<HTMLButtonElement>("yt-play"),
  ytIconPlay: $("yt-icon-play") as unknown as SVGElement,
  ytIconPause: $("yt-icon-pause") as unknown as SVGElement,
  ytRestart: $<HTMLButtonElement>("yt-restart"),
  ytTime: $("yt-time"),
  ytElapsed: $("yt-elapsed"),
  ytDuration: $("yt-duration"),
  audio: $<HTMLAudioElement>("audio"),
  volumes: [...document.querySelectorAll<HTMLInputElement>(".volume-slider")],
  settings: $("settings"),
  discogsToken: $<HTMLInputElement>("discogs-token"),
  europeanaKey: $<HTMLInputElement>("europeana-key"),
  europeanaKeyBlock: $("europeana-key-block"),
  europeanaKeyNote: $("europeana-key-note"),
  freesoundKey: $<HTMLInputElement>("freesound-key"),
  fsLoggedOut: $("fs-loggedout"),
  fsLogin: $<HTMLButtonElement>("fs-login"),
  fsLoginSteps: $("fs-login-steps"),
  fsLoginLink: $("fs-login-link"),
  fsCode: $<HTMLInputElement>("fs-code"),
  fsCodeSubmit: $<HTMLButtonElement>("fs-code-submit"),
  fsLoginCancel: $<HTMLButtonElement>("fs-login-cancel"),
  fsLoginMessage: $("fs-login-message"),
  fsLoggedIn: $("fs-loggedin"),
  fsUser: $("fs-user"),
  fsLogout: $<HTMLButtonElement>("fs-logout"),
  fsOriginals: $<HTMLInputElement>("fs-originals"),
  fsKeyBlock: $("fs-key-block"),
  ytDlpPath: $<HTMLInputElement>("ytdlp-path"),
  sourceBoxes: Object.fromEntries(CRATE_SOURCES.map((s) => [s, $<HTMLInputElement>(`source-${s}`)])) as Record<CrateSource, HTMLInputElement>,
  autoplay: $<HTMLInputElement>("autoplay"),
  wav: $<HTMLInputElement>("wav"),
  wavHint: $("wav-hint"),
  ytDlpStatus: $("ytdlp-status"),
  settingsDone: $<HTMLButtonElement>("settings-done"),
  back: $<HTMLButtonElement>("back"),
  backText: $("back-text"),
  clearHistory: $<HTMLButtonElement>("clear-history"),
  history: $("history"),
  stripBar: $("strip-bar"),
  stripThumb: $("strip-thumb"),
  mycrate: $("mycrate"),
  crateDone: $<HTMLButtonElement>("crate-done"),
  tabs: { saved: $<HTMLButtonElement>("tab-saved"), used: $<HTMLButtonElement>("tab-used") } as Record<CrateTab, HTMLButtonElement>,
  counts: { saved: $("count-saved"), used: $("count-used") } as Record<CrateTab, HTMLElement>,
  crateFilter: $<HTMLInputElement>("crate-filter"),
  copyList: $<HTMLButtonElement>("copy-list"),
  thisProject: $<HTMLButtonElement>("this-project"),
  clearUsed: $<HTMLButtonElement>("clear-used"),
  crateList: $("crate-list"),
  crateRows: $("crate-rows"),
  crateEmpty: $("crate-empty"),
  rowAudio: $<HTMLAudioElement>("row-audio"),
  digToast: $("dig-toast"),
  digToastText: $("dig-toast-text"),
  digSpinner: $("dig-spinner"),
  status: $("status"),
  cancel: $<HTMLButtonElement>("cancel"),
  use: $<HTMLButtonElement>("use"),
};

// --- State ---

let settings: Settings = loadedSettings(undefined);
let history: DigRecord[] = [];
/** Saved (My Crate in code), newest first. */
let saved: SavedRecord[] = [];
/** Used: records brought into the Set, newest first. Only Clear changes it here; the extension adds to it. */
let used: UsedRecord[] = [];
/** Whether Used was cleared, so the dialog sends it when it closes. */
let usedChanged = false;
/** The Clear button (History's, under the record, or Used's, in My Crate) that was clicked once and waits for a second click ("Clear?"). */
let clearArmed: "history" | "used" | null = null;
let clearTimer = 0;
/** The tab My Crate shows. */
let crateTab: CrateTab = "saved";
/** Each tab's filter text and scroll position, kept while the dialog is open. */
const crateFilters: Record<CrateTab, string> = { saved: "", used: "" };
const crateScroll: Record<CrateTab, number> = { saved: 0, used: 0 };
/** The row Up and Down move, Enter opens and Space previews; -1 for none. */
let activeRow = -1;
/** A record was opened from My Crate: Back returns there, on the same tab and scroll position. */
let returnToCrate = false;
/** The project folder of the Set open in Live, from /state; "" when it isn't known. */
let currentProject = "";
/** The row whose audio plays in the list ("source:id"), or null. */
let previewKey: string | null = null;
let current: DigRecord | null = null;
/**
 * Saved records whose audio or video is gone (it failed to load), by "source:id": the card
 * says "Not available any more" and Use This is off. They stay in Saved until removed.
 */
const goneRecords = new Set<string>();
/** The YouTube video YouTube's player refused (removed, private, blocked here): Use This would fail too. */
let unplayableYoutubeId: string | null = null;
let ytDlpFound = false;
let ffmpegFound = false;
let platform: Platform = "mac";
let initialYtDlpPath = "";
let loaded = false;
let shuffling = false;
let closed = false;

/**
 * The next record, dug in the background while the user looks at or listens to this one,
 * so Dig! shows it at once. `dig` is undefined while it is still digging and null if it
 * failed. At most one is pending; it is dropped when the mode, a filter, a source switch or
 * a key changes.
 */
interface DigAhead {
  key: string;
  done: Promise<void>;
  dig: CombinedDig | null | undefined;
  /** The provider it is searching, for the digging toast if the user digs before it lands. */
  step: DigStep | null;
  /** Aborts its requests, when it is dropped or stopped. */
  abort: AbortController;
}
let ahead: DigAhead | null = null;
/** Each source's number of matches by source and filters, so a dig can skip the search that only counts. */
const crateSizes = new Map<string, number>();
/** Modes whose setup note ("Discogs is off: …") has been shown this time the dialog is open. */
const notedModes = new Set<Mode>();
let aheadTimer = 0;

/**
 * A Freesound login in progress: the PKCE verifier and state, kept only in memory, and the
 * login link made from them. Null when the login steps aren't showing.
 */
let pendingLogin: { verifier: string; state: string; url: string } | null = null;
/** The code is being exchanged for tokens. */
let loggingIn = false;
/** A refresh of the Freesound login that is running, so digs share it. */
let refreshing: Promise<void> | null = null;
/** Said after the next dig when Freesound refused to refresh the login and there is no key to fall back on. */
let loginLostNote = "";
/** How long to wait after a filter change before digging ahead, so typing a word doesn't dig for each letter. */
const AHEAD_DELAY_MS = 500;

// --- Helpers ---

/** Shows `text`, or the key hint when there is nothing to say. */
function setStatus(text: string, error = false): void {
  ui.status.textContent = text || HINT;
  ui.status.title = text;
  ui.status.classList.toggle("error", error && Boolean(text));
}

function show(el: Element, visible: boolean): void {
  el.classList.toggle("hidden", !visible);
}

function option(value: string, label = value): HTMLOptionElement {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  return o;
}

function fillSelect(select: HTMLSelectElement, values: readonly string[], anyLabel = "Any"): void {
  select.replaceChildren(option("", anyLabel), ...values.map((v) => option(v)));
}

/** Fills a select from {value, label} pairs; adds "Any" first unless the list has a "" value. */
function fillPairs(select: HTMLSelectElement, pairs: readonly { value: string; label: string }[], anyLabel: string): void {
  const options = pairs.map((p) => option(p.value, p.label));
  if (!pairs.some((p) => p.value === "")) options.unshift(option("", anyLabel));
  select.replaceChildren(...options);
}

/** Selects `value`, adding it as an option if the list doesn't have it (an old or custom value). */
function setSelect(select: HTMLSelectElement, value: string): void {
  if (![...select.options].some((o) => o.value === value)) select.append(option(value));
  select.value = value;
}

function focusKind(target: EventTarget | null): FocusKind {
  if (!(target instanceof HTMLElement)) return "other";
  if (target instanceof HTMLSelectElement) return "select";
  if (target.getAttribute("role") === "slider" || (target instanceof HTMLInputElement && target.type === "range")) return "slider";
  if (target.classList.contains("row")) return "row";
  const textField =
    (target instanceof HTMLInputElement && target.type !== "checkbox" && target.type !== "radio") ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable;
  // A key, token or path field in Settings, a filter's text field, or another field on the page (a note, the Saved filter).
  if (textField) return ui.settings.contains(target) ? "setting" : target.closest("#filters") ? "text" : "field";
  // Links, checkboxes and <summary> handle Space and Enter themselves, like buttons.
  if (
    target instanceof HTMLButtonElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLAudioElement ||
    target instanceof HTMLAnchorElement ||
    target.tagName === "SUMMARY"
  ) {
    return "button";
  }
  return "other";
}

const COPY_ICON =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';

/** A copy chip: a button with a copy icon and `address`, which copies `url` (see copyAddress). */
function copyChip(url: string, address: string): HTMLButtonElement {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "copy-chip";
  chip.dataset.url = url;
  chip.title = "Copy link";
  chip.setAttribute("aria-label", `Copy link: ${url}`);
  chip.innerHTML = COPY_ICON;
  const text = document.createElement("span");
  text.className = "chip-address";
  text.textContent = address;
  chip.append(text);
  return chip;
}

/**
 * The steps of a guide as list items. A link is its words as plain text, then a copy
 * chip with its address: a dialog in Live can't open a browser.
 */
function guideItems(guide: Guide, here: string): HTMLLIElement[] {
  return guide.steps.map((parts) => {
    const li = document.createElement("li");
    const span = document.createElement("span");
    for (const part of parts) {
      if (typeof part === "string") {
        span.append(part.replace("{here}", here));
      } else if ("url" in part) {
        const { words, address } = guideLinkParts(part.text, part.url);
        if (words) span.append(`${words} `);
        span.append(copyChip(part.url, address));
      } else {
        const code = document.createElement("code");
        code.textContent = part.code;
        span.append(code);
      }
    }
    li.append(span);
    return li;
  });
}

function settingsOpen(): boolean {
  return !ui.settings.classList.contains("hidden");
}

// --- Settings guides ---

/** Each Settings guide, by the guide it shows (data-guide): Europeana's key has one under each Europeana source. */
function buildSettingsGuides(): void {
  const guides = guidesFor(platform);
  for (const box of ui.settings.querySelectorAll<HTMLElement>(".guide[data-guide]")) {
    const guide = guides[box.dataset.guide as GuideId];
    if (guide) box.querySelector("ol")!.replaceChildren(...guideItems(guide, "in the field above"));
  }
}

/** Freesound's login: the button and its steps, or who is logged in. The API key shows only when logged out. */
function renderFreesoundLogin(): void {
  const auth = settings.freesoundAuth;
  show(ui.fsLoggedOut, !auth);
  show(ui.fsLoggedIn, Boolean(auth));
  show(ui.fsKeyBlock, !auth);
  ui.fsUser.textContent = auth ? freesoundLoginText(auth) : "";
  ui.fsOriginals.checked = settings.freesoundOriginals;
  show(ui.fsLogin.parentElement!, !pendingLogin);
  show(ui.fsLoginSteps, Boolean(pendingLogin));
  ui.fsCode.disabled = loggingIn;
  ui.fsCodeSubmit.disabled = loggingIn;
}

function setLoginMessage(text: string, error = false): void {
  ui.fsLoginMessage.textContent = text;
  ui.fsLoginMessage.classList.toggle("bad", error && Boolean(text));
}

/** Log in with Freesound: makes a new verifier, state and login link, and shows the steps. */
async function startLogin(message = "", error = false): Promise<void> {
  if (!globalThis.crypto?.subtle) {
    pendingLogin = { verifier: "", state: "", url: "" };
    renderFreesoundLogin();
    setLoginMessage("This window can't make a login link. Use an API key instead.", true);
    return;
  }
  const verifier = newVerifier();
  const state = newState();
  const url = authorizeUrl(await codeChallenge(verifier), state);
  pendingLogin = { verifier, state, url };
  ui.fsLoginLink.replaceChildren(copyChip(url, linkAddress(url)));
  ui.fsCode.value = "";
  setLoginMessage(message, error);
  renderFreesoundLogin();
  ui.fsCode.focus();
}

/** Log in: exchanges the pasted code for tokens and reads the user name. */
async function submitLogin(): Promise<void> {
  if (!pendingLogin?.verifier || loggingIn) return;
  const code = pastedCode(ui.fsCode.value);
  if (!code) return setLoginMessage("Paste the code Freesound shows.", true);
  loggingIn = true;
  setLoginMessage("Logging in…");
  renderFreesoundLogin();
  try {
    settings.freesoundAuth = await logIn(code, pendingLogin.verifier, window.fetch.bind(window));
    pendingLogin = null;
    loginLostNote = "";
    setLoginMessage("");
    loggingIn = false;
    update();
    settingsChanged();
    ui.fsLogout.focus();
  } catch (error) {
    loggingIn = false;
    const message = error instanceof Error ? error.message : String(error);
    // A code works once and expires quickly: make a new link to go with the message.
    if (message === LOGIN_REJECTED) await startLogin(message, true);
    else setLoginMessage(message, true);
  } finally {
    loggingIn = false;
    renderFreesoundLogin();
  }
}

/** Cancel (or Escape) in the login steps: back to the button, Settings stays open. */
function cancelLogin(): void {
  pendingLogin = null;
  ui.fsCode.value = "";
  setLoginMessage("");
  renderFreesoundLogin();
  ui.fsLogin.focus();
}

/** Log out: forgets the login here. Freesound has no call to revoke it. */
function logOut(): void {
  delete settings.freesoundAuth;
  update();
  settingsChanged();
  ui.fsLogin.focus();
}

/**
 * Before a dig that may search Freesound: refreshes the login if it expires within a
 * minute. If Freesound refuses, the login is cleared; Freesound then digs with the key if
 * there is one, and otherwise the next dig says to log in again.
 */
function ensureFreshLogin(): Promise<void> {
  const before = settings.freesoundAuth;
  if (!before || !available().includes("freesound") || !refreshDue(before, Date.now())) return Promise.resolve();
  refreshing ??= (async () => {
    const fresh = await freshAuth(before, window.fetch.bind(window));
    if (settings.freesoundAuth !== before || !fresh.changed) return; // logged out or in meanwhile, or nothing to change
    if (fresh.auth) settings.freesoundAuth = fresh.auth;
    else delete settings.freesoundAuth;
    if (fresh.loggedOut) {
      if (!settings.freesoundKey.trim()) loginLostNote = LOGGED_OUT;
      update();
    }
  })().finally(() => (refreshing = null));
  return refreshing;
}

/** Shows each source's setup steps under its switch while it needs them, and the key fields of sources that are on. */
function renderSourceSwitches(): void {
  for (const source of CRATE_SOURCES) {
    ui.sourceBoxes[source].checked = settings.sources[source];
    const missing = new Set(setupSteps(source, settings, ytDlpFound, platform).map((g) => g.id));
    const box = ui.sourceBoxes[source].closest(".source-switch")!;
    const extra = box.querySelector<HTMLElement>(".source-extra");
    if (extra) show(extra, settings.sources[source]);
    for (const guide of box.querySelectorAll<HTMLElement>(".guide")) {
      show(guide, missing.has(guide.dataset.guide as GuideId));
    }
  }
  // One Europeana key, under Records' Europeana, for both Europeana switches.
  const europeana = settings.sources.europeana || settings.sources.europeanasounds;
  show(ui.europeanaKeyBlock, europeana);
  show(ui.europeanaKeyNote, settings.sources.europeanasounds);
  show(ui.europeanaKeyBlock.querySelector(".guide")!, europeana && !settings.europeanaKey.trim());
  renderFreesoundLogin();
}

// --- Filters ---

function buildFilterMenus(): void {
  fillSelect(ui.recordsDecade, RECORD_DECADES, "Any");
  fillSelect(ui.recordsGenre, RECORD_GENRES.map((g) => g.label), "Any genre");
  ui.recordsCountry.replaceChildren(option("", "Any country"));
  for (const group of RECORD_COUNTRY_GROUPS) {
    const g = document.createElement("optgroup");
    g.label = group.region;
    g.append(...group.countries.map((c) => option(c)));
    ui.recordsCountry.append(g);
  }
  fillPairs(ui.soundsLength, SOUND_LENGTHS, "Any length");
  fillPairs(ui.soundsLicense, SOUND_LICENSES, "Any licence");
}

function applySettingsToUi(): void {
  setSelect(ui.recordsDecade, settings.records.decade);
  setSelect(ui.recordsGenre, settings.records.genre);
  setSelect(ui.recordsCountry, settings.records.country);
  ui.recordsTerms.value = settings.records.terms;
  ui.soundsTerms.value = settings.sounds.terms;
  setSelect(ui.soundsLength, settings.sounds.maxSeconds);
  setSelect(ui.soundsLicense, settings.sounds.license);
  ui.discogsToken.value = settings.discogsToken;
  ui.europeanaKey.value = settings.europeanaKey;
  ui.freesoundKey.value = settings.freesoundKey;
  ui.ytDlpPath.value = settings.ytDlpPath;
  ui.autoplay.checked = settings.autoplay;
  applyVolume();
  ui.wav.checked = settings.wav && ffmpegFound;
  ui.wav.disabled = !ffmpegFound;
  ui.wavHint.textContent = ffmpegFound
    ? "Loads about twice as fast in Live; about 10 MB per minute. Recordings over 10 minutes stay MP3."
    : ffmpegHint(platform);
  renderSourceSwitches();
}

function selectMode(mode: Mode): void {
  const changed = settings.mode !== mode;
  settings.mode = mode;
  if (changed) {
    settingsChanged();
    setStatus(""); // the last status was about the other crate
  }
  for (const m of MODES) {
    ui.modeButtons[m].setAttribute("aria-checked", String(m === mode));
    show(ui.filterSets[m], m === mode);
  }
  update();
}

// --- Rendering ---

/** The sources of the current mode that are on and set up. */
function available(): CrateSource[] {
  return availableSources(settings.mode, settings, ytDlpFound);
}

/** Enables buttons and shows the record, setup steps or empty text, from the current state. */
function update(): void {
  const blocked = available().length === 0;
  const name = modeName(settings.mode);

  if (blocked) {
    const lines = setupLines(settings.mode, settings, ytDlpFound);
    ui.setupLead.textContent = lines.length ? `To dig in ${name}, set up a provider` : `Every ${name} provider is off`;
    const items = lines.length ? lines : ["Turn one on in Settings."];
    ui.setupSteps.replaceChildren(...items.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
  }
  // The first dig of a new crate runs as the dialog opens: say so instead of "press Dig!".
  ui.emptyTitle.textContent = shuffling ? "Digging up your first record…" : "Nothing dug up yet";
  show(ui.emptyHint, !shuffling);
  const hasRecord = !blocked && current !== null;
  show(ui.setup, blocked);
  show(ui.record, hasRecord);
  show(ui.empty, !blocked && current === null);
  const audio = hasRecord && current!.source !== "discogs";
  show(ui.player, audio);
  show(ui.ytBar, hasRecord && current!.source === "discogs");
  if (blocked) pausePlayers();

  // While a dig runs, Dig! becomes Stop.
  ui.shuffle.disabled = !loaded || blocked;
  ui.shuffle.setAttribute("aria-busy", String(shuffling));
  ui.shuffle.classList.toggle("stop", shuffling);
  ui.shuffleLabel.textContent = shuffling ? "Stop" : "Dig!";
  ui.shuffle.title = shuffling ? "Stop digging (Space or Escape)" : "Dig up a random record (Space)";
  const unplayable = current?.source === "discogs" && current.youtubeId === unplayableYoutubeId;
  ui.use.disabled = !loaded || blocked || current === null || unplayable || isGone(current);
  ui.back.disabled = !returnToCrate && previousRecord(history, current) === null;
  ui.backText.textContent = returnToCrate ? "My Crate" : "Back";
  ui.back.title = returnToCrate ? "Back to My Crate" : "Previous record";
  if (hasRecord) renderSave();
  renderHistory();
  renderCrateBadge();
  if (crateOpen()) renderCrate();
  renderYtDlpStatus();
  renderSourceSwitches();
}

/** The drawn record's label: the label name and title, then the cover photo once it has loaded. */
function setDiscImage(url: string): void {
  showDiscImage(false);
  if (url) ui.discImg.src = url;
  else ui.discImg.removeAttribute("src");
}

function showDiscImage(loaded: boolean): void {
  show(ui.discImg, loaded);
  ui.discLabel.classList.toggle("has-image", loaded);
  show(ui.discName, !loaded);
  show(ui.discTitle, !loaded);
}

function renderCard(record: DigRecord): void {
  const cover = coverUrl(record);
  // Wikimedia Commons has no covers: it gets the drawn record with a short label name.
  const kind = coverKind(record);
  show(ui.disc, kind === "disc");
  show(ui.ytBox, kind === "video");
  // The player may have been made while its frame was hidden (zero size); YouTube
  // then lays the video out tiny. Give it the frame's real size each time it shows.
  if (kind === "video" && ytPlayer) ytPlayer.setSize(ui.ytBox.clientWidth || 256, ui.ytBox.clientHeight || 144);
  show(ui.tile, kind === "tile");
  ui.recordTop.classList.toggle("video", kind === "video");

  // The drawn record: the cover as the label image if there is one, else the label name and title.
  const discCover = kind === "disc" ? cover : "";
  setDiscImage(discCover);
  ui.discName.textContent = discName(record);
  ui.discName.classList.toggle("long", ui.discName.textContent.length > 5);
  ui.discTitle.textContent = record.title;

  const tileCover = kind === "tile" ? cover : "";
  if (tileCover) ui.tileImg.src = tileCover;
  else ui.tileImg.removeAttribute("src");
  show(ui.tileImg, Boolean(tileCover));

  ui.details.textContent = recordDetails(record);
  ui.title.textContent = record.title || "Untitled";
  ui.artist.textContent = record.artist || "Unknown artist";
  ui.via.textContent = viaLabel(record);
  ui.via.title = record.source === "discogs" ? "The audio is a YouTube upload linked on Discogs; it may not match the exact pressing." : "";
  const gone = isGone(record);
  ui.detailLine.textContent = gone ? "Not available any more" : (record.detail ?? "");
  ui.detailLine.classList.toggle("gone", gone);
  show(ui.detailLine, gone || Boolean(record.detail));
  const page = safeUrl(record.pageUrl);
  ui.urlText.textContent = linkAddress(record.pageUrl);
  ui.url.disabled = !page;
  ui.url.setAttribute("aria-label", page ? `Copy link: ${page}` : "No link");
  if (page) ui.url.dataset.url = page;
  else delete ui.url.dataset.url;
  for (const el of [ui.details, ui.title, ui.artist, ui.detailLine, ui.via]) el.title = el.textContent ?? "";
  renderSave();
}

/** The bookmark and the note field for the record on show. The note isn't touched while it is being edited. */
function renderSave(): void {
  const entry = current ? saved.find((s) => sameRecord(s.record, current!)) : undefined;
  ui.save.setAttribute("aria-pressed", String(Boolean(entry)));
  const label = entry ? "Remove from Saved" : "Save";
  ui.save.setAttribute("aria-label", label);
  ui.save.title = `${label} (S)`;
  show(ui.note, Boolean(entry));
  if (document.activeElement !== ui.note) {
    ui.note.value = entry?.note ?? "";
    ui.note.title = entry?.note ?? "";
  }
}

function recordKey(record: DigRecord): string {
  return `${record.source}:${record.id}`;
}

function isGone(record: DigRecord | null): boolean {
  return record !== null && goneRecords.has(recordKey(record));
}

/**
 * After a saved record's audio failed to load: marks it gone only when its file really isn't
 * there any more, not when the server had a bad moment. Returns whether it was marked.
 */
async function checkGone(record: DigRecord): Promise<boolean> {
  const url = safeUrl(record.audioUrl);
  if (!url || !isSaved(saved, record) || !(await isFileMissing(window.fetch.bind(window), url))) return false;
  return markGone(record);
}

/** Marks a saved record as gone (see goneRecords). Returns whether it was marked. */
function markGone(record: DigRecord): boolean {
  if (!isSaved(saved, record)) return false;
  goneRecords.add(recordKey(record));
  if (current && sameRecord(current, record)) {
    renderCard(record);
    setStatus("Not available any more. It stays in Saved until you remove it.", true);
  }
  update();
  return true;
}

/** Saves the record on show to Saved, or removes it. */
function toggleSave(): void {
  if (!current || ui.record.classList.contains("hidden")) return;
  commitNote();
  if (isSaved(saved, current)) return unsave(current);
  const next = toggleSaved(saved, current, Date.now());
  if (next.result === "full") return setStatus(SAVED_FULL, true);
  saved = next.saved;
  setStatus("Saved.");
  update();
}

/** Removes a record from Saved; the toast's Undo puts it back where it was, with its note. */
function unsave(record: DigRecord): void {
  const index = saved.findIndex((s) => sameRecord(s.record, record));
  if (index < 0) return;
  const entry = saved[index];
  saved = removeSaved(saved, record);
  update();
  showToast("Removed from Saved.", true, () => {
    saved = restoreAt(saved, entry, index, (s) => sameRecord(s.record, record));
    update();
  });
}

/** Removes one use from Used, with Undo. */
function unuse(entry: UsedRecord): void {
  const index = used.indexOf(entry);
  if (index < 0) return;
  used = removeUsed(used, entry);
  usedChanged = true;
  update();
  showToast("Removed from Used.", true, () => {
    used = restoreAt(used, entry, index, (u) => u === entry);
    update();
  });
}

/** Keeps what is in the note field as the note of the record on show, if it is saved. */
function commitNote(): void {
  if (!current || ui.note.classList.contains("hidden")) return;
  const entry = saved.find((s) => sameRecord(s.record, current!));
  if (!entry || (entry.note ?? "") === ui.note.value.trim().slice(0, NOTE_MAX).trim()) return;
  saved = setSavedNote(saved, current, ui.note.value);
  update();
}

function emptyNote(text: string): HTMLElement {
  const empty = document.createElement("span");
  empty.className = "history-empty";
  empty.textContent = text;
  return empty;
}

const BOOKMARK_ICON =
  '<svg class="bm" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z"></path></svg>';
const PLAY_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"></path></svg>';
const PAUSE_ICON =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"></rect><rect x="14" y="4" width="5" height="16" rx="1"></rect></svg>';

/** The dot of a chip; a bookmark in place of the dot for a saved record. */
function chipRing(record: DigRecord): HTMLElement {
  const ring = document.createElement("span");
  ring.className = "dot-ring";
  if (isSaved(saved, record)) {
    const mark = document.createElement("span");
    mark.className = "saved-mark";
    mark.innerHTML = BOOKMARK_ICON;
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", "Saved");
    ring.append(mark);
  } else {
    const dot = document.createElement("span");
    dot.className = "dot";
    ring.append(dot);
  }
  return ring;
}

/** The History strip under the record, and its Clear button. */
function renderHistory(): void {
  ui.clearHistory.disabled = history.length === 0;
  renderClearButton(ui.clearHistory, clearArmed === "history", "History");
  if (history.length === 0) {
    ui.history.replaceChildren(emptyNote("Records you dig up show here."));
  } else {
    ui.history.replaceChildren(
      ...history.map((record) => {
        const chip = document.createElement("button");
        chip.className = "chip";
        chip.setAttribute("role", "listitem");
        if (current && sameRecord(record, current)) chip.classList.add("current");
        const text = document.createElement("span");
        text.className = "chip-text";
        text.textContent = historyLabel(record);
        chip.append(chipRing(record), text);
        chip.title = historyLabel(record);
        chip.addEventListener("click", () => {
          returnToCrate = false;
          setStatus("");
          showRecord(record, settings.autoplay);
          update();
        });
        return chip;
      }),
    );
  }
  renderStripBar();
}

function renderClearButton(button: HTMLButtonElement, armed: boolean, list: string): void {
  button.textContent = armed ? "Clear?" : "Clear";
  button.classList.toggle("armed", armed);
  button.setAttribute("aria-label", armed ? `Click again to clear ${list}` : `Clear ${list}`);
}

/**
 * Clear (History's or Used's): the first click asks ("Clear?"), a second click within 4 s
 * clears. Returns whether it cleared.
 */
function clickClear(which: "history" | "used"): boolean {
  const count = which === "history" ? history.length : usedShown(used, crateFilters.used, thisProjectOn(), currentProject).length;
  if (count === 0) return false;
  if (clearArmed !== which) {
    disarmClear();
    clearArmed = which;
    clearTimer = window.setTimeout(() => {
      disarmClear();
      update();
    }, 4000);
    update();
    return false;
  }
  disarmClear();
  return true;
}

function disarmClear(): void {
  clearArmed = null;
  clearTimeout(clearTimer);
}

// --- The strip's scroll bar ---

/**
 * Sizes and places the thumb of #strip-bar for the History strip. The bar sits under the
 * strip, so it never covers an item; it is blank when the strip doesn't scroll.
 */
function renderStripBar(): void {
  const strip = ui.history;
  const track = ui.stripBar.clientWidth;
  const overflow = strip.scrollWidth - strip.clientWidth;
  const scrolls = overflow > 1 && track > 0;
  ui.stripBar.classList.toggle("scrolls", scrolls);
  show(ui.stripThumb, scrolls);
  if (!scrolls) return;
  const thumb = Math.max(24, (strip.clientWidth / strip.scrollWidth) * track);
  ui.stripThumb.style.width = `${thumb}px`;
  ui.stripThumb.style.left = `${(strip.scrollLeft / overflow) * (track - thumb)}px`;
}

function wireStripBar(): void {
  ui.history.addEventListener("scroll", renderStripBar, { passive: true });
  window.addEventListener("resize", renderStripBar);
  let drag: { x: number; left: number } | null = null;
  ui.stripThumb.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    drag = { x: event.clientX, left: ui.history.scrollLeft };
    ui.stripThumb.setPointerCapture(event.pointerId);
    ui.stripThumb.classList.add("dragging");
  });
  ui.stripThumb.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const strip = ui.history;
    const room = ui.stripBar.clientWidth - ui.stripThumb.offsetWidth;
    if (room > 0) strip.scrollLeft = drag.left + ((event.clientX - drag.x) * (strip.scrollWidth - strip.clientWidth)) / room;
  });
  const stop = () => {
    drag = null;
    ui.stripThumb.classList.remove("dragging");
  };
  ui.stripThumb.addEventListener("pointerup", stop);
  ui.stripThumb.addEventListener("pointercancel", stop);
  // A click on the bar beside the thumb pages that way.
  ui.stripBar.addEventListener("pointerdown", (event) => {
    if (event.target !== ui.stripBar) return;
    const thumb = ui.stripThumb.getBoundingClientRect();
    ui.history.scrollBy({ left: (event.clientX < thumb.left ? -1 : 1) * ui.history.clientWidth * 0.9 });
  });
}

// --- My Crate: Saved · Used ---

function crateOpen(): boolean {
  return !ui.mycrate.classList.contains("hidden");
}

/** The number of saved records on the My Crate button. */
function renderCrateBadge(): void {
  const n = saved.length;
  ui.crateBadge.textContent = n > 999 ? "999+" : String(n);
  show(ui.crateBadge, n > 0);
  ui.crateButton.setAttribute("aria-label", n ? `My Crate, ${n.toLocaleString("en-US")} saved` : "My Crate");
}

/** One row of the open tab: a record, plus its note (Saved) or where it went (Used). */
interface Row {
  record: DigRecord;
  note?: string;
  used?: UsedRecord;
}

/** The rows the open tab shows: its list, filtered. */
function crateRows(): Row[] {
  const text = crateFilters[crateTab];
  if (crateTab === "saved") return filterSaved(saved, text).map((s) => ({ record: s.record, note: s.note }));
  return usedShown(used, text, thisProjectOn(), currentProject).map((u) => ({ record: u.record, used: u }));
}

/** Whether This project applies: switched on, and the project is known. */
function thisProjectOn(): boolean {
  return settings.usedThisProject && Boolean(currentProject);
}

/** A row's small cover: the 78's label photo or drawn record, the YouTube thumbnail, or the waveform tile. */
function thumb(record: DigRecord): HTMLElement {
  const kind = coverKind(record);
  const box = document.createElement("span");
  box.className = `thumb ${kind}`;
  box.setAttribute("aria-hidden", "true");
  const src = thumbUrl(record);
  const img = () => {
    const i = document.createElement("img");
    i.alt = "";
    i.loading = "lazy";
    i.decoding = "async";
    i.src = src;
    i.addEventListener("error", () => i.remove());
    return i;
  };
  if (kind === "disc") {
    const label = document.createElement("span");
    label.className = "thumb-label";
    if (src) label.append(img());
    box.append(label);
  } else if (src) box.append(img());
  return box;
}

function rowButton(className: string, label: string, html: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML = html;
  return b;
}

/** The tabs with their counts, the tools, and the open tab's rows. Keeps the scroll position and an open note editor. */
function renderCrate(): void {
  if (ui.crateRows.querySelector(".row-note-input")) return; // re-rendered when the note is saved
  for (const t of ["saved", "used"] as const) {
    const on = t === crateTab;
    ui.tabs[t].setAttribute("aria-selected", String(on));
    ui.tabs[t].tabIndex = on ? 0 : -1;
    const n = (t === "saved" ? saved : used).length;
    ui.counts[t].textContent = n ? n.toLocaleString("en-US") : "";
  }
  ui.crateList.setAttribute("aria-labelledby", ui.tabs[crateTab].id);
  ui.crateFilter.setAttribute("aria-label", crateTab === "saved" ? "Filter Saved" : "Filter Used");
  if (ui.crateFilter.value !== crateFilters[crateTab]) ui.crateFilter.value = crateFilters[crateTab];
  const list = crateTab === "saved" ? saved : used;
  show(ui.thisProject, crateTab === "used");
  ui.thisProject.disabled = !currentProject;
  ui.thisProject.setAttribute("aria-pressed", String(thisProjectOn()));
  ui.thisProject.title = currentProject ? `Show only the records used in this project (${currentProject})` : THIS_PROJECT_UNKNOWN;
  show(ui.clearUsed, crateTab === "used");
  const clearable = crateTab === "used" ? usedShown(used, crateFilters.used, thisProjectOn(), currentProject).length : 0;
  ui.clearUsed.disabled = clearable === 0;
  const armedUsed = clearArmed === "used";
  ui.clearUsed.textContent = clearButtonText(armedUsed, clearable, thisProjectOn());
  ui.clearUsed.classList.toggle("armed", armedUsed);
  ui.clearUsed.setAttribute("aria-label", armedUsed ? `Click again to clear ${clearable.toLocaleString("en-US")} from Used` : thisProjectOn() ? "Clear this project's records from Used" : "Clear the records shown from Used");

  const rows = crateRows();
  ui.copyList.disabled = rows.length === 0;
  ui.copyList.title = `Copy the ${rows.length === 1 ? "record" : "records"} shown as text, one per line`;
  const empty = rows.length === 0;
  show(ui.crateEmpty, empty);
  if (empty) {
    const text = crateFilters[crateTab].trim() !== "";
    const project = crateTab === "used" && thisProjectOn();
    ui.crateEmpty.textContent = crateEmptyText(crateTab, list.length === 0 ? "empty" : project ? (text ? "project-filter" : "project") : "filter");
  }
  if (activeRow >= rows.length) activeRow = rows.length - 1;
  const top = ui.crateList.scrollTop;
  // Keeps keyboard focus on the same row and button across the rebuild.
  const focused = document.activeElement instanceof HTMLElement && ui.crateRows.contains(document.activeElement) ? document.activeElement : null;
  const focusIndex = focused ? Number(focused.closest<HTMLElement>(".row")?.dataset.index) : -1;
  const focusClass = focused && !focused.classList.contains("row") ? focused.className.split(" ").find((c) => c.startsWith("row-") || c === "copy-chip") : "";
  const now = Date.now();
  ui.crateRows.replaceChildren(...rows.map((row, i) => crateRow(row, i, now)));
  ui.crateList.scrollTop = top;
  if (focused && focusIndex >= 0) {
    const row = ui.crateRows.querySelectorAll<HTMLElement>(".row")[Math.min(focusIndex, rows.length - 1)];
    const target = row && focusClass ? row.querySelector<HTMLElement>(`.${focusClass}`) : row;
    (target ?? row)?.focus({ preventScroll: true });
  }
}

function crateRow(row: Row, index: number, now: number): HTMLElement {
  const { record } = row;
  const key = recordKey(record);
  const gone = isGone(record);
  const el = document.createElement("div");
  el.className = "row";
  el.setAttribute("role", "listitem");
  el.tabIndex = index === Math.max(0, activeRow) ? 0 : -1;
  el.dataset.index = String(index);
  el.dataset.key = key;
  if (index === activeRow) el.classList.add("active");
  if (gone) el.classList.add("gone");
  if (current && sameRecord(current, record)) el.classList.add("current");

  const text = document.createElement("div");
  text.className = "row-text";
  const title = document.createElement("span");
  title.className = "row-title";
  title.textContent = chipLabel(record);
  const metaLine = document.createElement("span");
  metaLine.className = "row-meta";
  const meta = document.createElement("span");
  meta.className = "meta";
  meta.textContent = gone ? "Not available any more" : row.used ? usedRowMeta(row.used, now) : rowMeta(record);
  metaLine.append(meta);
  if (crateTab === "saved") {
    const note = document.createElement("button");
    note.type = "button";
    note.className = row.note ? "row-note" : "row-note add";
    note.textContent = row.note || "Add note";
    note.title = row.note ? `${row.note} (click to edit)` : "Add a note";
    note.setAttribute("aria-label", row.note ? `Note: ${row.note}. Edit note` : `Add a note to ${chipLabel(record)}`);
    note.addEventListener("click", (event) => {
      event.stopPropagation();
      editNote(metaLine, note, record, row.note ?? "");
    });
    metaLine.append(note);
  }
  text.append(title, metaLine);
  el.title = [chipLabel(record), meta.textContent, row.note ?? ""].filter(Boolean).join("\n");

  const actions = document.createElement("div");
  actions.className = "row-actions";
  const isOn = isSaved(saved, record);
  const save = rowButton("bookmark row-save", isOn ? `Remove ${chipLabel(record)} from Saved` : `Save ${chipLabel(record)}`, BOOKMARK_ICON);
  save.setAttribute("aria-pressed", String(isOn));
  save.title = isOn ? "Remove from Saved" : "Save";
  save.addEventListener("click", (event) => {
    event.stopPropagation();
    if (isSaved(saved, record)) return unsave(record);
    const next = toggleSaved(saved, record, Date.now());
    if (next.result === "full") return showToast(SAVED_FULL, false);
    saved = next.saved;
    update();
  });
  actions.append(save);
  const page = safeUrl(record.pageUrl);
  if (page) {
    const copy = copyChip(page, linkAddress(page));
    copy.setAttribute("aria-label", `Copy link to ${chipLabel(record)}`);
    actions.append(copy);
  }
  const playing = previewKey === key;
  const opens = previewAction(record) === "open";
  // Both icons are always there; aria-pressed picks one (CSS), so a click never replaces what was clicked.
  const play = rowButton("row-play", "", PLAY_ICON.replace("<svg ", '<svg class="icon-play" ') + PAUSE_ICON.replace("<svg ", '<svg class="icon-pause" '));
  play.dataset.key = key;
  setPlayLabel(play, record, playing, opens);
  play.addEventListener("click", (event) => {
    event.stopPropagation();
    previewRow(record);
  });
  actions.append(play);
  // In Saved the bookmark removes the record; Used has a × for one use.
  if (row.used) {
    const entry = row.used;
    const remove = rowButton("row-remove", `Remove ${chipLabel(record)} from Used`, "×");
    remove.title = "Remove from Used";
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      unuse(entry);
    });
    actions.append(remove);
  }

  el.append(thumb(record), text, actions);
  el.addEventListener("click", (event) => {
    // The path is taken when the click was dispatched, so it still holds a button whose
    // icon changed under the pointer; event.target may be detached by now.
    if (event.composedPath().some((node) => node instanceof HTMLButtonElement || node instanceof HTMLInputElement)) return;
    openRow(record);
  });
  el.addEventListener("focus", () => setActive(index, false));
  return el;
}

function setPlayLabel(button: HTMLButtonElement, record: DigRecord, playing: boolean, opens: boolean): void {
  const label = opens ? `Open ${chipLabel(record)} to play it` : `${playing ? "Pause" : "Play"} ${chipLabel(record)}`;
  button.setAttribute("aria-label", label);
  button.title = opens ? "Open to play" : playing ? "Pause" : "Play";
  button.setAttribute("aria-pressed", String(playing));
}

/** Updates each row's ▶/⏸ without rebuilding the list. */
function renderPreviewButtons(): void {
  const playing = previewKey !== null && !ui.rowAudio.paused && !ui.rowAudio.ended;
  const rows = crateRows();
  for (const button of ui.crateRows.querySelectorAll<HTMLButtonElement>(".row-play")) {
    const on = playing && button.dataset.key === previewKey;
    const row = rows[Number(button.closest<HTMLElement>(".row")?.dataset.index)];
    if (!row) continue;
    setPlayLabel(button, row.record, on, previewAction(row.record) === "open");
  }
}

/** Turns a Saved row's note into a field; Enter or a click elsewhere saves it, Escape puts it back. */
function editNote(line: HTMLElement, button: HTMLButtonElement, record: DigRecord, note: string): void {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "row-note-input";
  input.maxLength = NOTE_MAX;
  input.value = note;
  input.placeholder = "Add note";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", `Note for ${chipLabel(record)}`);
  let done = false;
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    input.remove();
    if (keep) saved = setSavedNote(saved, record, input.value);
    update();
    if (!crateOpen()) return;
    const row = ui.crateRows.querySelector<HTMLElement>(`.row[data-key="${CSS.escape(recordKey(record))}"]`);
    row?.focus();
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === "Enter");
    }
  });
  input.addEventListener("blur", () => finish(true));
  button.replaceWith(input);
  line.querySelector(".meta")?.classList.add("hidden");
  input.focus();
  input.select();
}

/** Makes row `index` the active one; with `focus`, focuses it and scrolls it into view. */
function setActive(index: number, focus: boolean): void {
  activeRow = index;
  for (const row of ui.crateRows.querySelectorAll<HTMLElement>(".row")) {
    const on = Number(row.dataset.index) === index;
    row.classList.toggle("active", on);
    row.tabIndex = on ? 0 : -1;
  }
  if (focus) focusRow(index);
}

function focusRow(index: number): void {
  const rows = ui.crateRows.querySelectorAll<HTMLElement>(".row");
  const row = rows[Math.min(index, rows.length - 1)];
  if (!row) return;
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
}

function selectCrateTab(next: CrateTab): void {
  if (next === crateTab) return;
  crateScroll[crateTab] = ui.crateList.scrollTop;
  crateTab = next;
  activeRow = -1;
  disarmClear();
  stopPreview();
  renderCrate();
  ui.crateList.scrollTop = crateScroll[next];
}

/** Opens or closes My Crate. It covers the dig view, as Settings does; the two never show together. */
function toggleCrate(open = !crateOpen()): void {
  if (open === crateOpen()) return;
  if (open) {
    if (settingsOpen()) toggleSettings(false);
    commitNote();
    pausePlayers();
    returnToCrate = false;
    show(ui.mycrate, true);
    renderCrate();
    ui.crateList.scrollTop = crateScroll[crateTab];
  } else {
    crateScroll[crateTab] = ui.crateList.scrollTop;
    stopPreview();
    disarmClear();
    blurWithin(ui.mycrate);
    show(ui.mycrate, false);
  }
  setBehind(open);
  ui.crateButton.setAttribute("aria-expanded", String(open));
  update();
  if (open) {
    const rows = ui.crateRows.querySelectorAll<HTMLElement>(".row");
    if (activeRow >= 0 && rows[activeRow]) focusRow(activeRow);
    else ui.tabs[crateTab].focus();
  } else if (!returnToCrate) blurButton(ui.crateButton);
}

/** Takes focus off an element inside `box` (which is closing), so it goes back to the page. */
function blurWithin(box: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && box.contains(active)) active.blur();
}

/** Takes focus off `button` if it has it: Space, Enter and M then work on the dig view, not the button. */
function blurButton(button: HTMLElement): void {
  if (document.activeElement === button) button.blur();
}

/** While Settings or My Crate covers the dig view, the mode switch and what is behind don't work. */
function setBehind(covered: boolean): void {
  ui.modeSwitch.inert = covered;
  ui.modeSwitch.classList.toggle("off", covered);
  for (const el of [ui.filters, ui.panel, ui.footer]) el.inert = covered && crateOpen();
  ui.footer.classList.toggle("covered", covered);
}

/** Opens a row's record in the dig view's card. Back returns to My Crate on the same tab and scroll. */
function openRow(record: DigRecord, autoplay = settings.autoplay): void {
  toggleCrate(false);
  returnToCrate = true;
  setStatus("");
  showRecord(record, autoplay);
  update();
}

/** ▶ on a row: plays or pauses its audio in the list, one at a time. A Discogs row (YouTube) opens instead. */
function previewRow(record: DigRecord): void {
  if (previewAction(record) === "open") return openRow(record, true);
  const key = recordKey(record);
  const a = ui.rowAudio;
  if (previewKey === key && a.getAttribute("src")) {
    if (a.paused || a.ended) a.play().catch(() => {});
    else a.pause();
    return;
  }
  stopPreview();
  previewKey = key;
  a.src = safeUrl(record.audioUrl);
  a.play().catch(() => {});
  renderPreviewButtons();
}

function stopPreview(): void {
  const a = ui.rowAudio;
  previewKey = null;
  if (a.getAttribute("src")) {
    a.pause();
    a.removeAttribute("src");
    a.load();
  }
  renderPreviewButtons();
}

function wireRowAudio(): void {
  for (const type of ["play", "pause", "ended"]) ui.rowAudio.addEventListener(type, renderPreviewButtons);
  ui.rowAudio.addEventListener("error", () => {
    if (!ui.rowAudio.getAttribute("src") || !previewKey) return;
    const record = [...saved.map((s) => s.record), ...used.map((u) => u.record)].find((r) => recordKey(r) === previewKey);
    stopPreview();
    if (!record) return;
    void checkGone(record).then((gone) =>
      showToast(gone ? "Not available any more. It stays in Saved until you remove it." : previewErrorMessage(record), false),
    );
  });
}

/** Copies the records the open tab shows (after the filter and This project) as text, one per line, and says so in the toast. */
async function copyList(): Promise<void> {
  const text = crateFilters[crateTab];
  const shownSaved = crateTab === "saved" ? filterSaved(saved, text) : [];
  const shownUsed = crateTab === "used" ? usedShown(used, text, thisProjectOn(), currentProject) : [];
  const count = crateTab === "used" ? shownUsed.length : shownSaved.length;
  if (count === 0) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
    await navigator.clipboard.writeText(crateTab === "used" ? usedListText(shownUsed) : savedListText(shownSaved));
  } catch {
    return showToast(`Couldn't copy the list: ${copyHint(platform).replace("Couldn't copy: ", "")}`, false);
  }
  showToast(savedCopyToast(count), true);
}

/** The keys while My Crate is open. */
function onCrateKey(event: KeyboardEvent): void {
  const action = crateKeyAction(event.key, focusKind(event.target));
  if (!action) return;
  event.preventDefault();
  const rows = crateRows();
  if (action === "close") return toggleCrate(false);
  if (action === "saved" || action === "used") {
    selectCrateTab(action);
    ui.tabs[action].focus();
    return;
  }
  if (action === "up" || action === "down") {
    // Left of the first row (on a tab or in the filter), Down goes to the first row.
    const inList = event.target instanceof Element && ui.crateRows.contains(event.target);
    setActive(moveIndex(inList ? activeRow : -1, action === "down" ? 1 : -1, rows.length), true);
    return;
  }
  const row = rows[activeRow];
  if (!row) return;
  if (action === "open") openRow(row.record);
  else previewRow(row.record);
}

function renderYtDlpStatus(): void {
  const el = ui.ytDlpStatus;
  if (ui.ytDlpPath.value.trim() !== initialYtDlpPath) {
    el.textContent = "Checked when you next open Crate Dig.";
    el.className = "hint";
  } else if (ytDlpFound) {
    el.textContent = "yt-dlp found";
    el.className = "hint ok";
  } else {
    el.textContent = "yt-dlp not found";
    el.className = "hint bad";
  }
}

// --- Audio player bar ---

function renderPlayer(): void {
  const a = ui.audio;
  const playing = !a.paused && !a.ended;
  // Asked to play, but the audio hasn't arrived yet (archive.org can take a while to start).
  const buffering = playing && a.getAttribute("src") !== null && a.error === null && a.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
  show(ui.iconPlay, !playing);
  show(ui.iconPause, playing && !buffering);
  show(ui.playSpinner, buffering);
  ui.play.setAttribute("aria-label", buffering ? "Loading audio. Pause" : playing ? "Pause" : "Play");
  ui.play.title = buffering ? "Loading audio… (P to pause)" : "Play or pause (P)";
  ui.track.classList.toggle("buffering", buffering);
  const duration = Number.isFinite(a.duration) ? a.duration : 0;
  const fraction = duration > 0 ? Math.min(1, a.currentTime / duration) : 0;
  const percent = `${(fraction * 100).toFixed(2)}%`;
  ui.progress.style.width = percent;
  ui.handle.style.left = percent;
  ui.track.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
  ui.elapsed.textContent = buffering && a.currentTime === 0 ? "Loading…" : formatTime(a.currentTime);
  ui.duration.textContent = formatTime(duration);
  ui.track.classList.toggle("loading", duration === 0);
}

/** Sets every player, and both volume sliders, to the volume in the settings. */
function applyVolume(): void {
  ui.audio.volume = settings.volume;
  ui.rowAudio.volume = settings.volume;
  ytPlayer?.setVolume(Math.round(settings.volume * 100));
  for (const slider of ui.volumes) slider.value = String(Math.round(settings.volume * 100));
}

/** Plays `a`; after a failed load, loads it again first. */
function playAudio(a: HTMLAudioElement): void {
  if (a.error) a.load();
  a.play().catch(() => {});
}

/** Plays or pauses the current record, audio or YouTube. */
function togglePlay(): void {
  if (!current || ui.record.classList.contains("hidden")) return;
  if (current.source === "discogs") {
    if (!ytPlayer) return;
    if (ytPlaying()) ytPlayer.pauseVideo();
    else ytPlayer.playVideo();
    return;
  }
  const a = ui.audio;
  if (!a.getAttribute("src")) return;
  if (a.paused || a.ended || a.error) playAudio(a);
  else a.pause();
}

/** Jumps to the start of the current record and plays it. */
function restart(): void {
  if (!current || ui.record.classList.contains("hidden")) return;
  if (current.source === "discogs") {
    if (!ytPlayer) return;
    ytPlayer.seekTo(0, true);
    ytPlayer.playVideo();
    return;
  }
  const a = ui.audio;
  if (!a.getAttribute("src")) return;
  a.currentTime = 0;
  a.play().catch(() => {});
  renderPlayer();
}

function seekTo(clientX: number): void {
  const a = ui.audio;
  if (!Number.isFinite(a.duration) || a.duration <= 0) return;
  const box = ui.track.getBoundingClientRect();
  a.currentTime = seekFraction(clientX, box.left, box.width) * a.duration;
  renderPlayer();
}

/** A cover that fails to load falls back to the drawn label or the plain tile, not a broken image. */
function wireCovers(): void {
  ui.discImg.addEventListener("load", () => showDiscImage(true));
  ui.discImg.addEventListener("error", () => {
    if (ui.discImg.getAttribute("src")) setDiscImage("");
  });
  ui.tileImg.addEventListener("error", () => {
    if (!ui.tileImg.getAttribute("src")) return;
    ui.tileImg.removeAttribute("src");
    show(ui.tileImg, false);
  });
}

function wirePlayer(): void {
  for (const type of ["play", "pause", "ended", "timeupdate", "durationchange", "loadedmetadata", "emptied", "loadstart", "waiting", "stalled", "canplay", "playing", "error"]) {
    ui.audio.addEventListener(type, renderPlayer);
  }
  ui.audio.addEventListener("error", () => {
    const record = current;
    if (!ui.audio.getAttribute("src") || !record || record.source === "discogs") return;
    setStatus(previewErrorMessage(record), true);
    void checkGone(record);
  });
  for (const slider of ui.volumes) {
    slider.addEventListener("input", () => {
      settings.volume = Number(slider.value) / 100;
      applyVolume();
    });
    // Back to the page after a drag, so Space digs. Arrow keys keep focus.
    slider.addEventListener("pointerup", () => slider.blur());
  }
  ui.play.addEventListener("click", togglePlay);
  ui.restart.addEventListener("click", restart);
  ui.ytPlay.addEventListener("click", togglePlay);
  ui.ytRestart.addEventListener("click", restart);
  let dragging = false;
  ui.track.addEventListener("pointerdown", (event) => {
    dragging = true;
    ui.track.setPointerCapture(event.pointerId);
    seekTo(event.clientX);
  });
  ui.track.addEventListener("pointermove", (event) => {
    if (dragging) seekTo(event.clientX);
  });
  ui.track.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 5 : event.key === "ArrowLeft" ? -5 : 0;
    if (!step || !Number.isFinite(ui.audio.duration)) return;
    event.preventDefault();
    ui.audio.currentTime = Math.min(ui.audio.duration, Math.max(0, ui.audio.currentTime + step));
  });
  const stop = () => (dragging = false);
  ui.track.addEventListener("pointerup", stop);
  ui.track.addEventListener("pointercancel", stop);
}

// --- YouTube ---

let ytPlayer: YTPlayer | null = null;
let ytReady: Promise<YTPlayer> | null = null;
/** The player's last YT.PlayerState; -1 (unstarted) when there is no video. */
let ytState = -1;
let ytTimer: ReturnType<typeof setInterval> | null = null;

function ytPlaying(): boolean {
  return ytState === YT_PLAYING || ytState === YT_BUFFERING;
}

/** The YouTube bar's play/pause icon and time, from the player. */
function renderYtBar(): void {
  const playing = ytPlaying();
  show(ui.ytIconPlay, !playing);
  show(ui.ytIconPause, playing);
  ui.ytPlay.setAttribute("aria-label", playing ? "Pause" : "Play");
  const duration = ytPlayer ? Number(ytPlayer.getDuration?.()) : 0;
  const time = ytPlayer ? Number(ytPlayer.getCurrentTime?.()) : 0;
  const known = Number.isFinite(duration) && duration > 0;
  show(ui.ytTime, known);
  if (known) {
    ui.ytElapsed.textContent = formatTime(time);
    ui.ytDuration.textContent = formatTime(duration);
  }
}

/** Polls the time every 500 ms while the video plays, and stops when it doesn't. */
function onYtState(state: number): void {
  ytState = state;
  if (state === YT_PLAYING && !ytTimer) ytTimer = setInterval(renderYtBar, 500);
  else if (state !== YT_PLAYING && ytTimer) {
    clearInterval(ytTimer);
    ytTimer = null;
  }
  renderYtBar();
}

/** Loads the YouTube IFrame API once and makes the player. */
function youtube(): Promise<YTPlayer> {
  if (ytReady) return ytReady;
  ytReady = new Promise<YTPlayer>((resolve, reject) => {
    const make = () => {
      const YT = window.YT;
      if (!YT) return reject(new Error("YouTube player missing"));
      new YT.Player("yt", {
        width: 256,
        height: 144,
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: (event) => {
            ytPlayer = event.target;
            applyVolume();
            event.target.setSize(ui.ytBox.clientWidth || 256, ui.ytBox.clientHeight || 144);
            resolve(event.target);
          },
          onStateChange: (event) => onYtState(event.data),
          onError: (event) => {
            if (current?.source === "discogs") {
              if (![100, 101, 150].includes(event.data)) {
                setStatus("Couldn't play this video. Press play to try again.", true);
                return;
              }
              // 100: removed or private; 101 and 150: the owner doesn't allow it here. The
              // download would be refused too, so Use This is off for this record.
              unplayableYoutubeId = current.youtubeId ?? null;
              if (markGone(current)) return;
              setStatus("YouTube won't play this video (removed, private or blocked where you are). Dig again.", true);
              update();
            }
          },
        },
      });
    };
    window.onYouTubeIframeAPIReady = make;
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      ytReady = null;
      script.remove();
      reject(new Error("Couldn't load the YouTube player."));
    };
    document.head.append(script);
  });
  return ytReady;
}

function stopPlayers(): void {
  ui.audio.pause();
  ui.audio.removeAttribute("src");
  ui.audio.load();
  ytPlayer?.stopVideo();
  onYtState(-1);
}

function pausePlayers(): void {
  ui.audio.pause();
  ytPlayer?.pauseVideo();
}

function play(record: DigRecord, autoplay: boolean): void {
  if (record.source !== "discogs") {
    const src = safeUrl(record.audioUrl);
    if (!src) return;
    ui.audio.autoplay = autoplay;
    ui.audio.src = src;
    if (autoplay) ui.audio.play().catch(() => {});
  } else if (record.youtubeId) {
    const id = record.youtubeId;
    youtube().then(
      (player) => {
        if (!current || !sameRecord(current, record)) return;
        if (autoplay) player.loadVideoById(id);
        else player.cueVideoById(id);
      },
      (error: Error) => setStatus(error.message, true),
    );
  }
}

// --- Actions ---

/** Dims the record on show and labels it "Last record" (a dig found nothing), or puts it back. */
function setStale(stale: boolean): void {
  ui.stage.classList.toggle("stale", stale);
  show(ui.staleLabel, stale);
}

function showRecord(record: DigRecord, autoplay: boolean): void {
  if (current && sameRecord(current, record)) return setStale(false);
  setStale(false);
  commitNote();
  stopPlayers();
  current = record;
  renderCard(record);
  update();
  play(record, autoplay);
  renderPlayer();
  digAhead();
}

/**
 * One dig with the current settings, from the sources that can dig, with the crate sizes
 * known so far. The settings are copied: the user may change them while it runs.
 */
async function dig(onProgress?: (step: DigStep) => void, signal?: AbortSignal): Promise<CombinedDig> {
  await ensureFreshLogin();
  const snapshot: Settings = structuredClone(settings);
  return digCombined(snapshot, available(), window.fetch.bind(window), Math.random, crateSizes, onProgress, { signal });
}

/** The dig the user started, so Stop can abort it; a new number makes a late result count for nothing. */
let digController: AbortController | null = null;
let digRun = 0;
/** The dig key the running dig was started with. */
let runKey = "";
/** Starts the dig over after the mode or a filter changed while it ran. */
let restartTimer = 0;

/** Resolves with `promise`, or rejects as soon as `signal` aborts. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Stopped", "AbortError"));
    signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")), { once: true });
    promise.then(resolve, reject);
  });
}

/** Stops the dig that is running: its requests are aborted and its result, if any, is dropped. */
function stopDig(): void {
  if (!shuffling) return;
  digRun++;
  clearTimeout(aheadTimer); // a dig ahead about to start for the filters just typed
  digController?.abort();
  digController = null;
  shuffling = false;
  toastWatch?.abort.abort(); // the dig ahead it was waiting for
  toastWatch = null;
  hideDigToast();
  setStatus("Stopped.");
  update();
}

/** Starts digging the next record in the background, unless one is pending for these settings. */
function digAhead(): void {
  clearTimeout(aheadTimer);
  const key = digKey(settings, available());
  if (!shouldDigAhead({ loaded, closed, digging: shuffling, blocked: available().length === 0, pendingKey: ahead?.key ?? null, key })) return;
  const entry: DigAhead = { key, done: Promise.resolve(), dig: undefined, step: null, abort: new AbortController() };
  entry.done = dig((step) => {
    entry.step = step;
    if (toastWatch === entry) setDigStep(step);
  }, entry.abort.signal).then(
    (result) => void (entry.dig = result),
    () => void (entry.dig = null), // dig normally on the next press instead
  );
  ahead = entry;
  renderAhead();
}

/**
 * The mode, a filter, a source switch or a key changed: drop a record dug ahead for the old
 * settings, and dig ahead again soon. A dig that is running starts over with the new ones.
 */
function settingsChanged(): void {
  const key = digKey(settings, available());
  if (shuffling && runKey !== key) {
    stopDig();
    // Waits for a pause in typing; a menu or the mode switch starts over at once.
    const typing = focusKind(document.activeElement) === "text" || settingsOpen();
    clearTimeout(restartTimer);
    restartTimer = window.setTimeout(() => {
      if (!shuffling && !closed) void doShuffle();
    }, typing ? AHEAD_DELAY_MS : 0);
  }
  if (ahead && !digAheadFits(ahead.key, key)) {
    ahead.abort.abort();
    ahead = null;
    renderAhead();
  }
  clearTimeout(aheadTimer);
  aheadTimer = window.setTimeout(digAhead, AHEAD_DELAY_MS);
}

/** Marks Dig! with the dig-ahead state ("digging", "ready", "failed" or none), for checks and debugging. */
function renderAhead(): void {
  const entry = ahead;
  if (!entry) delete ui.shuffle.dataset.ahead;
  else ui.shuffle.dataset.ahead = entry.dig === undefined ? "digging" : entry.dig ? "ready" : "failed";
  if (entry && entry.dig === undefined) void entry.done.then(() => ahead === entry && renderAhead());
}

/**
 * Takes the record dug ahead for the current settings, waiting for it if it is still
 * digging. Null if there is none or it failed.
 */
async function takeAhead(): Promise<CombinedDig | null> {
  const entry = ahead;
  if (!entry || !digAheadFits(entry.key, digKey(settings, available()))) return null;
  ahead = null;
  renderAhead();
  if (entry.dig === undefined) await entry.done;
  return entry.dig ?? null;
}

// --- The digging toast ---

/** The dig ahead whose progress the toast follows (the user dug while it ran), or null. */
let toastWatch: DigAhead | null = null;
let toastStep: DigStep | null = null;
let toastSlow = false;
let slowTimer = 0;
let digToastTimer = 0;
/** After this long, a dig on archive.org says that archive.org can be slow. */
const SLOW_DIG_MS = 4000;
/** How long a no-match or error message stays in the toast. */
const DIG_MESSAGE_MS = 6000;

/** Shows the toast while a dig runs, with a spinner: "Digging…", then the provider. */
function startDigToast(step: DigStep | null): void {
  clearTimeout(digToastTimer);
  clearTimeout(slowTimer);
  toastSlow = false;
  slowTimer = window.setTimeout(() => {
    toastSlow = true;
    renderDigToast();
  }, SLOW_DIG_MS);
  ui.digToast.classList.remove("error");
  show(ui.digSpinner, true);
  ui.digToast.classList.add("shown");
  setDigStep(step);
}

function setDigStep(step: DigStep | null): void {
  toastStep = step;
  renderDigToast();
}

function renderDigToast(): void {
  if (ui.digToast.classList.contains("error")) return;
  ui.digToastText.textContent = digToastText(toastStep, toastSlow);
  ui.digToast.dataset.source = toastStep?.source ?? "";
  ui.digToast.dataset.slowArchive = String(toastSlow && toastStep !== null && isArchiveSource(toastStep.source));
}

/** The dig found a record: the toast fades out. */
function hideDigToast(): void {
  clearTimeout(slowTimer);
  clearTimeout(digToastTimer);
  toastWatch = null;
  ui.digToast.classList.remove("shown");
}

/** The dig found nothing or failed: the toast says why, until the next dig or for about 6 s. */
function failDigToast(message: string): void {
  clearTimeout(slowTimer);
  clearTimeout(digToastTimer);
  toastWatch = null;
  show(ui.digSpinner, false);
  ui.digToast.classList.add("error", "shown");
  ui.digToastText.textContent = message;
  digToastTimer = window.setTimeout(() => ui.digToast.classList.remove("shown"), DIG_MESSAGE_MS);
}

/**
 * Dig!: shows the record dug ahead if there is one, at once and without the toast. If it is
 * still digging, the toast shows until it lands; otherwise it digs now, with the toast.
 * While a dig runs, Dig! reads Stop and stops it, so presses never start a second one.
 */
async function doShuffle(): Promise<void> {
  clearTimeout(restartTimer);
  if (shuffling) return stopDig();
  if (ui.shuffle.disabled) return;
  const run = ++digRun;
  runKey = digKey(settings, available());
  digController = new AbortController();
  const signal = digController.signal;
  const mode = settings.mode;
  // Said once per mode while the dialog is open: which sources are on but not set up.
  const note = notedModes.has(mode) ? "" : setupNote(settings, ytDlpFound);
  shuffling = true;
  returnToCrate = false;
  const pending = ahead && digAheadFits(ahead.key, digKey(settings, available())) ? ahead : null;
  if (!pending?.dig) {
    setStatus("");
    toastWatch = pending;
    startDigToast(pending?.step ?? null);
  }
  update();
  let found = false;
  try {
    let result = await untilAborted(takeAhead(), signal);
    if (!result) {
      toastWatch = null;
      if (!ui.digToast.classList.contains("shown") || ui.digToast.classList.contains("error")) startDigToast(null);
      else setDigStep(null);
      result = await untilAborted(dig((step) => void (run === digRun && setDigStep(step)), signal), signal);
    }
    if (run !== digRun) return;
    hideDigToast();
    if (closed) return;
    history = pushHistory(history, result.record);
    current = null; // so showRecord doesn't skip a reshuffled record that is already current
    showRecord(result.record, settings.autoplay);
    setStatus([digStatus(result.source, result.total), note, takeLoginNote()].filter(Boolean).join(" · "));
    notedModes.add(mode);
    found = true;
  } catch (error) {
    // Stopped: stopDig has already tidied up.
    if (run !== digRun) return;
    const message = error instanceof Error ? error.message : String(error);
    setStatus([message, note, takeLoginNote()].filter(Boolean).join(" "), true);
    failDigToast(message);
    // The record before stays on show, stopped and dimmed, so it isn't taken for a result.
    if (current) {
      pausePlayers();
      setStale(true);
    }
    if (note) notedModes.add(mode);
  } finally {
    if (run === digRun) {
      shuffling = false;
      digController = null;
      update();
    }
  }
  // After a failed dig, wait for the next press or a filter change: digging ahead would likely fail too.
  if (found) digAhead();
}

/** The note that the Freesound login is gone, once. */
function takeLoginNote(): string {
  const note = loginLostNote;
  loginLostNote = "";
  return note;
}

function goBack(): void {
  if (returnToCrate) return toggleCrate(true);
  const previous = previousRecord(history, current);
  if (!previous) return;
  setStatus(""); // the last status was about another record
  showRecord(previous, settings.autoplay);
}

function send(value: string): void {
  const message = { method: "close_and_send", params: [value] };
  if (window.webkit?.messageHandlers?.live) window.webkit.messageHandlers.live.postMessage(message);
  else if (window.chrome?.webview) window.chrome.webview.postMessage(message);
}

/** How long closing waits for a Freesound login refresh that is running, so its new tokens are sent. */
const CLOSE_WAIT_MS = 3000;

async function close(action: "use" | "cancel"): Promise<void> {
  if (closed) return;
  if (action === "use" && ui.use.disabled) return;
  commitNote();
  closed = true;
  stopPlayers();
  // If /state never loaded, send nothing: the extension then keeps what it has.
  if (!loaded) return send("");
  // A refresh may have swapped the tokens at Freesound already: wait for them, briefly.
  await waitAtMost(refreshing, CLOSE_WAIT_MS);
  const result: DialogResult = buildResult(action, settings, history, action === "use" ? current : null, saved, usedChanged ? used : undefined);
  send(JSON.stringify(result));
}

let toastTimer = 0;

/** What the toast's Undo does, while it shows one. */
let undoAction: (() => void) | null = null;

/** Shows the toast with `text` above everything, Settings included, for about 1.8 s, or 6 s with an Undo button. */
function showToast(text: string, ok: boolean, undo: (() => void) | null = null): void {
  undoAction = undo;
  show(ui.toastUndo, undo !== null);
  ui.toastUndo.inert = undo === null;
  ui.toastText.textContent = text;
  show(ui.toastOk, ok);
  ui.toast.classList.toggle("error", !ok);
  ui.toast.classList.add("shown");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, undo ? 6000 : 1800);
}

function hideToast(): void {
  clearTimeout(toastTimer);
  ui.toast.classList.remove("shown");
  ui.toastUndo.inert = true; // not reachable with Tab while the toast fades
  undoAction = null;
}

/**
 * Copies `url` and says so in the toast. If the page can't copy, selects the chip's
 * address and the toast says to press ⌘C (Ctrl+C on Windows).
 */
async function copyAddress(url: string, chip: HTMLElement): Promise<void> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
    await navigator.clipboard.writeText(url);
  } catch {
    const range = document.createRange();
    range.selectNodeContents(chip.querySelector(".chip-address") ?? chip);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return showToast(copyHint(platform), false);
  }
  showToast(COPIED_TOAST, true);
}

/** The first field the current mode's sources still need, so Settings opens where it's needed. */
function firstSettingsField(): HTMLElement {
  for (const source of MODE_SOURCES[settings.mode]) {
    if (!settings.sources[source]) continue;
    const missing = setupSteps(source, settings, ytDlpFound, platform).map((g) => g.id);
    if (missing.includes("europeana-key")) return ui.europeanaKey;
    if (missing.includes("freesound-login")) return pendingLogin ? ui.fsCode : ui.fsLogin;
    if (missing.includes("discogs-token")) return ui.discogsToken;
    if (missing.includes("ytdlp")) return ui.ytDlpPath;
  }
  return ui.autoplay;
}

function toggleSettings(open = !settingsOpen()): void {
  if (open && crateOpen()) toggleCrate(false);
  show(ui.settings, open);
  // The panel sits below the header; the mode switch must not work behind it.
  setBehind(open);
  ui.settingsButton.setAttribute("aria-expanded", String(open));
  if (open) {
    renderSourceSwitches();
    firstSettingsField().focus();
  } else {
    blurWithin(ui.settings);
    blurButton(ui.settingsButton);
  }
}

// --- Events ---

function wire(): void {
  for (const mode of MODES) ui.modeButtons[mode].addEventListener("click", () => selectMode(mode));

  // Each filter change drops a record dug ahead for the old filters.
  const onChange = (el: HTMLSelectElement, set: (v: string) => void) =>
    el.addEventListener("change", () => {
      set(el.value);
      settingsChanged();
    });
  const onInput = (el: HTMLInputElement, set: (v: string) => void) =>
    el.addEventListener("input", () => {
      set(el.value);
      settingsChanged();
    });
  onChange(ui.recordsDecade, (v) => (settings.records.decade = v));
  onChange(ui.recordsGenre, (v) => (settings.records.genre = v));
  onChange(ui.recordsCountry, (v) => (settings.records.country = v));
  onInput(ui.recordsTerms, (v) => (settings.records.terms = v));
  onInput(ui.soundsTerms, (v) => (settings.sounds.terms = v));
  onChange(ui.soundsLength, (v) => (settings.sounds.maxSeconds = v));
  onChange(ui.soundsLicense, (v) => (settings.sounds.license = v));
  for (const source of CRATE_SOURCES) {
    ui.sourceBoxes[source].addEventListener("change", () => {
      settings.sources[source] = ui.sourceBoxes[source].checked;
      update();
      settingsChanged();
    });
  }

  ui.shuffle.addEventListener("click", () => void doShuffle());
  ui.back.addEventListener("click", goBack);
  ui.clearHistory.addEventListener("click", () => {
    // Keeps the record on show, Saved and Used; the emptied history is saved when the dialog closes.
    if (!clickClear("history")) return;
    history = [];
    returnToCrate = false;
    update();
    setStatus("History cleared. Saved and Used are kept.");
  });
  ui.clearUsed.addEventListener("click", () => {
    if (!clickClear("used")) return;
    // Only what the tab shows: with This project on, other projects' records stay.
    const shown = usedShown(used, crateFilters.used, thisProjectOn(), currentProject);
    used = clearUsedShown(used, shown);
    usedChanged = true;
    update();
    showToast(`Cleared ${shown.length.toLocaleString("en-US")} from Used. History and Saved are kept.`, true);
  });
  wireStripBar();
  // A mouse wheel scrolls up and down; turn that into sideways scrolling for the strip.
  ui.history.addEventListener(
    "wheel",
    (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      ui.history.scrollLeft += event.deltaY;
      event.preventDefault();
    },
    { passive: false },
  );
  ui.crateButton.addEventListener("click", () => toggleCrate());
  ui.crateDone.addEventListener("click", () => toggleCrate(false));
  for (const t of ["saved", "used"] as const) ui.tabs[t].addEventListener("click", () => selectCrateTab(t));
  // Left and Right move between the tabs, as in any tab list.
  ui.mycrate.querySelector(".tabs")!.addEventListener("keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: CrateTab = crateTab === "saved" ? "used" : "saved";
    selectCrateTab(next);
    ui.tabs[next].focus();
  });
  ui.crateFilter.addEventListener("input", () => {
    crateFilters[crateTab] = ui.crateFilter.value;
    disarmClear();
    activeRow = -1;
    renderCrate();
    ui.crateList.scrollTop = 0;
  });
  ui.copyList.addEventListener("click", () => void copyList());
  ui.thisProject.addEventListener("click", () => {
    if (!currentProject) return;
    settings.usedThisProject = !settings.usedThisProject;
    disarmClear();
    activeRow = -1;
    stopPreview();
    renderCrate();
    ui.crateList.scrollTop = 0;
  });
  wireRowAudio();
  ui.save.addEventListener("click", toggleSave);
  ui.note.addEventListener("blur", commitNote);
  ui.note.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      ui.note.blur(); // saves it
    } else if (event.key === "Escape") {
      // Puts the note back as it was, without closing the dialog.
      event.preventDefault();
      event.stopPropagation();
      ui.note.value = saved.find((s) => current && sameRecord(s.record, current))?.note ?? "";
      ui.note.blur();
    }
  });
  // A mouse click leaves focus on the button it pressed (Back, My Crate, the bookmark…),
  // where Space and Enter would press it again: take it off, so the keys work on the dig
  // view. A keyboard press (detail 0) keeps focus, and its focus ring.
  document.addEventListener("click", (event) => {
    if (event.detail === 0) return;
    const button = event.composedPath().find((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
    if (!button || ui.settings.contains(button) || ui.mycrate.contains(button)) return;
    blurButton(button);
  });
  // Copy chips (setup steps, Settings guides, the record's page) copy their address.
  document.addEventListener("click", (event) => {
    const chip = event.target instanceof Element ? event.target.closest<HTMLElement>(".copy-chip") : null;
    if (chip?.dataset.url) void copyAddress(chip.dataset.url, chip);
  });
  ui.cancel.addEventListener("click", () => void close("cancel"));
  ui.use.addEventListener("click", () => void close("use"));
  ui.toastUndo.addEventListener("click", () => {
    const undo = undoAction;
    hideToast();
    undo?.();
  });
  wirePlayer();
  wireCovers();

  ui.settingsButton.addEventListener("click", () => toggleSettings());
  ui.setupSettings.addEventListener("click", () => toggleSettings(true));
  ui.settingsDone.addEventListener("click", () => toggleSettings(false));
  const onKey = (el: HTMLInputElement, set: (v: string) => void) =>
    el.addEventListener("input", () => {
      set(el.value.trim());
      update();
      settingsChanged();
    });
  onKey(ui.discogsToken, (v) => (settings.discogsToken = v));
  onKey(ui.europeanaKey, (v) => (settings.europeanaKey = v));
  onKey(ui.freesoundKey, (v) => (settings.freesoundKey = v));
  ui.fsLogin.addEventListener("click", () => void startLogin());
  ui.fsCodeSubmit.addEventListener("click", () => void submitLogin());
  ui.fsLoginCancel.addEventListener("click", cancelLogin);
  ui.fsLogout.addEventListener("click", logOut);
  ui.fsCode.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void submitLogin();
  });
  ui.fsOriginals.addEventListener("change", () => (settings.freesoundOriginals = ui.fsOriginals.checked));
  for (const button of ui.settings.querySelectorAll<HTMLButtonElement>("button[data-show]")) {
    const input = $<HTMLInputElement>(button.dataset.show!);
    button.addEventListener("click", (event) => {
      event.preventDefault(); // the button sits in a <label>
      const hidden = input.type === "password";
      input.type = hidden ? "text" : "password";
      button.textContent = hidden ? "Hide" : "Show";
    });
  }
  ui.autoplay.addEventListener("change", () => (settings.autoplay = ui.autoplay.checked));
  ui.wav.addEventListener("change", () => (settings.wav = ui.wav.checked));
  ui.ytDlpPath.addEventListener("input", () => {
    settings.ytDlpPath = ui.ytDlpPath.value.trim();
    renderYtDlpStatus();
  });

  document.addEventListener("keydown", (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    // In Settings, only Escape counts: Space and Enter belong to its fields.
    if (settingsOpen() && event.key !== "Escape") return;
    if (crateOpen()) return onCrateKey(event);
    const action = keyAction(event.key, focusKind(event.target), !ui.use.disabled, !ui.shuffle.disabled);
    if (!action) return;
    event.preventDefault();
    if (action === "cancel") {
      // Escape in the Freesound login steps goes back to the button, and Settings stays open.
      if (settingsOpen() && pendingLogin) cancelLogin();
      else if (settingsOpen()) toggleSettings(false);
      else if (shuffling) stopDig();
      else void close("cancel");
    } else if (action === "shuffle") {
      // Enter (in Additional terms) during a dig starts over with the new words; Space and Dig! stop it.
      if (event.key === "Enter" && shuffling) stopDig();
      void doShuffle();
    }
    else if (action === "play") togglePlay();
    else if (action === "restart") restart();
    else if (action === "save") toggleSave();
    else if (action === "crate") toggleCrate(true);
    else void close("use");
  });
}

// --- Start ---

async function loadState(): Promise<DialogState> {
  const res = await fetch("/state", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as DialogState;
}

async function start(): Promise<void> {
  buildFilterMenus();
  buildSettingsGuides();
  wire();
  selectMode(settings.mode);
  renderPlayer();
  setStatus("Loading…");

  let state: DialogState;
  try {
    state = await loadState();
  } catch (error) {
    setStatus(`Couldn't load Crate Dig's settings (${error instanceof Error ? error.message : error}).`, true);
    return;
  }

  settings = loadedSettings(state.settings);
  history = Array.isArray(state.history) ? state.history : [];
  saved = normalizeSaved(state.saved);
  used = normalizeUsed(state.used);
  ytDlpFound = Boolean(state.ytDlpFound);
  ffmpegFound = Boolean(state.ffmpegFound);
  platform = state.platform === "windows" ? "windows" : "mac";
  currentProject = typeof state.currentProjectPath === "string" ? state.currentProjectPath.trim() : "";
  initialYtDlpPath = settings.ytDlpPath.trim();
  loaded = true;
  setStatus("");

  buildSettingsGuides();
  applySettingsToUi();
  selectMode(settings.mode);

  if (history.length > 0) showRecord(history[0], false);
  else if (!ui.shuffle.disabled) void doShuffle();
}

void start();
