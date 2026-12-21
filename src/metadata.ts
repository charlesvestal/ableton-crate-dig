/**
 * Tags that say where an imported file came from, written by ffmpeg. Pure.
 *
 * ffmpeg maps these keys onto each format's own tags: RIFF INFO in WAV (INAM, IART, ICRD,
 * IPRD, ICMT, ICOP), ID3 in MP3, iTunes atoms in M4A, Vorbis comments in Ogg and FLAC.
 */

import type { DigRecord } from "./model.js";
import { recordSource, SOURCE_LABELS } from "./sources/combined.js";
import { licenseName } from "./sources/license.js";

/** One line of text: control characters and line breaks become spaces. */
function clean(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The tags for `record`, in order, leaving out empty ones: title, artist, date (the year),
 * album (the label, or the provider), comment (the record's page, "via <provider>" and, for
 * Discogs, the YouTube link) and copyright (the licence name and its URL).
 */
export function recordTags(record: DigRecord): [string, string][] {
  const provider = SOURCE_LABELS[recordSource(record)];
  const comment = [record.pageUrl, `via ${provider}`];
  if (record.source === "discogs" && record.youtubeId) comment.push(`YouTube https://www.youtube.com/watch?v=${record.youtubeId}`);
  const license = (record.license ?? "").trim();
  const licenseUrl = /^https?:\/\//i.test(license);
  const tags: [string, string][] = [
    ["title", record.title],
    ["artist", record.artist],
    ["date", /\b\d{4}\b/.exec(record.year)?.[0] ?? ""],
    ["album", record.label.trim() || provider],
    ["comment", comment.filter((part) => part.trim()).join(" · ")],
    ["copyright", licenseUrl ? `${licenseName(license)} ${license}` : license],
  ];
  return tags.map(([key, value]): [string, string] => [key, clean(value)]).filter(([, value]) => value !== "");
}

/** The tags as ffmpeg arguments: "-metadata", "key=value" for each. Passed as an array, so nothing needs escaping. */
export function metadataArgs(record: DigRecord): string[] {
  return recordTags(record).flatMap(([key, value]) => ["-metadata", `${key}=${value}`]);
}
