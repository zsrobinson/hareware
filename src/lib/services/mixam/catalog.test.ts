import { expect, test } from "vitest";
import { catalogOf } from "./catalog";
import { inventedProduct } from "./invented-product";

test("reads Mixam's options as Print Pricing offers them", () => {
  const catalog = catalogOf(inventedProduct);

  /* Mixam calls the A sizes NONE, told apart by format alone */
  expect(catalog.sizes.map((s) => s.id)).toEqual([
    "IN_5_5_X_8_5",
    "IN_8_5_X_11",
    "A4",
  ]);
  expect(catalog.papers.map((p) => [p.label, p.coated])).toEqual([
    ["Satin", true],
    ["Uncoated", false],
  ]);
  /* white stock only: Mixam prices a colour as another paper */
  expect(catalog.papers[1]!.weights.map((w) => w.id)).toEqual([108]);
  expect(catalog.papers[0]!.weights[1]!.pages.PUR).toEqual({
    min: 16,
    max: 864,
    step: 4,
  });
  expect(catalog.papers[1]!.weights[0]!.pages.PUR).toBeUndefined();
  expect(catalog.bindings.find((b) => b.id === "PUR")!.coverRequired).toBe(
    true,
  );
  expect(catalog.coverPapers.map((p) => p.weights[0]!.laminates)).toEqual([
    true,
    true,
    false,
  ]);
  expect(catalog.start).toEqual({
    size: "IN_5_5_X_8_5",
    paper: 1,
    weight: 8,
    coverPaper: 1,
    coverWeight: 1,
    finish: "GLOSS",
    pages: 8,
    copies: 100,
  });
});

test("says Mixam's options changed rather than offering nothing", () => {
  expect(() => catalogOf({})).toThrow(/changed shape/);
  expect(() => catalogOf({ ...inventedProduct, substrateTypes: [] })).toThrow(
    /no papers/,
  );
});
