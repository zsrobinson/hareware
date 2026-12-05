import { expect, test } from "vitest";
import { catalogOf } from "~/lib/services/mixam/catalog";
import { inventedProduct } from "~/lib/services/mixam/invented-product";
import { MOST_POINTS, problemWith } from "~/lib/services/mixam/quote";
import {
  addressOf,
  choiceOf,
  copiesCurve,
  fit,
  pagesCurve,
  startOf,
  type Choice,
} from "./print-state";

const catalog = catalogOf(inventedProduct);
const start = startOf(catalog);

const priced = (choice: Choice) =>
  problemWith(choice.spec, choice, catalog) === null;

test("starts on the Hare's magazine, with a gloss cover and no lamination", () => {
  expect(start).toEqual({
    spec: {
      size: "IN_8_5_X_11",
      orientation: "PORTRAIT",
      colours: "PROCESS",
      paper: 1,
      weight: 8,
      binding: "STAPLED",
      cover: {
        paper: 2,
        weight: 1,
        colours: "PROCESS",
        inside: true,
        finish: "NONE",
      },
    },
    copies: 1500,
    pages: 20,
  });
});

test("moves what a change rules out to the nearest Mixam prints", () => {
  /* past staples' last page, and between page counts */
  expect(fit({ ...start, pages: 300 }, catalog).pages).toBe(100);
  expect(fit({ ...start, pages: 10 }, catalog).pages).toBe(12);

  /* perfect binding needs a cover (Mixam's, laminated, when there was
     none), and more pages than a staple's least */
  const perfect = fit(
    {
      ...start,
      pages: 8,
      spec: { ...start.spec, binding: "PUR", cover: null },
    },
    catalog,
  );
  expect(perfect.spec.cover?.finish).toBe("GLOSS");
  expect(perfect.pages).toBe(16);
  expect(priced(perfect)).toBe(true);

  /* uncoated takes staples only, and keeps 80lb by name */
  const uncoated = fit(
    { ...perfect, spec: { ...perfect.spec, paper: 3 } },
    catalog,
  );
  expect([uncoated.spec.weight, uncoated.spec.binding]).toEqual([
    108,
    "STAPLED",
  ]);
  expect(priced(uncoated)).toBe(true);

  /* an uncoated cover can't be laminated */
  const plainCover = fit(
    {
      ...perfect,
      spec: { ...perfect.spec, cover: { ...perfect.spec.cover!, paper: 3 } },
    },
    catalog,
  );
  expect(plainCover.spec.cover).toMatchObject({ weight: 102, finish: "NONE" });
  expect(priced(plainCover)).toBe(true);

  expect(fit({ ...start, copies: 0 }, catalog).copies).toBe(1);
});

test("an address names a choice, and a bad one names Mixam's start", () => {
  const choice = { ...start, copies: 250, pages: 24 };
  expect(choiceOf(addressOf(choice), catalog)).toEqual(choice);
  expect(choiceOf("?pages=9999", catalog)).toEqual(start);
  expect(choiceOf("", catalog)).toEqual(start);
});

test("each curve fits in one ask and holds the chosen point", () => {
  const choice = fit(
    {
      ...start,
      copies: 333,
      pages: 420,
      spec: { ...start.spec, binding: "COIL" },
    },
    catalog,
  );
  const copies = copiesCurve(choice, catalog, "log");
  const pages = pagesCurve(choice, catalog);
  for (const curve of [copies, pages]) {
    expect(curve.length).toBeLessThanOrEqual(MOST_POINTS);
    expect(curve).toEqual([...curve].sort((a, b) => a - b));
  }
  expect(copies).toContain(333);
  expect(pages).toContain(420);
  expect(pages.at(0)).toBe(4);
  expect(pages.at(-1)).toBe(1100);
  for (const p of pages) expect(priced({ ...choice, pages: p })).toBe(true);
  /* staples' 25 page counts are spaced out too */
  expect(pagesCurve(start, catalog).length).toBeLessThanOrEqual(MOST_POINTS);
});

test("a linear quantity curve spends its points on the runs a magazine is ordered in", () => {
  const curve = copiesCurve(start, catalog, "linear");
  expect(curve.length).toBeLessThanOrEqual(MOST_POINTS);
  expect(curve).toContain(1500);
  expect(curve.at(-1)).toBe(5000);
  /* one to three thousand copies get a third of the points or more */
  const between = curve.filter((n) => n >= 1000 && n <= 3000);
  expect(between.length).toBeGreaterThanOrEqual(curve.length / 3);
  /* a bigger run stretches the curve past it */
  const big = copiesCurve({ ...start, copies: 9000 }, catalog, "linear");
  expect(big.at(-1)).toBeGreaterThan(9000);
  expect(big.length).toBeLessThanOrEqual(MOST_POINTS);
});
