import { describe, expect, it } from "vitest";
import { downloadYouTube, execRun, findFfmpeg, findYtDlp, platformTools, toolEnv, toolPath, ytDlpFinder, ytDlpPercent, type Run } from "../src/ytdlp.js";

describe("findYtDlp", () => {
  // Installed extensions may not read outside their own folders, not even to check that
  // a file exists, so candidates are probed by running them with --version.
  const runnable = (...paths: string[]) => {
    const tried: string[] = [];
    const run: Run = async (cmd, args) => {
      tried.push(cmd);
      expect(args).toEqual(["--version"]);
      return paths.includes(cmd) ? { ok: true, stdout: "2026.08.19\n", stderr: "", error: "" } : { ok: false, stdout: "", stderr: "", error: "ENOENT" };
    };
    return { run, tried };
  };

  it("uses the custom path when it runs", async () => {
    const { run } = runnable("/custom/yt-dlp", "/opt/homebrew/bin/yt-dlp");
    await expect(findYtDlp("/custom/yt-dlp", run, "")).resolves.toBe("/custom/yt-dlp");
  });
  it("falls back when the custom path doesn't run", async () => {
    const { run } = runnable("/opt/homebrew/bin/yt-dlp");
    await expect(findYtDlp("/custom/yt-dlp", run, "")).resolves.toBe("/opt/homebrew/bin/yt-dlp");
  });
  it("prefers Homebrew on Apple silicon, then /usr/local", async () => {
    await expect(findYtDlp("", runnable("/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp").run, "/a")).resolves.toBe("/opt/homebrew/bin/yt-dlp");
    await expect(findYtDlp("", runnable("/usr/local/bin/yt-dlp", "/a/yt-dlp").run, "/a")).resolves.toBe("/usr/local/bin/yt-dlp");
  });
  it("then tries PATH in order, skipping empty and repeated entries", async () => {
    const { run, tried } = runnable("/b/yt-dlp");
    await expect(findYtDlp("", run, "/a::/usr/local/bin:/b:/c")).resolves.toBe("/b/yt-dlp");
    expect(tried).toEqual(["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp", "/a/yt-dlp", "/b/yt-dlp"]);
  });
  it("returns null when nothing runs", async () => {
    await expect(findYtDlp("", runnable().run, "/a:/b")).resolves.toBeNull();
    await expect(findYtDlp("", runnable().run, undefined)).resolves.toBeNull();
  });
});

describe("downloadYouTube", () => {
  it("runs yt-dlp with the expected arguments and returns the last output line", async () => {
    const calls: { cmd: string; args: string[]; timeoutMs: number }[] = [];
    const run: Run = async (cmd, args, timeoutMs) => {
      calls.push({ cmd, args, timeoutMs });
      return { ok: true, stdout: "some line\n/tmp/x/A - B.m4a\n", stderr: "", error: "" };
    };
    const path = await downloadYouTube("/bin/yt-dlp", "abc123", "/tmp/x", "A - B", run);
    expect(path).toBe("/tmp/x/A - B.m4a");
    expect(calls).toEqual([
      {
        cmd: "/bin/yt-dlp",
        args: [
          "-f",
          "bestaudio[ext=m4a]/bestaudio",
          "--no-playlist",
          "--force-overwrites",
          "-o",
          "/tmp/x/A - B.%(ext)s",
          "--print",
          "after_move:filepath",
          "https://www.youtube.com/watch?v=abc123",
        ],
        timeoutMs: 120_000,
      },
    ]);
  });
  it("throws with the last stderr line when yt-dlp fails", async () => {
    const run: Run = async () => ({ ok: false, stdout: "", stderr: "WARNING: x\nERROR: Video unavailable\n", error: "exit 1" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run)).rejects.toThrow(/isn't available/);
  });
  it("uses the error message when stderr is empty", async () => {
    const run: Run = async () => ({ ok: false, stdout: "", stderr: "", error: "timed out" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run)).rejects.toThrow("yt-dlp failed: timed out");
  });
  it("throws when yt-dlp prints no file path", async () => {
    const run: Run = async () => ({ ok: true, stdout: "\n", stderr: "", error: "" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run)).rejects.toThrow("yt-dlp failed");
  });
});

describe("cancelling", () => {
  it("stops a running program when the signal fires, and says it was aborted", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const result = execRun(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], 20_000, controller.signal);
    setTimeout(() => controller.abort(), 100);
    const done = await result;
    expect(done.ok).toBe(false);
    expect(done.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
  });
  it("doesn't start a program when the signal has already fired", async () => {
    const controller = new AbortController();
    controller.abort();
    const done = await execRun(process.execPath, ["-e", ""], 20_000, controller.signal);
    expect(done).toMatchObject({ ok: false, aborted: true });
  });
  it("passes the signal to yt-dlp and stops without retrying or a yt-dlp error when it fires", async () => {
    const controller = new AbortController();
    const signals: (AbortSignal | undefined)[] = [];
    const run: Run = async (_cmd, _args, _timeout, signal) => {
      signals.push(signal);
      controller.abort();
      return { ok: false, stdout: "", stderr: "ERROR: HTTP Error 403: Forbidden\n", error: "aborted", aborted: true };
    };
    const error = await downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, async () => undefined, "darwin", controller.signal).catch((e: Error) => e);
    expect(signals).toEqual([controller.signal]);
    expect((error as Error).name).toBe("AbortError");
  });
  it("doesn't run yt-dlp once cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const run: Run = async () => (calls++, { ok: true, stdout: "/tmp/x.m4a\n", stderr: "", error: "" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, async () => undefined, "darwin", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(0);
  });
});

