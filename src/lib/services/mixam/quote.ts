/*
  A magazine as Print Pricing describes it (Spec), the address that names
  one, and what Mixam is asked and answers for each.

  Mixam prices one quantity and one page count per request
  (POST https://mixam.com/api/offer, what its own quote page sends), so a
  curve is a request per point. The browser asks them (./read), as Mixam's
  own page does: Mixam answers any origin, and turns away requests from
  Cloudflare's servers.

  The body was checked against Mixam's page on 2026-12-05: Digest, 100
  copies, 8 pages of 80lb satin, stapled, is $97.50 with no cover and
  $140.50 with Mixam's default cover (80lb satin, gloss laminated), as the
  page itself shows. ./quote.test holds both bodies.
*/

import type { Binding, Catalog, Paper, PageRange } from "./catalog";
import { BINDINGS } from "./catalog";

export const OFFER_URL = "https://mixam.com/api/offer";

/** where every quote is shipped: College Park, where the club picks up */
const POSTCODE = "20740";

export type Colours = "PROCESS" | "GRAYSCALE";
export type Orientation = "PORTRAIT" | "LANDSCAPE";

/** a magazine, less how many and how many pages: what a curve holds still */
export type Spec = {
  size: string;
  orientation: Orientation;
  colours: Colours;
  paper: number;
  weight: number;
  binding: Binding;
  cover: {
    paper: number;
    weight: number;
    colours: Colours;
    /** the inside of the cover printed too */
    inside: boolean;
    finish: string;
  } | null;
};

/** one place on a curve: how many copies, of how many interior pages */
export type Point = { copies: number; pages: number };

/** the most points one ask may hold, each a request to Mixam (ADR 0012's
    budget: 50 subrequests and 50 cache calls a request, the gate's one
    included) */
export const MOST_POINTS = 24;

/* ---- the address ------------------------------------------------------- */

/* a Map, not an object: `constructor` is a key of every object */
const KEYS = new Map<string, RegExp>([
  ["size", /^[A-Z0-9_]{1,32}$/],
  ["orientation", /^(PORTRAIT|LANDSCAPE)$/],
  ["colours", /^(PROCESS|GRAYSCALE)$/],
  ["paper", /^\d{1,5}\.\d{1,5}$/],
  ["binding", new RegExp(`^(${BINDINGS.join("|")})$`)],
  ["cover", /^\d{1,5}\.\d{1,5}$/],
  ["coverColours", /^(PROCESS|GRAYSCALE)$/],
  ["inside", /^(yes|no)$/],
  ["finish", /^[A-Z_]{1,32}$/],
  ["copies", /^\d{1,6}(,\d{1,6}){0,63}$/],
  ["pages", /^\d{1,4}(,\d{1,4}){0,63}$/],
]);

/** the query that asks for `spec` at every one of `copies` × `pages` */
export function quotesQuery(
  spec: Spec,
  copies: number[],
  pages: number[],
): string {
  const params = new URLSearchParams({
    size: spec.size,
    orientation: spec.orientation,
    colours: spec.colours,
    paper: `${spec.paper}.${spec.weight}`,
    binding: spec.binding,
  });
  if (spec.cover) {
    params.set("cover", `${spec.cover.paper}.${spec.cover.weight}`);
    params.set("coverColours", spec.cover.colours);
    params.set("inside", spec.cover.inside ? "yes" : "no");
    params.set("finish", spec.cover.finish);
  }
  params.set("copies", copies.join(","));
  params.set("pages", pages.join(","));
  return params.toString();
}

const pair = (value: string) =>
  value.split(".").map(Number) as [number, number];

/**
 * the magazine and points a quotes query asks for, or what is wrong with it.
 * Everything is checked against `catalog`, so the Worker sends Mixam nothing
 * its own page could not
 */
export function readQuotesQuery(
  params: URLSearchParams,
  catalog: Catalog,
): { spec: Spec; points: Point[] } | { problem: string } {
  for (const [key, value] of params)
    if (!KEYS.get(key)?.test(value))
      return { problem: `not a query HareWare passes: ${key}` };
  const get = (key: string) => params.get(key);
  for (const key of [
    "size",
    "orientation",
    "colours",
    "paper",
    "binding",
    "copies",
    "pages",
  ])
    if (!get(key)) return { problem: `missing ${key}` };

  const [paper, weight] = pair(get("paper")!);
  const cover = get("cover");
  let coverSpec: Spec["cover"] = null;
  if (cover) {
    const [coverPaper, coverWeight] = pair(cover);
    coverSpec = {
      paper: coverPaper,
      weight: coverWeight,
      colours: (get("coverColours") ?? "PROCESS") as Colours,
      inside: get("inside") !== "no",
      finish: get("finish") ?? "NONE",
    };
  }
  const spec: Spec = {
    size: get("size")!,
    orientation: get("orientation") as Orientation,
    colours: get("colours") as Colours,
    paper,
    weight,
    binding: get("binding") as Binding,
    cover: coverSpec,
  };
  const copies = get("copies")!.split(",").map(Number);
  const pages = get("pages")!.split(",").map(Number);
  if (copies.length * pages.length > MOST_POINTS)
    return { problem: `at most ${MOST_POINTS} prices at once` };

  const points = copies.flatMap((c) =>
    pages.map((p) => ({ copies: c, pages: p })),
  );
  for (const point of [{ copies: copies[0]!, pages: pages[0]! }, ...points]) {
    const problem = problemWith(spec, point, catalog);
    if (problem) return { problem };
  }
  return { spec, points };
}

/* ---- what Mixam can print ---------------------------------------------- */

const weightOf = (papers: Paper[], paper: number, weight: number) =>
  papers.find((p) => p.id === paper)?.weights.find((w) => w.id === weight);

