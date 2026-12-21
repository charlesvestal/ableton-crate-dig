/** Short names for licence URLs. Pure. */

/**
 * "http://creativecommons.org/licenses/by-sa/4.0/" -> "CC BY-SA 4.0". CC0 and the Public
 * Domain Mark get their names; other URLs, and "", give "Open licence". Plain text is kept.
 */
export function licenseName(license: string): string {
  const text = license.trim();
  if (!/^https?:\/\//i.test(text)) return text || "Open licence";
  const cc = /^https?:\/\/(?:www\.)?creativecommons\.org\/(.*)$/i.exec(text)?.[1].toLowerCase() ?? "";
  if (cc.startsWith("publicdomain/zero/")) return "CC0";
  if (cc.startsWith("publicdomain/mark/")) return "Public Domain Mark";
  if (cc.startsWith("licenses/sampling+/")) return "Sampling+";
  const m = /^licenses\/(by(?:-(?:sa|nc|nd))*)\/(\d+(?:\.\d+)?)\b/.exec(cc);
  if (m) return `CC ${m[1].toUpperCase()} ${m[2]}`;
  return "Open licence";
}
