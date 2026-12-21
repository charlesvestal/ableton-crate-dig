import { execFile } from "node:child_process";
import { posix, win32 } from "node:path";
import { networkErrorMessage, serverDownMessage } from "./errors.js";

/** The outcome of running a program. Never rejects: failures come back with `ok: false`. */
export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  /** The error message when `ok` is false (exit code, timeout, not found); "" otherwise. */
  error: string;
  /** True when the program was stopped (or never started) because the signal fired. */
  aborted?: boolean;
}

/**
 * Runs a program; `signal` stops it (Cancel in the progress dialog). `onOutput` gets its
 * standard output as it arrives.
 */
export type Run = (cmd: string, args: string[], timeoutMs: number, signal?: AbortSignal, onOutput?: (text: string) => void) => Promise<RunResult>;

/** Throws an AbortError when `signal` has fired. */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw cancelledError();
}

/** The error a cancelled download throws: an AbortError, which callers don't show. */
export function cancelledError(): Error {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

/** Whether `error` means the user cancelled. */
export function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

type Env = Record<string, string | undefined>;

/**
 * Runs a program with `execFile`. Live starts extensions with a bare PATH, so the
 * program's own folder and the package managers' folders are added: yt-dlp needs deno
 * (to pass YouTube's checks) and ffmpeg (to fix up the audio file) from there.
 */
export const execRun: Run = (cmd, args, timeoutMs, signal, onOutput) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve({ ok: false, stdout: "", stderr: "", error: "Cancelled", aborted: true });
    const env = toolEnv(process.env, cmd);
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env, signal }, (error, stdout, stderr) => {
      const aborted = Boolean(signal?.aborted);
      resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr), error: error ? error.message : "", ...(aborted ? { aborted } : {}) });
    });
    if (onOutput) child.stdout?.on("data", (chunk) => onOutput(String(chunk)));
  });

/** How programs and PATH work on a platform. */
export interface PlatformTools {
  /** Between PATH folders: ":" or ";". */
  pathSeparator: string;
  /** Added to a program's name: "" or ".exe". */
  exe: string;
  /** Where package managers put programs, looked in before PATH. */
  usualDirs: string[];
  /** path.posix or path.win32. */
  path: typeof posix;
  /** Whether file names ignore case (Windows). */
  ignoreCase: boolean;
}