describe("downloadYouTube retries", () => {
  const forbidden = { ok: false, stdout: "", stderr: "ERROR: unable to download video data: HTTP Error 403: Forbidden\n", error: "exit 1" };
  const outdated = {
    ...forbidden,
    stderr: "WARNING: Your yt-dlp version (2026.08.19) is older than 90 days!\nERROR: unable to download video data: HTTP Error 403: Forbidden\n",
  };
  const noPause = async () => undefined;
  it("retries a 403 up to twice", async () => {
    let calls = 0;
    const run: Run = async () => (++calls < 3 ? forbidden : { ok: true, stdout: "/tmp/x/A - B.m4a\n", stderr: "", error: "" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp/x", "A - B", run, noPause)).resolves.toBe("/tmp/x/A - B.m4a");
    expect(calls).toBe(3);
  });
  it("explains a 403 that keeps happening", async () => {
    let calls = 0;
    const run: Run = async () => (calls++, forbidden);
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, noPause)).rejects.toThrow(/YouTube refused the download/);
    expect(calls).toBe(3);
  });
  it("suggests updating yt-dlp when it says it is out of date", async () => {
    const run: Run = async () => outdated;
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, noPause)).rejects.toThrow(/brew upgrade yt-dlp/);
  });
  it("explains a video YouTube won't serve", async () => {
    for (const stderr of [
      "ERROR: [youtube] 8HN0lW9WMnA: This video is not available\n",
      "ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader\n",
      "ERROR: [youtube] x: Private video. Sign in if you've been granted access to this video\n",
      "ERROR: [youtube] x: The uploader has not made this video available in your country\n",
    ]) {
      let calls = 0;
      const run: Run = async () => (calls++, { ok: false, stdout: "", stderr, error: "exit 1" });
      await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, noPause)).rejects.toThrow(/isn't available/);
      expect(calls).toBe(1);
    }
  });
  it("says YouTube can't be reached when the network fails, and isn't answering on a server error", async () => {
    for (const stderr of [
      "ERROR: [youtube] abc: Unable to download API page: <urlopen error [Errno 8] nodename nor servname provided, or not known> (caused by URLError)\n",
      "ERROR: [youtube] abc: Unable to download webpage: <urlopen error [Errno 51] Network is unreachable>\n",
    ]) {
      const run: Run = async () => ({ ok: false, stdout: "", stderr, error: "exit 1" });
      await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, noPause)).rejects.toThrow("Can't reach YouTube. Check your connection and try again.");
    }
    const run: Run = async () => ({ ok: false, stdout: "", stderr: "ERROR: unable to download video data: HTTP Error 503: Service Unavailable\n", error: "exit 1" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, noPause)).rejects.toThrow("YouTube isn't answering right now. Try again in a minute.");
  });
  it("doesn't retry other errors", async () => {
    let calls = 0;
    const run: Run = async () => (calls++, { ok: false, stdout: "", stderr: "ERROR: unsupported URL\n", error: "exit 1" });
    await expect(downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, noPause)).rejects.toThrow("yt-dlp failed: ERROR: unsupported URL");
    expect(calls).toBe(1);
  });
});

