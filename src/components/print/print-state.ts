/*
  What Print Pricing has chosen, kept to a magazine Mixam would price: a
  change to one option moves the others it rules out (a paper a binding
  can't take, a page count past a binding's last) to the nearest that fits,
  as Mixam's own page does. Also the two curves it asks for.
*/

import type { Catalog, Paper } from "~/lib/services/mixam/catalog";
import {
  pageRange,
  quotesQuery,
  readQuotesQuery,
  type Spec,
} from "~/lib/services/mixam/quote";

export type Choice = { spec: Spec; copies: number; pages: number };

/*
  The magazine the page starts on, as the Hare prints it: 1,500 Letter
  copies of 20 pages on Mixam's starting paper (80lb Text satin), stapled,
  with an 80lb Cover gloss cover printed inside and out and not laminated.
*/
export const HARE = { size: "IN_8_5_X_11", pages: 20, copies: 1500 };

/** The Hare's magazine, with its cover, in whatever of it Mixam prints */
export function startOf(catalog: Catalog): Choice {
  const { start } = catalog;
  const size = catalog.sizes.some((s) => s.id === HARE.size)
    ? HARE.size
    : start.size;
  const spec: Spec = {
    size,
    orientation: "PORTRAIT",
    colours: "PROCESS",
    paper: start.paper,
    weight: start.weight,
    binding: catalog.bindings[0]!.id,
    cover: null,
  };
  spec.cover = { ...startCover(catalog, spec)!, finish: "NONE" };
  const gloss = catalog.coverPapers.find((p) => /gloss/i.test(p.label));
  const weight =
    gloss?.weights.find((w) => w.label === "80lb Cover") ?? gloss?.weights[0];
  if (gloss && weight)
    spec.cover = { ...spec.cover, paper: gloss.id, weight: weight.id };
  return fit({ spec, copies: HARE.copies, pages: HARE.pages }, catalog);
}

/** the cover Mixam adds when its box is ticked */
export function startCover(catalog: Catalog, spec: Spec): Spec["cover"] {
  return {
    paper: catalog.start.coverPaper,
    weight: catalog.start.coverWeight,
    colours: spec.colours,
    inside: true,
    finish: catalog.start.finish,
  };
}

/* the paper asked for, and its weight, or the nearest: the same weight by
   name on another paper (Satin's 80lb Text is Uncoated's too) */
function fitPaper(
  papers: Paper[],
  paperId: number,
  weightId: number,
  fallback: { paper: number; weight: number },
) {
  const was = papers
    .flatMap((p) => p.weights)
    .find((w) => w.id === weightId)?.label;
  const paper =
    papers.find((p) => p.id === paperId) ??
    papers.find((p) => p.id === fallback.paper) ??
    papers[0]!;
  const weight =
    paper.weights.find((w) => w.id === weightId) ??
    paper.weights.find((w) => w.label === was) ??
    paper.weights.find((w) => w.id === fallback.weight) ??
    paper.weights[0]!;
  return { paper: paper.id, weight: weight.id, laminates: weight.laminates };
}

/** `choice`, with whatever Mixam wouldn't print moved to the nearest it would */
export function fit(choice: Choice, catalog: Catalog): Choice {
  const { start } = catalog;
  const spec = { ...choice.spec };
  if (!catalog.sizes.some((s) => s.id === spec.size)) spec.size = start.size;

  const paper = fitPaper(catalog.papers, spec.paper, spec.weight, start);
  spec.paper = paper.paper;
  spec.weight = paper.weight;

  if (!pageRange(spec, catalog))
    spec.binding =
      catalog.bindings.find((b) =>
        pageRange({ ...spec, binding: b.id }, catalog),
      )?.id ?? spec.binding;
  const range = pageRange(spec, catalog)!;
  const pages = Math.min(
    range.max,
    Math.max(
      range.min,
      range.min +
        Math.round((choice.pages - range.min) / range.step) * range.step,
    ),
  );

  const binding = catalog.bindings.find((b) => b.id === spec.binding)!;
  if (binding.coverRequired && !spec.cover)
    spec.cover = startCover(catalog, spec);
  if (spec.cover) {
    const cover = fitPaper(
      catalog.coverPapers,
      spec.cover.paper,
      spec.cover.weight,
      { paper: start.coverPaper, weight: start.coverWeight },
    );
    const finish =
      cover.laminates &&
      catalog.finishes.some((f) => f.id === spec.cover!.finish)
        ? spec.cover.finish
        : "NONE";
    spec.cover = {
      ...spec.cover,
      paper: cover.paper,
      weight: cover.weight,
      finish,
    };
  }

  const copies = Number.isFinite(choice.copies)
    ? Math.min(
        catalog.copies.max,
        Math.max(catalog.copies.min, Math.round(choice.copies)),
      )
    : start.copies;
  return { spec, copies, pages };
}

/** the choice an address names, or Mixam's start if it names none Mixam prints */
export function choiceOf(search: string, catalog: Catalog): Choice {
  const asked = readQuotesQuery(new URLSearchParams(search), catalog);
  if ("problem" in asked || asked.points.length !== 1) return startOf(catalog);
  return { spec: asked.spec, ...asked.points[0]! };
}

/** the address that names `choice` */
export const addressOf = (choice: Choice) =>
  quotesQuery(choice.spec, [choice.copies], [choice.pages]);

/** how the quantity curve spaces copies */
export type Scale = "linear" | "log";

/* on a log scale, the copies the curve prices: close together where
   Mixam's price per copy falls fastest, further apart where it has settled */
const QUANTITIES = [
  10, 25, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000,
  5000, 7500, 10000,
];

/* on a linear scale, twenty evenly spaced steps up to at least 5,000 copies,
   or a quarter past the chosen, so the runs a magazine is ordered in (one to
   three thousand) take up most of the curve */
const STEPS = 20;
const STRIDES = [250, 500, 1000, 2500, 5000, 10000, 25000, 50000];
function evenly(copies: number, max: number): number[] {
  const reach = Math.max(5000, copies * 1.25);
  const stride =
    STRIDES.find((s) => s * STEPS >= reach) ?? STRIDES[STRIDES.length - 1]!;
  return Array.from({ length: STEPS }, (_, i) => (i + 1) * stride).filter(
    (n) => n <= max,
  );
}

/** the quantities to price at `choice`'s page count, its own among them */
export function copiesCurve(
  choice: Choice,
  catalog: Catalog,
  scale: Scale = "log",
): number[] {
  const { min, max } = catalog.copies;
  const steps = scale === "log" ? QUANTITIES : evenly(choice.copies, max);
  return [...new Set([...steps, choice.copies])]
    .filter((n) => n >= min && n <= max)
    .sort((a, b) => a - b);
}

/* how many page counts the pages curve prices: each is a request to Mixam,
   and sixteen draw the line as well as two dozen */
const PAGE_POINTS = 16;

/**
 * the page counts to price at `choice`'s quantity: every one the binding
 * takes, or PAGE_POINTS evenly spaced ones with the chosen and the last
 */
export function pagesCurve(choice: Choice, catalog: Catalog): number[] {
  const range = pageRange(choice.spec, catalog)!;
  const all = Math.floor((range.max - range.min) / range.step) + 1;
  /* room for the chosen and the last, which spacing may miss */
  const stride = Math.ceil(all / (PAGE_POINTS - 2));
  const pages = new Set([choice.pages, range.max]);
  for (let p = range.min; p <= range.max; p += stride * range.step)
    pages.add(p);
  return [...pages].sort((a, b) => a - b);
}
