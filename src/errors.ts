/**
 * Error messages for the user, in plain words: HTTP and network failures while digging (in
 * the page) and downloading (in the extension). Runs in both.
 */

/** No connection to `name` (a network error, not an HTTP status). */
export function networkErrorMessage(name: string): string {
  return `Can't reach ${name}. Check your connection and try again.`;
}

/** Every provider failed to connect: most likely the computer is offline. */
export const OFFLINE_MESSAGE = "Can't reach the internet. Check your connection and press “Dig!” again.";

/** A server error (5xx) or a server that doesn't answer in time. */
export function serverDownMessage(name: string): string {
  return `${name} isn't answering right now. Try again in a minute.`;
}

/** A download that stopped sending data. */
export function stalledMessage(name: string): string {
  return `${name} stopped sending the file. Try again in a minute.`;
}

/** Too many requests (429). */
export function rateLimitMessage(name: string): string {
  return `${name} is busy. Wait a minute and try again.`;
}

/** A key, token or login that the source refused (401, 403). */
export function refusedMessage(name: string, what: "key" | "token" | "login"): string {
  return `${name} refused the ${what}. Check it in Settings.`;
}

/** An HTTP error while searching `name`, which needs `what` (a key, token or login), or nothing. */
export function searchErrorMessage(name: string, status: number, what?: "key" | "token" | "login"): string {
  if (what && (status === 401 || status === 403)) return refusedMessage(name, what);
  if (status === 429) return rateLimitMessage(name);
  if (status >= 500) return serverDownMessage(name);
  return `${name} gave an error (HTTP ${status}). Try again in a minute.`;
}

/** An HTTP error while downloading a record's file from `name`. */
export function downloadErrorMessage(name: string, status: number): string {
  if (status === 401 || status === 403) return `${name} won't let Crate Dig download this file. Dig another record.`;
  if (status === 404 || status === 410) return `${name} doesn't have this file any more. Dig another record.`;
  if (status === 429) return rateLimitMessage(name);
  if (status >= 500) return serverDownMessage(name);
  return `${name} gave an error (HTTP ${status}). Try again in a minute.`;
}