/** An environment variable, ignoring case of the name on Windows (Windows does). */
function envValue(env: Env, name: string, platform: string): string | undefined {
  if (platform !== "win32") return env[name];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

/**
 * Paths, PATH and usual folders for `platform` (Node's name, such as "darwin" or
 * "win32"). On Windows the usual folders are winget's links, Scoop's shims and
 * Chocolatey's bin, each skipped when its environment variable is missing.
 */
export function platformTools(platform: string = process.platform, env: Env = process.env): PlatformTools {
  if (platform !== "win32") {
    return { pathSeparator: ":", exe: "", usualDirs: ["/opt/homebrew/bin", "/usr/local/bin"], path: posix, ignoreCase: false };
  }
  const under = (name: string, ...parts: string[]) => {
    const base = envValue(env, name, platform);
    return base ? [win32.join(base, ...parts)] : [];
  };
  return {
    pathSeparator: ";",
    exe: ".exe",
    usualDirs: [
      ...under("LOCALAPPDATA", "Microsoft", "WinGet", "Links"),
      ...under("USERPROFILE", "scoop", "shims"),
      ...under("ProgramData", "chocolatey", "bin"),
    ],
    path: win32,
    ignoreCase: true,
  };
}

/** PATH's folders, without empty entries (or the quotes Windows allows around one). */
function pathDirs(envPath: string | undefined, tools: PlatformTools): string[] {
  return (envPath ?? "")
    .split(tools.pathSeparator)
    .map((dir) => (tools.ignoreCase ? dir.trim().replace(/^"(.*)"$/, "$1") : dir))
    .filter((dir) => dir !== "");
}

/** `items` without repeats (ignoring case on Windows), in order. */
function unique(items: string[], tools: PlatformTools): string[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = tools.ignoreCase ? item.toLowerCase() : item;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Where a command-line tool is: the custom path if it runs, then the package managers'
 * folders, then each PATH folder. Null if none runs. Installed extensions may not read
 * outside their own folders, not even to check that a file exists, so each candidate
 * is run (with `versionArg`) instead: running programs is allowed.
 */
async function findTool(
  name: string,
  customPath: string,
  versionArg: string,
  run: Run,
  envPath: string | undefined,
  platform: string,
  env: Env,
): Promise<string | null> {
  const tools = platformTools(platform, env);
  const dirs = [...tools.usualDirs, ...pathDirs(envPath, tools)];
  const candidates = unique([customPath, ...dirs.map((dir) => tools.path.join(dir, name + tools.exe))].filter(Boolean), tools);
  for (const path of candidates) {
    const result = await run(path, [versionArg], PROBE_TIMEOUT_MS);
    if (result.ok) return path;
  }
  return null;
}

/** Where yt-dlp is: the custom path if it runs, else the usual places. */
export function findYtDlp(
  customPath: string,
  run: Run = execRun,
  envPath: string | undefined = process.env.PATH,
  platform: string = process.platform,
  env: Env = process.env,
): Promise<string | null> {
  return findTool("yt-dlp", customPath, "--version", run, envPath, platform, env);
}

/** Where ffmpeg is, if anywhere. With it, downloads under 10 minutes become WAV files, which Live loads about twice as fast. */
export function findFfmpeg(
  run: Run = execRun,
  envPath: string | undefined = process.env.PATH,
  platform: string = process.platform,
  env: Env = process.env,
): Promise<string | null> {
  return findTool("ffmpeg", "", "-version", run, envPath, platform, env);
}

const PROBE_TIMEOUT_MS = 10_000;

/** The PATH for running `program`: its folder, then the usual folders, then the inherited PATH, each once. */
export function toolPath(
  envPath: string | undefined,
  program: string,
  platform: string = process.platform,
  env: Env = process.env,
): string {
  const tools = platformTools(platform, env);
  const dirs = [tools.path.dirname(program), ...tools.usualDirs, ...pathDirs(envPath, tools)].filter((dir) => dir !== ".");
  return unique(dirs, tools).join(tools.pathSeparator);
}

/**
 * `env` with PATH set for running `program` (see toolPath). Windows spells the name
 * any way ("Path" is usual); the existing spelling is kept and no second one added.
 */
export function toolEnv(env: Env, program: string, platform: string = process.platform): Env {
  const key = (platform === "win32" && Object.keys(env).find((k) => k.toUpperCase() === "PATH")) || "PATH";
  return { ...env, [key]: toolPath(env[key], program, platform, env) };
}

export const YTDLP_TIMEOUT_MS = 120_000;

const isForbidden = (stderr: string) => /HTTP Error 403/.test(stderr);
const FORBIDDEN_RETRIES = 2;
/** YouTube won't serve the video at all: removed, private, or blocked in this country. */
const isUnavailable = (stderr: string) =>
  /is not available|Video unavailable|Private video|not made this video available|has been removed/i.test(stderr);

/** yt-dlp couldn't connect at all (no network, no DNS). */
const isOffline = (stderr: string) =>
  /urlopen error|nodename nor servname|Name or service not known|Temporary failure in name resolution|Network is unreachable|getaddrinfo failed|No route to host/i.test(stderr);
/** YouTube answered with a server error. */
const isServerError = (stderr: string) => /HTTP Error 5\d\d/.test(stderr);

function lastLine(text: string): string {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).pop() ?? "";
}

/** Before each progress line yt-dlp prints for us. */
const PROGRESS_MARK = "crate-dig-progress";

/** The last percentage in a piece of yt-dlp's output ("crate-dig-progress  42.3%"), or null. */
export function ytDlpPercent(output: string): number | null {
  const all = [...output.matchAll(new RegExp(`${PROGRESS_MARK}\\s+(\\d+(?:\\.\\d+)?)%`, "g"))];
  return all.length ? Number(all[all.length - 1][1]) : null;
}

/**
 * Downloads a YouTube video's best audio stream to `<folder>/<baseName>.<ext>` (M4A when
 * YouTube has it) and returns the file path yt-dlp reports. Turning it into WAV is left
 * to the caller.
 */
export async function downloadYouTube(
  ytDlp: string,
  youtubeId: string,
  folder: string,
  baseName: string,
  run: Run = execRun,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  platform: string = process.platform,
  signal?: AbortSignal,
  onPercent?: (percent: number) => void,
): Promise<string> {
  throwIfCancelled(signal);
  const onOutput = onPercent
    ? (text: string) => {
        const percent = ytDlpPercent(text);
        if (percent !== null) onPercent(percent);
      }
    : undefined;
  const windows = platform === "win32";
  const args = [
    "-f",
    "bestaudio[ext=m4a]/bestaudio",
    // Windows: print the file path as UTF-8, not the console's code page, which loses
    // characters outside it (such as "Édith" in some code pages, or any Japanese).
    ...(windows ? ["--encoding", "utf-8"] : []),
    "--no-playlist",
    // Never reuse a file left by an earlier download with the same name.
    "--force-overwrites",
    "-o",
    // yt-dlp reads % in the output name as a template field; %% is a literal %.
    platformTools(platform).path.join(folder, `${baseName.replace(/%/g, "%%")}.%(ext)s`),
    // Progress on lines of its own, before the file path.
    ...(onPercent ? ["--progress", "--newline", "--progress-template", `download:${PROGRESS_MARK} %(progress._percent_str)s`] : []),
    "--print",
    "after_move:filepath",
    `https://www.youtube.com/watch?v=${youtubeId}`,
  ];
  let result = await run(ytDlp, args, YTDLP_TIMEOUT_MS, signal, onOutput);
  throwIfCancelled(signal);
  // YouTube refuses a download now and then (HTTP 403); another try usually works.
  for (let retry = 1; retry <= FORBIDDEN_RETRIES && !result.ok && isForbidden(result.stderr); retry++) {
    await pause(1500 * retry);
    throwIfCancelled(signal);
    result = await run(ytDlp, args, YTDLP_TIMEOUT_MS, signal, onOutput);
    throwIfCancelled(signal);
  }
  if (!result.ok && isForbidden(result.stderr)) {
    // An old yt-dlp gets refused far more often; it says so in its own warning.
    if (/older than \d+ days/.test(result.stderr)) {
      const update = windows ? "in a terminal: winget upgrade yt-dlp.yt-dlp" : "in Terminal: brew upgrade yt-dlp";
      throw new Error(`YouTube refused the download (HTTP 403), and yt-dlp says it is out of date. Update it (${update}), then try “Use This” again.`);
    }
    throw new Error("YouTube refused the download (HTTP 403). It does that now and then: try “Use This” again, or dig another record.");
  }
  if (!result.ok && isUnavailable(result.stderr)) {
    throw new Error("This YouTube video isn't available (removed, private or blocked where you are). Dig another record.");
  }
  if (!result.ok && isOffline(result.stderr)) throw new Error(networkErrorMessage("YouTube"));
  if (!result.ok && isServerError(result.stderr)) throw new Error(serverDownMessage("YouTube"));
  if (!result.ok) throw new Error(`yt-dlp failed: ${lastLine(result.stderr) || result.error}`);
  const path = lastLine(result.stdout);
  if (!path) throw new Error("yt-dlp failed: it did not report a file");
  return path;
}

/**
 * A findYtDlp that remembers its answer for each path setting, so the dialog doesn't
 * wait for yt-dlp to be run again each time. A lookup still running is shared.
 */
export function ytDlpFinder(find: (customPath: string) => Promise<string | null> = findYtDlp) {
  const known = new Map<string, Promise<string | null>>();
  return (customPath: string): Promise<string | null> => {
    let answer = known.get(customPath);
    if (!answer) {
      answer = find(customPath);
      known.set(customPath, answer);
      // Remember only a found tool: if it's missing, look again next time, so an install
      // made while Live is open is picked up.
      void answer.then((path) => {
        if (path === null) known.delete(customPath);
      });
    }
    return answer;
  };
}
