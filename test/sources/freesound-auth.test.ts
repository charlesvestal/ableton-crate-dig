import { describe, expect, it } from "vitest";
import { defaultSettings, type DigRecord, type FreesoundAuth, type Fetch } from "../../src/model.js";
import {
  authorizeUrl,
  base64url,
  bearerHeaders,
  codeChallenge,
  codeRequestBody,
  freshAuth,
  loginForDownload,
  withFreesoundAuth,
  FREESOUND_CLIENT_ID,
  FREESOUND_REDIRECT_URI,
  logIn,
  LOGIN_REJECTED,
  newState,
  newVerifier,
  parseTokenResponse,
  pastedCode,
  refreshDue,
  refreshRequestBody,
} from "../../src/sources/freesound-auth.js";

function query(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams);
}

function form(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body));
}

const NOW = 1_700_000_000_000;
const AUTH: FreesoundAuth = { accessToken: "acc", refreshToken: "ref", expiresAt: NOW + 3_600_000, username: "tom" };

/** A fetch that answers by URL and records each call. */
function fakeFetch(answers: Record<string, { status: number; json?: unknown } | Error>) {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body });
    const answer = answers[url.split("?")[0]];
    if (!answer) throw new Error(`unexpected ${url}`);
    if (answer instanceof Error) throw answer;
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.json };
  };
  return { fetch, calls };
}

const TOKEN_URL = "https://freesound.org/apiv2/oauth2/access_token/";
const ME_URL = "https://freesound.org/apiv2/me/";