/** the interior pages `spec`'s paper and binding take, or null if none */
export function pageRange(spec: Spec, catalog: Catalog): PageRange | null {
  return (
    weightOf(catalog.papers, spec.paper, spec.weight)?.pages[spec.binding] ??
    null
  );
}

/** why Mixam would not quote `spec` at `point`, in words, or null */
export function problemWith(
  spec: Spec,
  point: Point,
  catalog: Catalog,
): string | null {
  if (!catalog.sizes.some((s) => s.id === spec.size))
    return "not a size Mixam prints";
  const binding = catalog.bindings.find((b) => b.id === spec.binding);
  if (!binding) return "not a binding Mixam offers";
  if (!weightOf(catalog.papers, spec.paper, spec.weight))
    return "not a paper Mixam offers";
  const range = pageRange(spec, catalog);
  if (!range) return `${binding.label} can't take that paper`;
  const { pages, copies } = point;
  if (
    !Number.isInteger(pages) ||
    pages < range.min ||
    pages > range.max ||
    (pages - range.min) % range.step !== 0
  )
    return `${binding.label} takes ${range.min} to ${range.max} pages, in fours`;
  if (
    !Number.isInteger(copies) ||
    copies < catalog.copies.min ||
    copies > catalog.copies.max
  )
    return `Mixam prints ${catalog.copies.min} to ${catalog.copies.max.toLocaleString("en-US")} copies`;
  if (binding.coverRequired && !spec.cover)
    return `${binding.label} needs a cover`;
  if (spec.cover) {
    const cover = weightOf(
      catalog.coverPapers,
      spec.cover.paper,
      spec.cover.weight,
    );
    if (!cover) return "not a cover paper Mixam offers";
    if (!catalog.finishes.some((f) => f.id === spec.cover!.finish))
      return "not a finish Mixam offers";
    if (spec.cover.finish !== "NONE" && !cover.laminates)
      return "that cover paper can't be laminated";
  }
  return null;
}

/* ---- Mixam's request and answer ---------------------------------------- */

const NO_FOIL = {
  gold: false,
  silver: false,
  copper: false,
  red: false,
  blue: false,
  green: false,
};

/** what Mixam's quote page would send for `spec` at `point` */
export function offerBody(
  spec: Spec,
  point: Point,
  catalog: Catalog,
  requestId: string = crypto.randomUUID(),
) {
  const size = catalog.sizes.find((s) => s.id === spec.size)!;
  const placed = {
    format: size.format,
    standardSize: size.standardSize,
    orientation: spec.orientation,
  };
  const components: object[] = [
    {
      componentType: "BOUND",
      ...placed,
      colours: spec.colours,
      substrate: {
        typeId: spec.paper,
        weightId: spec.weight,
        colourId: 0,
        design: "NONE",
      },
      pages: point.pages,
      lamination: "NONE",
      binding: { type: spec.binding, edge: "LEFT_RIGHT", sewn: false },
      folded: false,
      preDrilledHoles: "NONE",
      samplePackType: "PRODUCTS",
      ribbonColour: "NONE",
    },
  ];
  if (spec.cover)
    components.push({
      componentType: "COVER",
      ...placed,
      colours: spec.cover.colours,
      backColours: spec.cover.inside ? spec.cover.colours : "NONE",
      substrate: {
        typeId: spec.cover.paper,
        weightId: spec.cover.weight,
        colourId: 0,
        design: "NONE",
      },
      lamination: spec.cover.finish,
      backLamination: "NONE",
      folded: false,
      preDrilledHoles: "NONE",
      samplePackType: "PRODUCTS",
      foiling: NO_FOIL,
      backFoiling: NO_FOIL,
    });
  return {
    subProductId: 100007,
    productName: "Magazine",
    freeTest: 0,
    playground: 0,
    postCode: POSTCODE,
    requestId,
    itemSpecification: {
      copies: point.copies,
      product: "BROCHURES",
      components,
      bound: true,
    },
    santaType: "QUOTE",
    designOption: "UPLOAD",
    approximateOffers: false,
  };
}

/** one way Mixam would print it: a press, a price and a ship date */
export type Offer = {
  /** US dollars, shipping to College Park included */
  price: number;
  /** the day it ships, `YYYY-MM-DD` */
  ships: string;
  /** Mixam's `printType`: DIGITAL, or LITHO for an offset press */
  press: string;
};

/** a point's price, or why there is none */
export type Quote = Point & ({ offers: Offer[] } | { problem: string });

type RawOffer = { price?: unknown; date?: unknown; printType?: unknown };

/**
 * Mixam's answer as its offers, cheapest first: none when it has no way to
 * print the magazine. Throws on any other shape, so a change on Mixam's side
 * is a failure rather than a price of zero
 */
export function offersOf(body: unknown): Offer[] {
  const table = (body as { offerTable?: unknown })?.offerTable;
  const currency = (body as { currency?: { currencyCode?: unknown } })?.currency
    ?.currencyCode;
  if (!Array.isArray(table)) throw new Error("Mixam answered without a price");
  if (currency !== "USD")
    throw new Error(`Mixam answered in ${String(currency)}`);
  return table
    .map((raw: RawOffer) => {
      if (
        typeof raw?.price !== "number" ||
        !(raw.price > 0) ||
        typeof raw.date !== "number" ||
        typeof raw.printType !== "string"
      )
        throw new Error("Mixam answered an offer it did not price");
      return {
        price: raw.price,
        ships: new Date(raw.date).toISOString().slice(0, 10),
        press: raw.printType,
      };
    })
    .sort((a, b) => a.price - b.price || a.ships.localeCompare(b.ships));
}
