import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { catalogOf } from "./catalog";
import { inventedProduct } from "./invented-product";
import type { Spec } from "./quote";
import { forgetKept, readCatalog, readQuote } from "./read";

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

/* a browser's storage, for the answers read keeps */
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  forgetKept();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
});

test("asks Mixam a few points at a time", async () => {
  let open = 0;
  let most = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      most = Math.max(most, ++open);
      /* longer than the gap between asks, so they'd pile up if let */
      await new Promise((r) => setTimeout(r, 400));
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
  expect(most).toBe(3);
});

test("keeps an answer for the hour, so asking again asks Mixam nothing", async () => {
  const fetch = vi.fn(async () => Response.json(OFFER));
  vi.stubGlobal("fetch", fetch);
  const point = { copies: 500, pages: 28 };
  const first = await readQuote(spec, point, catalog);
  expect(await readQuote(spec, point, catalog)).toEqual(first);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a point no one wants any more is never asked", async () => {
  const fetch = vi.fn(async () => {
    await new Promise((r) => setTimeout(r, 20));
    return Response.json(OFFER);
  });
  vi.stubGlobal("fetch", fetch);
  /* three take every place; the fourth waits in line, then is given up */
  const busy = [1, 2, 3].map((copies) =>
    readQuote(spec, { copies, pages: 8 }, catalog),
  );
  const gone = new AbortController();
  const dropped = readQuote(
    spec,
    { copies: 4, pages: 8 },
    catalog,
    gone.signal,
  );
  gone.abort();
  await expect(dropped).rejects.toThrow();
  await Promise.all(busy);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("when Mixam doesn't answer, waits and asks again before giving up", async () => {
  vi.useFakeTimers();
  let calls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls++;
      if (calls === 1) throw new TypeError("NetworkError");
      return Response.json(OFFER);
    }),
  );
  const answer = readQuote(spec, { copies: 700, pages: 8 }, catalog);
  await vi.runAllTimersAsync();
  expect(await answer).toMatchObject({ copies: 700 });
  expect(calls).toBe(2);

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("busy", { status: 503 })),
  );
  const refused = readQuote(spec, { copies: 900, pages: 8 }, catalog);
  const failing = expect(refused).rejects.toThrow("Mixam answered 503");
  await vi.runAllTimersAsync();
  await failing;
});
