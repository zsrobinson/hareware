/*
  What Mixam offers for a magazine, read from the product description its own
  quote page reads (PRODUCT_URL), and cut down to the options Print Pricing
  shows. Mixam publishes no API; this is the same unauthenticated GET its
  website makes, so the options here follow Mixam's own as it changes them,
  and nothing in HareWare lists a paper or a size by hand.

  Left out, since they would need options of their own and the page is about
  how the price moves: custom sizes, foiling, spot UV and bundling.
*/

/** Mixam's magazine, as its quote page asks for it */
export const PRODUCT_URL =
  "https://mixam.com/api/products/1/100007?santaType=QUOTE";

/** how it is asked for, by ./read and by the page before ./read has loaded */
export const PRODUCT_ASK = {
  headers: { accept: "application/json" },
  credentials: "omit",
} as const;

/** how long Mixam is given to answer anything */
export const TIMEOUT_MS = 15_000;

export const BINDINGS = ["STAPLED", "PUR", "WIRO", "COIL"] as const;
export type Binding = (typeof BINDINGS)[number];

/** how many interior pages a binding takes on a paper */
export type PageRange = { min: number; max: number; step: number };

export type Weight = {
  id: number;
  label: string;
  /** a binding the paper cannot take is missing */
  pages: Partial<Record<Binding, PageRange>>;
  laminates: boolean;
};

export type Paper = {
  id: number;
  label: string;
  coated: boolean;
  weights: Weight[];
};

export type Size = {
  /** Mixam's `standardSize`, or `A4`, `A5`, `A6`, which Mixam calls `NONE` */
  id: string;
  label: string;
  /** Mixam's `format`, which its quote asks for beside the size */
  format: number;
  standardSize: string;
};

export type Catalog = {
  sizes: Size[];
  papers: Paper[];
  coverPapers: Paper[];
  bindings: { id: Binding; label: string; coverRequired: boolean }[];
  /** a cover's finish, in Mixam's order */
  finishes: { id: string; label: string }[];
  copies: { min: number; max: number };
  /** what Mixam's page starts on */
  start: {
    size: string;
    paper: number;
    weight: number;
    coverPaper: number;
    coverWeight: number;
    finish: string;
    pages: number;
    copies: number;
  };
};

/* ---- Mixam's description, as far as it is read ------------------------- */

type RawWeight = {
  id: number;
  label: string;
  santaDefault?: boolean;
  supportsLamination?: boolean;
  pageCounts?: {
    bindingType: string;
    min: number;
    max: number;
    increment: number;
  }[];
};
type RawPaper = {
  id: number;
  label: string;
  substrateGroup: string;
  santaDefault?: boolean;
  allowLamination?: boolean;
  substrateColours: { colour: string; weights: RawWeight[] }[];
};
type RawProduct = {
  standardSizes: {
    standardSize: string;
    format: number;
    name: string;
    santaDefault?: boolean;
  }[];
  substrateTypes: RawPaper[];
  coverSubstrateTypes: RawPaper[];
  boundMetadata: {
    bindingTypeOptions: {
      bindingType: string;
      label: string;
      separateCover: string;
    }[];
  };
  laminationMetadata: {
    coverOptions: {
      lamination: string;
      label: string;
      santaDefault?: boolean;
    }[];
  };
  copiesMetadata: { minimumValue: number; maximumValue: number };
  initialSpecification: {
    copies: number;
    components: {
      componentType: string;
      standardSize: string;
      format: number;
      pages?: number;
      substrate: { typeId: number; weightId: number };
    }[];
  };
};

const isBinding = (value: string): value is Binding =>
  (BINDINGS as readonly string[]).includes(value);

const sizeId = (standardSize: string, format: number) =>
  standardSize === "NONE" ? `A${format}` : standardSize;

/* White only: Mixam lists coloured stock as its own colour of a paper, and
   prices it as a different paper */
function papersOf(raw: RawPaper[], cover: boolean): Paper[] {
  return raw.flatMap((paper) => {
    const white = paper.substrateColours.find((c) => c.colour === "NONE");
    if (!white || white.weights.length === 0) return [];
    return [
      {
        id: paper.id,
        label: paper.label,
        coated: paper.substrateGroup === "COATED",
        weights: white.weights.map((weight) => ({
          id: weight.id,
          label: weight.label,
          pages: cover
            ? {}
            : Object.fromEntries(
                (weight.pageCounts ?? [])
                  .filter((range) => isBinding(range.bindingType))
                  .map((range) => [
                    range.bindingType,
                    {
                      min: range.min,
                      max: range.max,
                      step: range.increment,
                    },
                  ]),
              ),
          laminates: Boolean(
            paper.allowLamination && weight.supportsLamination,
          ),
        })),
      },
    ];
  });
}

/**
 * Mixam's product description as the options Print Pricing offers. Throws if
 * the description has lost anything the page needs, so a change on Mixam's
 * side reads as one rather than as a page with no papers
 */
export function catalogOf(body: unknown): Catalog {
  const raw = body as RawProduct;
  try {
    const sizes = raw.standardSizes.map((size) => ({
      id: sizeId(size.standardSize, size.format),
      label: size.name,
      format: size.format,
      standardSize: size.standardSize,
    }));
    const papers = papersOf(raw.substrateTypes, false);
    const coverPapers = papersOf(raw.coverSubstrateTypes, true);
    const bindings = raw.boundMetadata.bindingTypeOptions.flatMap((b) =>
      isBinding(b.bindingType)
        ? [
            {
              id: b.bindingType,
              label: b.label,
              coverRequired: b.separateCover === "REQUIRED",
            },
          ]
        : [],
    );
    const finishes = raw.laminationMetadata.coverOptions.map((o) => ({
      id: o.lamination,
      label: o.label,
    }));
    const interior = raw.initialSpecification.components.find(
      (c) => c.componentType === "BOUND",
    )!;
    const coverPaper =
      raw.coverSubstrateTypes.find((p) => p.santaDefault) ??
      raw.coverSubstrateTypes[0]!;
    const coverWeight =
      coverPaper.substrateColours[0]!.weights.find((w) => w.santaDefault) ??
      coverPaper.substrateColours[0]!.weights[0]!;
    const catalog: Catalog = {
      sizes,
      papers,
      coverPapers,
      bindings,
      finishes,
      copies: {
        min: raw.copiesMetadata.minimumValue,
        max: raw.copiesMetadata.maximumValue,
      },
      start: {
        size: sizeId(interior.standardSize, interior.format),
        paper: interior.substrate.typeId,
        weight: interior.substrate.weightId,
        coverPaper: coverPaper.id,
        coverWeight: coverWeight.id,
        finish:
          raw.laminationMetadata.coverOptions.find((o) => o.santaDefault)
            ?.lamination ?? "NONE",
        pages: interior.pages ?? 8,
        copies: raw.initialSpecification.copies,
      },
    };
    const missing = Object.entries({
      sizes,
      papers,
      coverPapers,
      bindings,
      finishes,
    }).find(([, list]) => list.length === 0);
    if (missing) throw new Error(`no ${missing[0]}`);
    if (!finishes.some((f) => f.id === "NONE"))
      throw new Error("no unfinished cover");
    return catalog;
  } catch (error) {
    throw new Error(
      `Mixam's magazine options have changed shape (${error instanceof Error ? error.message : String(error)})`,
      { cause: error },
    );
  }
}
