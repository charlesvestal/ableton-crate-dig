/** Builds the dialog page (src/page/) into one HTML string, for build.ts and the preview script. */

import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLACEHOLDER = "<!--SCRIPT-->";
const FONTS_PLACEHOLDER = "/*FONTS*/";

/** The page's fonts (src/page/fonts, Latin only, OFL), as @font-face rules with the files inlined. */
function fontFaces(): string {
  const face = (family: string, file: string, weight: string) => {
    const data = fs.readFileSync(path.join(root, "src/page/fonts", file)).toString("base64");
    return `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weight}; font-display: block; src: url("data:font/woff2;base64,${data}") format("woff2"); }`;
  };
  // The OFL asks for the copyright and licence to go with the fonts: the page carries them in a comment.
  const licences = ["OFL-Inter.txt", "OFL-DM-Serif-Display.txt"]
    .map((file) => fs.readFileSync(path.join(root, "src/page/fonts", file), "utf8").replace(/\*\//g, "* /"))
    .join("\n\n");
  return [`/*\n${licences}\n*/`, face("Inter", "inter-latin-wght.woff2", "100 900"), face("DM Serif Display", "dm-serif-display-latin-400.woff2", "400")].join("\n  ");
}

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
  if (!template.includes(FONTS_PLACEHOLDER)) throw new Error(`page.html has no ${FONTS_PLACEHOLDER}`);
  // Function replacements, so "$" in the script is not read as a pattern.
  return template.replace(FONTS_PLACEHOLDER, () => fontFaces()).replace(PLACEHOLDER, () => `<script>\n${script}</script>`);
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