describe("PKCE", () => {
  it("makes the S256 challenge of RFC 7636's example verifier", async () => {
    expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("encodes base64url without padding", () => {
    expect(base64url(new Uint8Array([251, 255]))).toBe("-_8");
    expect(base64url(new Uint8Array([]))).toBe("");
  });

  it("makes a 43-character verifier from 32 random bytes, in the unreserved set", () => {
    const v = newVerifier();
    expect(v).toHaveLength(43);
    expect(v).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(newVerifier()).not.toBe(v);
    // RFC 7636 Appendix B's bytes give its verifier.
    const bytes = new Uint8Array([116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121]);
    expect(newVerifier(bytes)).toBe("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
  });

  it("makes a random state", () => {
    expect(newState()).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(newState()).not.toBe(newState());
  });
});

describe("authorizeUrl", () => {
  it("asks Freesound for a code with S256 and Freesound's own redirect page", () => {
    const url = authorizeUrl("CHALLENGE", "STATE");
    expect(url.startsWith("https://freesound.org/apiv2/oauth2/authorize/?")).toBe(true);
    expect(query(url)).toEqual({
      response_type: "code",
      client_id: FREESOUND_CLIENT_ID,
      redirect_uri: "https://www.freesound.org/home/app_permissions/permission_granted/",
      code_challenge: "CHALLENGE",
      code_challenge_method: "S256",
      state: "STATE",
      scope: "read",
    });
    expect(FREESOUND_CLIENT_ID).toBe("xW6yVvbN9l4WM2bAqWG6");
  });
});

describe("token request bodies", () => {
  it("exchanges a code with the verifier, and no secret", () => {
    expect(form(codeRequestBody(" a b+c ", "VER"))).toEqual({
      grant_type: "authorization_code",
      code: "a b+c",
      client_id: FREESOUND_CLIENT_ID,
      redirect_uri: FREESOUND_REDIRECT_URI,
      code_verifier: "VER",
    });
  });

  it("refreshes with the refresh token", () => {
    expect(form(refreshRequestBody("R/1"))).toEqual({ grant_type: "refresh_token", refresh_token: "R/1", client_id: FREESOUND_CLIENT_ID });
  });
});

describe("parseTokenResponse", () => {
  it("reads the tokens and works out when the access token expires", () => {
    expect(parseTokenResponse({ access_token: "a", refresh_token: "r", expires_in: 86399, scope: "read" }, NOW)).toEqual({
      accessToken: "a",
      refreshToken: "r",
      expiresAt: NOW + 86_399_000,
    });
  });

  it("keeps the old refresh token when a refresh doesn't send a new one", () => {
    expect(parseTokenResponse({ access_token: "a", expires_in: 10 }, NOW, "old")).toEqual({ accessToken: "a", refreshToken: "old", expiresAt: NOW + 10_000 });
  });

  it("assumes an hour when there is no expires_in", () => {
    expect(parseTokenResponse({ access_token: "a", refresh_token: "r" }, NOW)?.expiresAt).toBe(NOW + 3_600_000);
  });

  it("gives null without an access or refresh token", () => {
    expect(parseTokenResponse({ refresh_token: "r", expires_in: 1 }, NOW)).toBeNull();
    expect(parseTokenResponse({ access_token: "a", expires_in: 1 }, NOW)).toBeNull();
    expect(parseTokenResponse("nope", NOW)).toBeNull();
    expect(parseTokenResponse({ error: "invalid_grant" }, NOW)).toBeNull();
  });
});

describe("pastedCode", () => {
  it("takes the code as pasted, trimmed", () => {
    expect(pastedCode("  AbC123 \n")).toBe("AbC123");
  });
  it("takes the code out of a pasted address", () => {
    expect(pastedCode("https://www.freesound.org/home/app_permissions/permission_granted/?code=XYZ&state=s")).toBe("XYZ");
    expect(pastedCode("code=XYZ")).toBe("XYZ");
  });
  it("gives nothing for an empty paste", () => {
    expect(pastedCode("   ")).toBe("");
  });
});

describe("refreshDue", () => {
  it("is due within 60 seconds of expiry, or after it", () => {
    expect(refreshDue({ ...AUTH, expiresAt: NOW + 61_000 }, NOW)).toBe(false);
    expect(refreshDue({ ...AUTH, expiresAt: NOW + 60_000 }, NOW)).toBe(true);
    expect(refreshDue({ ...AUTH, expiresAt: NOW - 1 }, NOW)).toBe(true);
  });
});

describe("bearerHeaders", () => {
  it("sends the access token as a Bearer token", () => {
    expect(bearerHeaders("acc")).toEqual({ Authorization: "Bearer acc" });
  });
});

describe("logIn", () => {
  it("exchanges the code, then asks /me/ for the user name", async () => {
    const { fetch, calls } = fakeFetch({
      [TOKEN_URL]: { status: 200, json: { access_token: "a", refresh_token: "r", expires_in: 86400 } },
      [ME_URL]: { status: 200, json: { username: "tom", email: "x" } },
    });
    expect(await logIn(" CODE ", "VER", fetch, NOW)).toEqual({ accessToken: "a", refreshToken: "r", expiresAt: NOW + 86_400_000, username: "tom" });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(form(calls[0].body!)).toMatchObject({ grant_type: "authorization_code", code: "CODE", code_verifier: "VER" });
    expect(calls[1]).toMatchObject({ url: ME_URL, method: "GET", headers: { Authorization: "Bearer a" } });
  });

  it("logs in without a name when /me/ fails", async () => {
    const { fetch } = fakeFetch({
      [TOKEN_URL]: { status: 200, json: { access_token: "a", refresh_token: "r", expires_in: 86400 } },
      [ME_URL]: { status: 500 },
    });
    expect((await logIn("CODE", "VER", fetch, NOW)).username).toBe("");
  });

  it("says the code wasn't accepted when Freesound refuses it", async () => {
    for (const status of [400, 401]) {
      const { fetch } = fakeFetch({ [TOKEN_URL]: { status, json: { error: "invalid_grant" } } });
      await expect(logIn("OLD", "VER", fetch, NOW)).rejects.toThrow(LOGIN_REJECTED);
    }
    expect(LOGIN_REJECTED).toBe("Freesound didn't accept that code. Copy a new login link and try again.");
  });

  it("says when there is no connection or Freesound fails", async () => {
    await expect(logIn("C", "V", fakeFetch({ [TOKEN_URL]: new Error("offline") }).fetch, NOW)).rejects.toThrow("Can't reach Freesound. Check your connection and try again.");
    await expect(logIn("C", "V", fakeFetch({ [TOKEN_URL]: { status: 503 } }).fetch, NOW)).rejects.toThrow("Freesound isn't answering right now. Try again in a minute.");
    await expect(logIn("C", "V", fakeFetch({ [TOKEN_URL]: { status: 200, json: {} } }).fetch, NOW)).rejects.toThrow("Freesound sent no token.");
  });

  it("asks for a code when there is none", async () => {
    await expect(logIn(" ", "V", fakeFetch({}).fetch, NOW)).rejects.toThrow("Paste the code Freesound shows.");
  });
});

describe("freshAuth", () => {
  it("keeps a login that isn't due, without a request", async () => {
    const { fetch, calls } = fakeFetch({});
    expect(await freshAuth(AUTH, fetch, NOW)).toEqual({ auth: AUTH, changed: false, loggedOut: false });
    expect(calls).toEqual([]);
  });

  it("gives nothing without a login", async () => {
    expect(await freshAuth(undefined, fakeFetch({}).fetch, NOW)).toEqual({ auth: undefined, changed: false, loggedOut: false });
  });

  it("refreshes a login due within 60 seconds, keeping the name", async () => {
    const { fetch, calls } = fakeFetch({ [TOKEN_URL]: { status: 200, json: { access_token: "a2", refresh_token: "r2", expires_in: 86400 } } });
    const due = { ...AUTH, expiresAt: NOW + 30_000 };
    expect(await freshAuth(due, fetch, NOW)).toEqual({
      auth: { accessToken: "a2", refreshToken: "r2", expiresAt: NOW + 86_400_000, username: "tom" },
      changed: true,
      loggedOut: false,
    });
    expect(calls).toHaveLength(1);
    expect(form(calls[0].body!)).toEqual({ grant_type: "refresh_token", refresh_token: "ref", client_id: FREESOUND_CLIENT_ID });
  });

  it("logs out when Freesound refuses the refresh token", async () => {
    for (const status of [400, 401]) {
      const { fetch } = fakeFetch({ [TOKEN_URL]: { status, json: { error: "invalid_grant" } } });
      expect(await freshAuth({ ...AUTH, expiresAt: NOW }, fetch, NOW)).toEqual({ auth: undefined, changed: true, loggedOut: true });
    }
  });

  it("keeps the login when the refresh fails for another reason (offline, server error)", async () => {
    const due = { ...AUTH, expiresAt: NOW };
    expect(await freshAuth(due, fakeFetch({ [TOKEN_URL]: new Error("offline") }).fetch, NOW)).toEqual({ auth: due, changed: false, loggedOut: false });
    expect(await freshAuth(due, fakeFetch({ [TOKEN_URL]: { status: 502 } }).fetch, NOW)).toEqual({ auth: due, changed: false, loggedOut: false });
  });
});

describe("withFreesoundAuth", () => {
  it("sets or removes the login, leaving the settings it was given alone", () => {
    const s = { ...defaultSettings(), freesoundKey: "k" };
    const on = withFreesoundAuth(s, AUTH);
    expect(on).toEqual({ ...s, freesoundAuth: AUTH });
    expect(s).not.toHaveProperty("freesoundAuth");
    expect(withFreesoundAuth(on, undefined)).toEqual(s);
    expect(withFreesoundAuth(on, undefined)).not.toHaveProperty("freesoundAuth");
  });
});

describe("loginForDownload", () => {
  const sound: DigRecord = { source: "freesound", id: "1", artist: "a", title: "t", year: "", label: "Freesound", pageUrl: "p", audioUrl: "u", fileType: "wav" };
  const settings = { ...defaultSettings(), freesoundAuth: AUTH };

  it("gives the token for a Freesound record when logged in with originals on, without a request when it isn't due", async () => {
    const { fetch, calls } = fakeFetch({});
    expect(await loginForDownload(sound, settings, fetch, NOW)).toEqual({ token: "acc", settings: null, loggedOut: false });
    expect(calls).toEqual([]);
  });

  it("gives no token for other records, with originals off, or when logged out", async () => {
    const { fetch, calls } = fakeFetch({});
    expect((await loginForDownload({ ...sound, source: "archive" }, settings, fetch, NOW)).token).toBeNull();
    expect((await loginForDownload(sound, { ...settings, freesoundOriginals: false }, fetch, NOW)).token).toBeNull();
    expect((await loginForDownload(sound, defaultSettings(), fetch, NOW)).token).toBeNull();
    expect(calls).toEqual([]);
  });

  it("refreshes a login that is due and gives the settings to save", async () => {
    const { fetch } = fakeFetch({ [TOKEN_URL]: { status: 200, json: { access_token: "a2", refresh_token: "r2", expires_in: 100 } } });
    const due = { ...settings, freesoundAuth: { ...AUTH, expiresAt: NOW + 1000 } };
    const result = await loginForDownload(sound, due, fetch, NOW);
    expect(result.token).toBe("a2");
    expect(result.settings?.freesoundAuth).toEqual({ accessToken: "a2", refreshToken: "r2", expiresAt: NOW + 100_000, username: "tom" });
    expect(result.loggedOut).toBe(false);
  });

  it("clears a login Freesound refuses to refresh: no token, settings without it to save", async () => {
    const { fetch } = fakeFetch({ [TOKEN_URL]: { status: 401 } });
    const due = { ...settings, freesoundKey: "k", freesoundAuth: { ...AUTH, expiresAt: NOW } };
    const result = await loginForDownload(sound, due, fetch, NOW);
    expect(result.token).toBeNull();
    expect(result.loggedOut).toBe(true);
    expect(result.settings).not.toHaveProperty("freesoundAuth");
    expect(result.settings?.freesoundKey).toBe("k");
  });
});
