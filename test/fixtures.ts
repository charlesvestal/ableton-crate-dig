import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A fresh copy of a saved API response from test/fixtures/. */
export function fixture(name: string): any {
  return JSON.parse(readFileSync(join(dir, name), "utf8"));
}
