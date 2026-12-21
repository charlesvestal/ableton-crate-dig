/**
 * Logging in to Freesound with OAuth2 and PKCE, as a public client (no secret). Freesound
 * sends the browser to its own page, which shows the code for the user to paste back.
 * Uses Web Crypto, so it runs in the page and in Node.
 */

import { networkErrorMessage, searchErrorMessage } from "../errors.js";
import type { DigRecord, Fetch, FreesoundAuth, Settings } from "../model.js";

/** Crate Dig's Freesound client ID. Public: a PKCE client has no secret. */
export const FREESOUND_CLIENT_ID = "xW6yVvbN9l4WM2bAqWG6";
/** Freesound's page that shows the code. Must match the client's registered redirect exactly. */
export const FREESOUND_REDIRECT_URI = "https://www.freesound.org/home/app_permissions/permission_granted/";
export const FREESOUND_AUTHORIZE_URL = "https://freesound.org/apiv2/oauth2/authorize/";
export const FREESOUND_TOKEN_URL = "https://freesound.org/apiv2/oauth2/access_token/";
export const FREESOUND_ME_URL = "https://freesound.org/apiv2/me/";

/** Refresh the access token when it expires within this long. */
export const REFRESH_MARGIN_MS = 60_000;
/** Assumed lifetime of an access token when Freesound doesn't say. */
const DEFAULT_EXPIRES_SECONDS = 3600;

export const LOGIN_REJECTED = "Freesound didn't accept that code. Copy a new login link and try again.";
export const LOGGED_OUT = "Log in to Freesound again in Settings.";

/** Bytes as base64url without padding (RFC 4648 §5). */
export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** A PKCE code verifier: 32 random bytes as base64url, 43 characters. */
export function newVerifier(bytes: Uint8Array = randomBytes(32)): string {
  return base64url(bytes);
}

/** A random state for the authorize request. */
export function newState(): string {
  return base64url(randomBytes(16));
}

/** The S256 code challenge: base64url(SHA-256(verifier)). */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function encode(params: [string, string][]): string {
  return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
}

/** The login link the user opens in their browser. */
export function authorizeUrl(challenge: string, state: string): string {
  return `${FREESOUND_AUTHORIZE_URL}?${encode([
    ["response_type", "code"],
    ["client_id", FREESOUND_CLIENT_ID],
    ["redirect_uri", FREESOUND_REDIRECT_URI],
    ["code_challenge", challenge],
    ["code_challenge_method", "S256"],
    ["state", state],
    ["scope", "read"],
  ])}`;
}

/** The form body that exchanges a code for tokens. */
export function codeRequestBody(code: string, verifier: string): string {
  return encode([
    ["grant_type", "authorization_code"],
    ["code", code.trim()],
    ["client_id", FREESOUND_CLIENT_ID],
    ["redirect_uri", FREESOUND_REDIRECT_URI],
    ["code_verifier", verifier],
  ]);
}

/** The form body that refreshes the tokens. */
export function refreshRequestBody(refreshToken: string): string {
  return encode([
    ["grant_type", "refresh_token"],
    ["refresh_token", refreshToken],
    ["client_id", FREESOUND_CLIENT_ID],
  ]);
}

/**
 * The tokens from a token response, and when the access token expires. A refresh that
 * sends no new refresh token keeps `previousRefresh`. Null without both tokens.
 */
export function parseTokenResponse(json: unknown, now: number, previousRefresh = ""): Omit<FreesoundAuth, "username"> | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  const accessToken = typeof o.access_token === "string" ? o.access_token : "";
  const refreshToken = typeof o.refresh_token === "string" && o.refresh_token ? o.refresh_token : previousRefresh;
  if (!accessToken || !refreshToken) return null;
  const seconds = typeof o.expires_in === "number" && Number.isFinite(o.expires_in) && o.expires_in > 0 ? o.expires_in : DEFAULT_EXPIRES_SECONDS;
  return { accessToken, refreshToken, expiresAt: now + seconds * 1000 };
}

