import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { earlyScript } from "~/lib/early";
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
  vi.restoreAllMocks();
  globalThis.__early = undefined;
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

/* Print Pricing's inline script, run as the page runs it */
function openPage() {
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(earlyScript("mixam"))();
}

test("the options are asked for once, by the page before its JavaScript", async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json(inventedProduct),
  );
  vi.stubGlobal("fetch", fetch);
  openPage();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect((await readCatalog()).sizes).toHaveLength(3);
  expect(fetch).toHaveBeenCalledTimes(1);

  /* and asked for again, it is asked of Mixam, the same way */
  await readCatalog();
  expect(fetch).toHaveBeenCalledTimes(2);
  const [early, again] = fetch.mock.calls.map(([url, init]) => ({
    url,
    ...init,
    signal: init?.signal instanceof AbortSignal,
  }));
  expect(early).toEqual(again);
  expect(early!.signal).toBe(true);
});

test("the page's early request fails in the same words, and trying again asks afresh", async () => {
  const limits: number[] = [];
  let late = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push(ms);
    late = new AbortController();
    return late.signal;
  });
  const never = (_url: string, init?: RequestInit) =>
    new Promise<Response>((_, fail) =>
      init!.signal!.addEventListener("abort", () =>
        fail(new DOMException("signal timed out", "TimeoutError")),
      ),
    );
  for (const [answer, says] of [
    [() => Promise.reject(new TypeError("Failed to fetch")), "didn't answer"],
    [async () => new Response("busy", { status: 503 }), "answered 503"],
    [never, "didn't answer"],
  ] as const) {
    const fetch = vi.fn<typeof never>(answer);
    vi.stubGlobal("fetch", fetch);
    openPage();
    const read = readCatalog();
    const fails = expect(read).rejects.toThrow(says);
    late.abort();
    await fails;
    expect(fetch).toHaveBeenCalledTimes(1);

    fetch.mockImplementation(async () => Response.json(inventedProduct));
    expect((await readCatalog()).sizes).toHaveLength(3);
    expect(fetch).toHaveBeenCalledTimes(2);
  }
  expect(new Set(limits)).toEqual(new Set([15_000]));
});

test("a browser that cannot limit the early request leaves it to the page", async () => {
  const fetch = vi.fn(async () => Response.json(inventedProduct));
  vi.stubGlobal("fetch", fetch);
  vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => {
    throw new TypeError("AbortSignal.timeout is not a function");
  });
  openPage();
  expect(fetch).not.toHaveBeenCalled();
  expect((await readCatalog()).sizes).toHaveLength(3);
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

/* the page's opening: the price first, then the points of its curves. Each
   point's answer, or failure, and when it came */
async function askThirty(answers: (seconds: number) => boolean) {
  vi.useFakeTimers();
  /* the line and its rests are the module's, so each run gets its own */
  vi.resetModules();
  const fresh = await import("./read");
  const began = Date.now();
  const seconds = () => (Date.now() - began) / 1000;
  const asked: number[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      asked.push(seconds());
      if (!answers(seconds())) throw new TypeError("Failed to fetch");
      return Response.json(OFFER);
    }),
  );
  const points = Array.from({ length: 30 }, (_, i) =>
    fresh.readQuote(spec, { copies: i + 1, pages: 8 }, catalog).then(
      () => ({ ok: true, at: seconds() }),
      () => ({ ok: false, at: seconds() }),
    ),
  );
  await vi.runAllTimersAsync();
  /* what the page's Try again does, for the price */
  const askAgain = async () => {
    const pressed = seconds();
    const again = fresh
      .readQuote(spec, { copies: 1, pages: 8 }, catalog)
      .catch(() => undefined)
      .then(() => seconds() - pressed);
    await vi.runAllTimersAsync();
    return again;
  };
  return { asked, points: await Promise.all(points), askAgain };
}

test("when Mixam is down, every point says so within seconds", async () => {
  const { asked, points, askAgain } = await askThirty(() => false);
  expect(points.every(({ ok }) => !ok)).toBe(true);
  expect(Math.max(...points.map(({ at }) => at))).toBeLessThan(10);
  expect(asked.length).toBeLessThan(12);
  /* and again, however often it is pressed */
  for (let press = 0; press < 3; press++)
    expect(await askAgain()).toBeLessThan(13);
});

test("after a short refusal the price still comes first, asked no faster", async () => {
  const { asked, points } = await askThirty((s) => s > 1);
  expect(points.every(({ ok }) => ok)).toBe(true);
  expect(points[0]!.at).toBeLessThan(2);
  expect(Math.max(...points.map(({ at }) => at))).toBeLessThan(8);
  /* nothing in the rest, and never two within the gap */
  expect(asked.filter((s) => s > 0.4 && s < 1.5)).toEqual([]);
  asked
    .slice(1)
    .forEach((s, i) => expect(s - asked[i]!).toBeGreaterThan(0.149));
});

test("a refusal partway through a curve is waited out, not given up on", async () => {
  const { points } = await askThirty((s) => s < 2 || s > 9);
  expect(points.filter(({ ok }) => !ok).length).toBeLessThanOrEqual(3);
});