describe("toolPath", () => {
  it("puts yt-dlp's folder and Homebrew's folders before the inherited PATH, once each", () => {
    expect(toolPath("/usr/bin:/bin:/usr/local/bin", "/Users/x/bin/yt-dlp")).toBe("/Users/x/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin");
  });
  it("works without an inherited PATH", () => {
    expect(toolPath(undefined, "/opt/homebrew/bin/yt-dlp")).toBe("/opt/homebrew/bin:/usr/local/bin");
  });
});


describe("ytDlpFinder", () => {
  it("looks once per path setting and remembers the answer", async () => {
    const calls: string[] = [];
    const find = async (custom: string) => {
      calls.push(custom);
      return custom ? null : "/opt/homebrew/bin/yt-dlp";
    };
    const finder = ytDlpFinder(find);
    await expect(finder("")).resolves.toBe("/opt/homebrew/bin/yt-dlp");
    await expect(finder("")).resolves.toBe("/opt/homebrew/bin/yt-dlp");
    await expect(finder("/x/yt-dlp")).resolves.toBeNull();
    expect(calls).toEqual(["", "/x/yt-dlp"]);
  });
  it("shares a lookup that is still running", async () => {
    let calls = 0;
    const finder = ytDlpFinder(async () => (calls++, "/y"));
    await Promise.all([finder(""), finder("")]);
    expect(calls).toBe(1);
  });
});

describe("findFfmpeg", () => {
  it("probes Homebrew, /usr/local, then PATH by running ffmpeg -version", async () => {
    const tried: string[] = [];
    const run: Run = async (cmd, args) => {
      tried.push(cmd);
      expect(args).toEqual(["-version"]);
      return cmd === "/a/ffmpeg" ? { ok: true, stdout: "ffmpeg version 7", stderr: "", error: "" } : { ok: false, stdout: "", stderr: "", error: "ENOENT" };
    };
    await expect(findFfmpeg(run, "/a")).resolves.toBe("/a/ffmpeg");
    expect(tried).toEqual(["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/a/ffmpeg"]);
  });
});

