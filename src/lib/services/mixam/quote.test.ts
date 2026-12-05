import { expect, test } from "vitest";
import { catalogOf } from "./catalog";
import { inventedProduct } from "./invented-product";
import {
  MOST_POINTS,
  offerBody,
  offersOf,
  quotesQuery,
  readQuotesQuery,
  type Spec,
} from "./quote";

const catalog = catalogOf(inventedProduct);

const plain: Spec = {
  size: "IN_5_5_X_8_5",
  orientation: "PORTRAIT",
  colours: "PROCESS",
  paper: 1,
  weight: 8,
  binding: "STAPLED",
  cover: null,
};
const covered: Spec = {
  ...plain,
  cover: {
    paper: 1,
    weight: 1,
    colours: "PROCESS",
    inside: true,
    finish: "GLOSS",
  },
};

/* the two bodies Mixam priced as its own page did on 2026-12-05: $97.50
   and $140.50 for 100 copies of 8 pages */
test("asks Mixam what its own page asks", () => {
  const body = offerBody(covered, { copies: 100, pages: 8 }, catalog, "id");
  expect(body).toEqual({
    subProductId: 100007,
    productName: "Magazine",
    freeTest: 0,
    playground: 0,
    postCode: "20740",
    requestId: "id",
    itemSpecification: {
      copies: 100,
      product: "BROCHURES",
      bound: true,
      components: [
        {
          componentType: "BOUND",
          format: 5,
          standardSize: "IN_5_5_X_8_5",
          orientation: "PORTRAIT",
          colours: "PROCESS",
          substrate: { typeId: 1, weightId: 8, colourId: 0, design: "NONE" },
          pages: 8,
          lamination: "NONE",
          binding: { type: "STAPLED", edge: "LEFT_RIGHT", sewn: false },
          folded: false,
          preDrilledHoles: "NONE",
          samplePackType: "PRODUCTS",
          ribbonColour: "NONE",
        },
        {
          componentType: "COVER",
          format: 5,
          standardSize: "IN_5_5_X_8_5",
          orientation: "PORTRAIT",
          colours: "PROCESS",
          backColours: "PROCESS",
          substrate: { typeId: 1, weightId: 1, colourId: 0, design: "NONE" },
          lamination: "GLOSS",
          backLamination: "NONE",
          folded: false,
          preDrilledHoles: "NONE",
          samplePackType: "PRODUCTS",
          foiling: expect.objectContaining({ gold: false }),
          backFoiling: expect.objectContaining({ gold: false }),
        },
      ],
    },
    santaType: "QUOTE",
    designOption: "UPLOAD",
    approximateOffers: false,
  });
  expect(
    offerBody(plain, { copies: 100, pages: 8 }, catalog).itemSpecification
      .components,
  ).toHaveLength(1);
});

test("a blank inside cover is Mixam's NONE on the cover's back", () => {
  const blank = { ...covered, cover: { ...covered.cover!, inside: false } };
  const [, cover] = offerBody(blank, { copies: 1, pages: 8 }, catalog)
    .itemSpecification.components as { backColours: string }[];
  expect(cover!.backColours).toBe("NONE");
});

test("an A size is asked for as Mixam names it", () => {
  const [bound] = offerBody(
    { ...plain, size: "A4" },
    { copies: 1, pages: 8 },
    catalog,
  ).itemSpecification.components as { standardSize: string; format: number }[];
  expect([bound!.standardSize, bound!.format]).toEqual(["NONE", 4]);
});

test("reads back the magazine and points its query asks for", () => {
  const query = quotesQuery(covered, [10, 100], [8]);
  expect(readQuotesQuery(new URLSearchParams(query), catalog)).toEqual({
    spec: covered,
    points: [
      { copies: 10, pages: 8 },
      { copies: 100, pages: 8 },
    ],
  });
});

test("refuses a query Mixam's page could not send", () => {
  const read = (spec: Spec, copies = [100], pages = [8]) =>
    readQuotesQuery(
      new URLSearchParams(quotesQuery(spec, copies, pages)),
      catalog,
    );
  const problem = (asked: ReturnType<typeof read>) =>
    "problem" in asked ? asked.problem : null;

  expect(problem(read(plain, [100], [102]))).toMatch(/4 to 100 pages/);
  expect(problem(read(plain, [100], [10]))).toMatch(/in fours/);
  expect(problem(read(plain, [0]))).toMatch(/copies/);
  expect(problem(read({ ...plain, binding: "PUR" }, [100], [16]))).toMatch(
    /needs a cover/,
  );
  /* uncoated takes staples only */
  expect(
    problem(read({ ...plain, paper: 3, weight: 108, binding: "COIL" })),
  ).toMatch(/can't take that paper/);
  expect(
    problem(
      read({ ...covered, cover: { ...covered.cover!, paper: 3, weight: 102 } }),
    ),
  ).toMatch(/can't be laminated/);
  expect(problem(read({ ...plain, size: "IN_1_X_1" }))).toMatch(/size/);
  expect(
    problem(
      read(
        plain,
        Array.from({ length: MOST_POINTS + 1 }, (_, i) => i + 1),
      ),
    ),
  ).toMatch(/at most/);

  const extra = new URLSearchParams(quotesQuery(plain, [1], [8]));
  extra.set("postCode", "90210");
  expect(readQuotesQuery(extra, catalog)).toEqual({
    problem: "not a query HareWare passes: postCode",
  });
  /* `constructor` is a key of every object, not of the allow-list */
  const sneaky = new URLSearchParams(quotesQuery(plain, [1], [8]));
  sneaky.set("constructor", "x");
  expect("problem" in readQuotesQuery(sneaky, catalog)).toBe(true);
});

test("reads Mixam's offers cheapest first, with the day each ships", () => {
  const offers = offersOf({
    currency: { currencyCode: "USD" },
    offerTable: [
      {
        price: 106,
        date: Date.parse("2026-12-10T06:00:00Z"),
        printType: "DIGITAL",
      },
      {
        price: 97.5,
        date: Date.parse("2026-12-14T06:00:00Z"),
        printType: "DIGITAL",
      },
    ],
  });
  expect(offers).toEqual([
    { price: 97.5, ships: "2026-12-14", press: "DIGITAL" },
    { price: 106, ships: "2026-12-10", press: "DIGITAL" },
  ]);
});

test("a price it cannot read is a failure, never a price", () => {
  const usd = { currency: { currencyCode: "USD" } };
  /* what Mixam answers for 100 stapled pages: no offer, rather than a 400 */
  expect(offersOf({ ...usd, offerTable: [] })).toEqual([]);
  expect(() => offersOf({ ...usd })).toThrow();
  expect(() =>
    offersOf({
      ...usd,
      offerTable: [{ price: null, date: 0, printType: "DIGITAL" }],
    }),
  ).toThrow();
  expect(() =>
    offersOf({
      currency: { currencyCode: "GBP" },
      offerTable: [{ price: 1, date: 0, printType: "DIGITAL" }],
    }),
  ).toThrow(/GBP/);
});
