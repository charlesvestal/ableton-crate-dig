/** Builds the dialog page (src/page/) into one HTML string, for build.ts and the preview script. */

import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLACEHOLDER = "<!--SCRIPT-->";

/** page.html with the bundled page.ts in place of <!--SCRIPT-->. */
export async function buildPageHtml(production: boolean): Promise<string> {
  const result = await esbuild.build({
    entryPoints: [path.join(root, "src/page/page.ts")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2020",
    minify: production,
    legalComments: "none",
    logLevel: "warning",
  });
  const script = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const template = fs.readFileSync(path.join(root, "src/page/page.html"), "utf8");
  if (!template.includes(PLACEHOLDER)) throw new Error(`page.html has no ${PLACEHOLDER}`);
  // A function replacement, so "$" in the script is not read as a pattern.
  return template.replace(PLACEHOLDER, () => `<script>\n${script}</script>`);
}

/** Lets the main bundle `import html from "page-html"`. */
export function pageHtmlPlugin(html: string): esbuild.Plugin {
  return {
    name: "page-html",
    setup(build) {
      build.onResolve({ filter: /^page-html$/ }, (args) => ({ path: args.path, namespace: "page-html" }));
      build.onLoad({ filter: /.*/, namespace: "page-html" }, () => ({
        contents: `export default ${JSON.stringify(html)};`,
        loader: "js",
      }));
    },
  };
}
