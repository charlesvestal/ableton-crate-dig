import * as esbuild from "esbuild";
import * as fs from "node:fs";
import { buildPageHtml, pageHtmlPlugin } from "./scripts/page-html.ts";

const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
const production = process.argv.includes("--production");

const pageHtml = await buildPageHtml(production);

await esbuild.build({
  entryPoints: ["src/extension.ts"],
  outfile: manifest.entry,
  bundle: true,
  format: "cjs",
  platform: "node",
  sourcesContent: false,
  logLevel: "info",
  minify: production,
  sourcemap: !production,
  loader: { ".html": "text" },
  plugins: [pageHtmlPlugin(pageHtml)],
});