// Windows: run on this Mac by passing the platform and environment in.
const winEnv = { LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local", USERPROFILE: "C:\\Users\\x", ProgramData: "C:\\ProgramData" };
const WINGET = "C:\\Users\\x\\AppData\\Local\\Microsoft\\WinGet\\Links";
const SCOOP = "C:\\Users\\x\\scoop\\shims";
const CHOCO = "C:\\ProgramData\\chocolatey\\bin";

function prober(versionArg: string, ...paths: string[]) {
  const tried: string[] = [];
  const run: Run = async (cmd, args) => {
    tried.push(cmd);
    expect(args).toEqual([versionArg]);
    return paths.includes(cmd) ? { ok: true, stdout: "1\n", stderr: "", error: "" } : { ok: false, stdout: "", stderr: "", error: "ENOENT" };
  };
  return { run, tried };
}

describe("platformTools", () => {
  it("uses ':', no extension and Homebrew's folders on macOS", () => {
    expect(platformTools("darwin", winEnv)).toMatchObject({ pathSeparator: ":", exe: "", usualDirs: ["/opt/homebrew/bin", "/usr/local/bin"] });
  });
  it("uses ';', .exe and winget's, Scoop's and Chocolatey's folders on Windows", () => {
    expect(platformTools("win32", winEnv)).toMatchObject({ pathSeparator: ";", exe: ".exe", usualDirs: [WINGET, SCOOP, CHOCO] });
  });
  it("skips a folder whose variable is missing", () => {
    expect(platformTools("win32", { USERPROFILE: "C:\\Users\\x" }).usualDirs).toEqual([SCOOP]);
    expect(platformTools("win32", {}).usualDirs).toEqual([]);
  });
  it("reads Windows variables whatever their case", () => {
    expect(platformTools("win32", { localappdata: "C:\\L", PROGRAMDATA: "C:\\P" }).usualDirs).toEqual([
      "C:\\L\\Microsoft\\WinGet\\Links",
      "C:\\P\\chocolatey\\bin",
    ]);
  });
});

describe("findYtDlp on Windows", () => {
  it("tries winget, Scoop, Chocolatey, then PATH, as .exe files with Windows paths", async () => {
    const { run, tried } = prober("--version", "C:\\tools\\yt-dlp.exe");
    await expect(findYtDlp("", run, "C:\\Windows;;C:\\tools\\", "win32", winEnv)).resolves.toBe("C:\\tools\\yt-dlp.exe");
    expect(tried).toEqual([`${WINGET}\\yt-dlp.exe`, `${SCOOP}\\yt-dlp.exe`, `${CHOCO}\\yt-dlp.exe`, "C:\\Windows\\yt-dlp.exe", "C:\\tools\\yt-dlp.exe"]);
  });
  it("finds winget's yt-dlp first", async () => {
    const { run } = prober("--version", `${WINGET}\\yt-dlp.exe`, `${SCOOP}\\yt-dlp.exe`);
    await expect(findYtDlp("", run, "", "win32", winEnv)).resolves.toBe(`${WINGET}\\yt-dlp.exe`);
  });
  it("uses the custom path first", async () => {
    const { run } = prober("--version", "D:\\bin\\yt-dlp.exe", `${WINGET}\\yt-dlp.exe`);
    await expect(findYtDlp("D:\\bin\\yt-dlp.exe", run, "", "win32", winEnv)).resolves.toBe("D:\\bin\\yt-dlp.exe");
  });
  it("skips quoted and repeated PATH folders, ignoring case", async () => {
    const { run, tried } = prober("--version");
    await expect(findYtDlp("", run, `"C:\\Program Files\\x";c:\\programdata\\chocolatey\\bin;C:\\PROGRAM FILES\\X`, "win32", winEnv)).resolves.toBeNull();
    expect(tried).toEqual([`${WINGET}\\yt-dlp.exe`, `${SCOOP}\\yt-dlp.exe`, `${CHOCO}\\yt-dlp.exe`, "C:\\Program Files\\x\\yt-dlp.exe"]);
  });
  it("keeps macOS lookups the same whatever the environment", async () => {
    const { run, tried } = prober("--version");
    await findYtDlp("", run, "/a", "darwin", winEnv);
    expect(tried).toEqual(["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp", "/a/yt-dlp"]);
  });
});

describe("findFfmpeg on Windows", () => {
  it("looks for ffmpeg.exe", async () => {
    const { run, tried } = prober("-version", "C:\\ffmpeg\\bin\\ffmpeg.exe");
    await expect(findFfmpeg(run, "C:\\ffmpeg\\bin", "win32", winEnv)).resolves.toBe("C:\\ffmpeg\\bin\\ffmpeg.exe");
    expect(tried).toEqual([`${WINGET}\\ffmpeg.exe`, `${SCOOP}\\ffmpeg.exe`, `${CHOCO}\\ffmpeg.exe`, "C:\\ffmpeg\\bin\\ffmpeg.exe"]);
  });
});

describe("toolPath on Windows", () => {
  it("joins with ';', starting with the program's folder, then the usual folders, once each", () => {
    expect(toolPath("C:\\Windows\\system32;c:\\users\\x\\scoop\\shims;C:\\Windows", `${SCOOP}\\yt-dlp.exe`, "win32", winEnv)).toBe(
      [SCOOP, WINGET, CHOCO, "C:\\Windows\\system32", "C:\\Windows"].join(";"),
    );
  });
  it("works without an inherited PATH", () => {
    expect(toolPath(undefined, "D:\\yt-dlp.exe", "win32", {})).toBe("D:\\");
  });
});

describe("toolEnv", () => {
  it("sets PATH on macOS and keeps the rest", () => {
    expect(toolEnv({ PATH: "/usr/bin", HOME: "/Users/x" }, "/opt/homebrew/bin/yt-dlp", "darwin")).toEqual({
      PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin",
      HOME: "/Users/x",
    });
  });
  it("replaces Windows' Path under its own spelling, leaving one", () => {
    const env = toolEnv({ ...winEnv, Path: "C:\\Windows" }, `${WINGET}\\yt-dlp.exe`, "win32");
    expect(env.Path).toBe([WINGET, SCOOP, CHOCO, "C:\\Windows"].join(";"));
    expect(Object.keys(env).filter((k) => k.toUpperCase() === "PATH")).toEqual(["Path"]);
    expect(env.USERPROFILE).toBe("C:\\Users\\x");
  });
  it("adds PATH when Windows has none", () => {
    expect(toolEnv({}, "D:\\yt-dlp.exe", "win32")).toEqual({ PATH: "D:\\" });
  });
});

describe("downloadYouTube on Windows", () => {
  const ok = (stdout: string) => ({ ok: true, stdout, stderr: "", error: "" });
  it("builds a Windows output path and asks yt-dlp for UTF-8 output", async () => {
    let seen: string[] = [];
    const run: Run = async (_cmd, args) => ((seen = args), ok("C:\\Temp\\cd\\Édith - Hymne.m4a\r\n"));
    const path = await downloadYouTube("C:\\yt-dlp.exe", "abc", "C:\\Temp\\cd", "Édith - Hymne", run, undefined, "win32");
    expect(path).toBe("C:\\Temp\\cd\\Édith - Hymne.m4a");
    expect(seen).toContain("C:\\Temp\\cd\\Édith - Hymne.%(ext)s");
    expect(seen).toEqual(expect.arrayContaining(["--encoding", "utf-8"]));
  });
  it("doesn't ask for UTF-8 output on macOS", async () => {
    let seen: string[] = [];
    const run: Run = async (_cmd, args) => ((seen = args), ok("/tmp/x.m4a\n"));
    await downloadYouTube("/bin/yt-dlp", "abc", "/tmp", "x", run, undefined, "darwin");
    expect(seen).not.toContain("--encoding");
  });
  it("says how to update yt-dlp with winget", async () => {
    const outdated = { ok: false, stdout: "", stderr: "WARNING: Your yt-dlp version (2026.08.19) is older than 90 days!\nERROR: HTTP Error 403: Forbidden\n", error: "exit 1" };
    const run: Run = async () => outdated;
    const error = downloadYouTube("C:\\yt-dlp.exe", "abc", "C:\\t", "x", run, async () => undefined, "win32");
    await expect(error).rejects.toThrow(/winget upgrade yt-dlp\.yt-dlp/);
    await expect(error).rejects.not.toThrow(/brew/);
  });
});

describe("tool lookups that found nothing", () => {
  it("look again next time, so a fresh install is picked up without restarting Live", async () => {
    let calls = 0;
    let installed = false;
    const finder = ytDlpFinder(async () => (calls++, installed ? "/opt/homebrew/bin/yt-dlp" : null));
    await expect(finder("")).resolves.toBeNull();
    installed = true;
    await expect(finder("")).resolves.toBe("/opt/homebrew/bin/yt-dlp");
    await expect(finder("")).resolves.toBe("/opt/homebrew/bin/yt-dlp");
    expect(calls).toBe(2);
  });
});

describe("downloadYouTube file names", () => {
  it("escapes % in the name, which yt-dlp would read as a template field", async () => {
    let seen: string[] = [];
    const run: Run = async (_cmd, args) => ((seen = args), { ok: true, stdout: "/tmp/x/100% Funk.m4a\n", stderr: "", error: "" });
    await downloadYouTube("/bin/yt-dlp", "abc", "/tmp/x", "100% Funk", run);
    expect(seen[seen.indexOf("-o") + 1]).toBe("/tmp/x/100%% Funk.%(ext)s");
  });
});

describe("yt-dlp progress", () => {
  it("reads the last percentage in a piece of output", () => {
    expect(ytDlpPercent("crate-dig-progress   1.6%\ncrate-dig-progress  42.3%\n")).toBe(42.3);
    expect(ytDlpPercent("/tmp/50% off.m4a")).toBeNull();
  });
  it("asks for progress only when someone listens, and still returns the file path", async () => {
    const percents: number[] = [];
    let args: string[] = [];
    const run: Run = async (_cmd, a, _ms, _signal, onOutput) => {
      args = a;
      onOutput?.("crate-dig-progress  50.0%\n");
      return { ok: true, stdout: "crate-dig-progress 100.0%\n/tmp/a.m4a\n", stderr: "", error: "" };
    };
    await expect(downloadYouTube("/yt", "abc123", "/tmp", "a", run, undefined, "darwin", undefined, (p) => percents.push(p))).resolves.toBe("/tmp/a.m4a");
    expect(percents).toEqual([50]);
    expect(args).toContain("--progress");
  });
});