/** The code from what the user pasted: the code itself, or an address with `code=` in it. */
export function pastedCode(text: string): string {
  const t = text.trim();
  const m = /(?:^|[?&#])code=([^&#\s]+)/.exec(t);
  return m ? decodeURIComponent(m[1]) : t;
}

/** Whether the access token expires within REFRESH_MARGIN_MS (or already has). */
export function refreshDue(auth: FreesoundAuth, now: number): boolean {
  return auth.expiresAt - now <= REFRESH_MARGIN_MS;
}

/** Headers for a Freesound API call with the login. */
export function bearerHeaders(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}` };
}

/** A token request failed. `rejected` when Freesound refused the code or refresh token (400 or 401). */
export class FreesoundAuthError extends Error {
  constructor(
    message: string,
    readonly rejected: boolean,
  ) {
    super(message);
    this.name = "FreesoundAuthError";
  }
}

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

async function tokenRequest(body: string, fetch: Fetch, now: number, rejectedMessage: string, previousRefresh = "") {
  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await fetch(FREESOUND_TOKEN_URL, { method: "POST", headers: FORM, body });
  } catch {
    throw new FreesoundAuthError(networkErrorMessage("Freesound"), false);
  }
  if (res.status === 400 || res.status === 401) throw new FreesoundAuthError(rejectedMessage, true);
  if (!res.ok) throw new FreesoundAuthError(searchErrorMessage("Freesound", res.status), false);
  const tokens = parseTokenResponse(await res.json().catch(() => null), now, previousRefresh);
  if (!tokens) throw new FreesoundAuthError("Freesound sent no token.", false);
  return tokens;
}

/** The user name from /me/, or "" if it can't be read. */
async function username(accessToken: string, fetch: Fetch): Promise<string> {
  try {
    const res = await fetch(FREESOUND_ME_URL, { headers: bearerHeaders(accessToken) });
    if (!res.ok) return "";
    const json = (await res.json()) as { username?: unknown };
    return typeof json?.username === "string" ? json.username : "";
  } catch {
    return "";
  }
}

/**
 * Exchanges a pasted code for tokens, then reads the user name. Throws an Error whose
 * message is for the user (LOGIN_REJECTED when Freesound refuses the code).
 */
export async function logIn(code: string, verifier: string, fetch: Fetch, now: number = Date.now()): Promise<FreesoundAuth> {
  const c = pastedCode(code);
  if (!c) throw new FreesoundAuthError("Paste the code Freesound shows.", false);
  const tokens = await tokenRequest(codeRequestBody(c, verifier), fetch, now, LOGIN_REJECTED);
  return { ...tokens, username: await username(tokens.accessToken, fetch) };
}

/**
 * The login to use for the next Freesound call: refreshed first when it is due.
 * `changed` says it should be saved; `loggedOut` that Freesound refused the refresh token,
 * so the login is gone. If the refresh fails for another reason (offline, a server error),
 * the login is kept as it is.
 */
export async function freshAuth(
  auth: FreesoundAuth | undefined,
  fetch: Fetch,
  now: number = Date.now(),
): Promise<{ auth: FreesoundAuth | undefined; changed: boolean; loggedOut: boolean }> {
  if (!auth || !refreshDue(auth, now)) return { auth, changed: false, loggedOut: false };
  try {
    const tokens = await tokenRequest(refreshRequestBody(auth.refreshToken), fetch, now, LOGGED_OUT, auth.refreshToken);
    return { auth: { ...tokens, username: auth.username }, changed: true, loggedOut: false };
  } catch (error) {
    if (error instanceof FreesoundAuthError && error.rejected) return { auth: undefined, changed: true, loggedOut: true };
    return { auth, changed: false, loggedOut: false };
  }
}

/** A copy of `settings` with `auth` as the Freesound login, or without one. */
export function withFreesoundAuth(settings: Settings, auth: FreesoundAuth | undefined): Settings {
  const { freesoundAuth: _old, ...rest } = settings;
  return auth ? { ...rest, freesoundAuth: auth } : rest;
}

/**
 * The access token to download a record's original file with: only for a Freesound record,
 * when logged in with Download original files on. Refreshes the login first when it is due.
 * `settings` is non-null when the login changed and should be saved (refreshed, or cleared
 * because Freesound refused it: `loggedOut`).
 */
export async function loginForDownload(
  record: DigRecord,
  settings: Settings,
  fetch: Fetch,
  now: number = Date.now(),
): Promise<{ token: string | null; settings: Settings | null; loggedOut: boolean }> {
  if (record.source !== "freesound" || !settings.freesoundOriginals || !settings.freesoundAuth) {
    return { token: null, settings: null, loggedOut: false };
  }
  const fresh = await freshAuth(settings.freesoundAuth, fetch, now);
  return {
    token: fresh.auth?.accessToken ?? null,
    settings: fresh.changed ? withFreesoundAuth(settings, fresh.auth) : null,
    loggedOut: fresh.loggedOut,
  };
}
