import { afterEach, expect, test, vi } from "vitest";
import { catalogOf } from "./catalog";
import { inventedProduct } from "./invented-product";
import type { Spec } from "./quote";
import { readCatalog, readQuote } from "./read";

const catalog = catalogOf(inventedProduct);
const spec: Spec = {
  size: "IN_5_5_X_8_5",
  orientation: "PORTRAIT",
  colours: "PROCESS",
  paper: 1,
  weight: 8,
  binding: "STAPLED",
  cover: null,
};
const OFFER = {
  currency: { currencyCode: "USD" },
  offerTable: [
    {
      price: 97.5,
      date: Date.parse("2026-12-14T06:00:00Z"),
      printType: "DIGITAL",
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

test("reads Mixam's options, sending it nothing of the asker's", async () => {
  const fetch = vi.fn(async () => Response.json(inventedProduct));
  vi.stubGlobal("fetch", fetch);

  expect((await readCatalog()).sizes).toHaveLength(3);
  expect(fetch).toHaveBeenCalledWith(
    "https://mixam.com/api/products/1/100007?santaType=QUOTE",
    expect.objectContaining({ credentials: "omit" }),
  );
});

test("a magazine Mixam won't print says so; Mixam not answering throws", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 400 })),
  );
  expect(await readQuote(spec, { copies: 100, pages: 8 }, catalog)).toEqual({
    copies: 100,
    pages: 8,
    problem: "Mixam won't print this",
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("busy", { status: 503 })),
  );
  await expect(
    readQuote(spec, { copies: 100, pages: 8 }, catalog),
  ).rejects.toThrow("Mixam answered 503");
});

test("asks Mixam a few points at a time", async () => {
  let open = 0;
  let most = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return Response.json(OFFER);
    }),
  );

  const quotes = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      readQuote(spec, { copies: i + 1, pages: 8 }, catalog),
    ),
  );
  expect(quotes.map((q) => q.copies)).toEqual(
    [...Array(12).keys()].map((i) => i + 1),
  );
  expect(quotes[0]).toMatchObject({
    offers: [{ price: 97.5, ships: "2026-12-14", press: "DIGITAL" }],
  });
  expect(most).toBe(4);
});
