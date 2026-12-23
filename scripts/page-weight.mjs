// @ts-check
/*
  How much JavaScript each built page downloads: `node scripts/page-weight.mjs`
  after `astro build`. It fails past a budget, because nothing else notices: a
  chunk group once took React in beside the archive's table library, so every
  public page downloaded the tables too (astro.config.mjs).

  Raise a budget on purpose, for something worth its weight on a phone.
*/

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { brotliCompressSync, constants } from "node:zlib";

const ROOT = path.join(import.meta.dirname, "../dist/client");
/* kilobytes, brotli. The archive's pages draw tables and charts */
const BUDGET = 220;
const BUDGETS = new Map([
  ["articles.html", 295],
  ["people.html", 295],
  ["settings.html", 240],
]);
/* ~/lib/preload-islands lists what each page needs, but for its scripts */
const JAVASCRIPT =
  /(?:rel="modulepreload" href|<script type="module" src)="\/([^"]+\.js)"/g;

/** @type {Map<string, number>} */
const sizes = new Map();
/** @param {string} file */
function kilobytes(file) {
  let size = sizes.get(file);
  if (size === undefined) {
    const params = { [constants.BROTLI_PARAM_QUALITY]: 5 };
    const source = readFileSync(path.join(ROOT, file));
    size = brotliCompressSync(source, { params }).length / 1000;
    sizes.set(file, size);
  }
  return size;
}

let read = 0;
for (const page of readdirSync(ROOT).filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(path.join(ROOT, page), "utf8");
  const files = new Set([...html.matchAll(JAVASCRIPT)].map(([, f]) => f ?? ""));
  if (files.size === 0) continue;
  read++;
  const total = [...files].reduce((sum, file) => sum + kilobytes(file), 0);
  const budget = BUDGETS.get(page) ?? BUDGET;
  const over = total > budget;
  process.stdout.write(
    `${over ? "OVER " : "     "}${page.padEnd(20)}${total.toFixed(0).padStart(4)} KB of ${budget}\n`,
  );
  if (over) process.exitCode = 1;
}
/* a build laid out differently must not pass for a light one */
if (read === 0) throw new Error("no built page names any JavaScript");
