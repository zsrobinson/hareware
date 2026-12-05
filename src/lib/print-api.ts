/*
  /api/print/: Mixam's magazine options and prices for Print Pricing,
  answered in src/worker.ts ahead of Astro (ADR 0012), behind the gate so
  HareWare relays Mixam to nobody but the board.

    /api/print/catalog   what Mixam offers (~/lib/services/mixam/catalog)
    /api/print/quotes?…  a price per point (~/lib/services/mixam/quote)

  Mixam answers a price in about 200 ms and a request prices one point, so a
  curve of 20 is 20 requests. Both answers are kept in the Worker's cache for
  CACHE_SECONDS: a second look, or someone else asking for the same magazine,
  costs Mixam nothing. A request uses at most MOST_POINTS + 1 subrequests and
  four cache calls besides the gate's one Discord lookup, inside the free
  plan's 50 of each, and its CPU is reading two dozen small JSON answers.
*/

import { refusal } from "./admin-api";
import { adminAccess } from "./admin";
import { catalogOf, PRODUCT_URL, type Catalog } from "./services/mixam/catalog";
import {
  OFFER_URL,
  offerBody,
  offersOf,
  readQuotesQuery,
  type Quote,
} from "./services/mixam/quote";

export const PRINT_THROUGH = "/api/print/";

/* Mixam changes prices and papers now and then, not by the hour */
const CACHE_SECONDS = 6 * 60 * 60;
const CACHE = "mixam";
/* the cache's own keys: never fetched, only matched */
const CATALOG_KEY = "https://mixam.hareware.cache/catalog";
const QUOTES_KEY = "https://mixam.hareware.cache/quotes?";

/* what Mixam is told it is talking to */
const HEADERS = {
  accept: "application/json",
  "user-agent": "HareWare (https://hareware.zsrobinson.com)",
};

const answer = (body: string, status: number) =>
  new Response(body, { status, headers: { "cache-control": "no-store" } });

/* the board's, like everything a gated route answers */
const json = (value: unknown) =>
  Response.json(value, {
    headers: {
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });

async function kept<T>(key: string): Promise<T | null> {
  const hit = await (await caches.open(CACHE)).match(key);
  return hit ? ((await hit.json()) as T) : null;
}

async function keep(key: string, value: unknown) {
  await (
    await caches.open(CACHE)
  ).put(
    key,
    Response.json(value, {
      headers: { "cache-control": `max-age=${CACHE_SECONDS}` },
    }),
  );
}

/** Mixam's options, from the cache or Mixam; throws, in words, if neither */
async function catalog(): Promise<Catalog> {
  const hit = await kept<Catalog>(CATALOG_KEY);
  if (hit) return hit;
  const response = await fetch(PRODUCT_URL, {
    headers: HEADERS,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Mixam's options answered ${response.status}`);
  }
  const read = catalogOf(await response.json());
  await keep(CATALOG_KEY, read);
  return read;
}

/** a point's price, or why there is none; `retry` when asking again might help */
async function quote(
  ...args: Parameters<typeof offerBody>
): Promise<{ quote: Quote; retry: boolean }> {
  const [, point] = args;
  try {
    const response = await fetch(OFFER_URL, {
      method: "POST",
      headers: { ...HEADERS, "content-type": "application/json" },
      body: JSON.stringify(offerBody(...args)),
      signal: AbortSignal.timeout(10_000),
    });
    /* Mixam's answer to a magazine it won't print: no body at all */
    if (response.status === 400) {
      await response.body?.cancel();
      return {
        quote: { ...point, problem: "Mixam won't print this" },
        retry: false,
      };
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`answered ${response.status}`);
    }
    return {
      quote: { ...point, offers: offersOf(await response.json()) },
      retry: false,
    };
  } catch (error) {
    console.error("[print] Mixam's price", point, error);
    return { quote: { ...point, problem: "Mixam didn't answer" }, retry: true };
  }
}

export async function answerPrint(request: Request): Promise<Response> {
  const access = await adminAccess(request);
  if (!access.allowed) return refusal(access.denial, access.who?.profile);

  const url = new URL(request.url);
  const route = url.pathname.slice(PRINT_THROUGH.length);
  if (route !== "catalog" && route !== "quotes")
    return answer("not something Print Pricing reads", 404);

  let options: Catalog;
  try {
    options = await catalog();
  } catch (error) {
    console.error("[print] Mixam's options", error);
    return answer("Mixam's magazine options couldn't be read", 502);
  }
  if (route === "catalog") return json(options);

  const asked = readQuotesQuery(url.searchParams, options);
  if ("problem" in asked) return answer(asked.problem, 400);

  /* the query is checked, so it is the key as it is */
  const key = `${QUOTES_KEY}${url.searchParams}`;
  const hit = await kept<Quote[]>(key);
  if (hit) return json(hit);

  const priced = await Promise.all(
    asked.points.map((point) => quote(asked.spec, point, options)),
  );
  const quotes = priced.map((p) => p.quote);
  if (priced.every((p) => p.retry))
    return answer("Mixam didn't answer just now", 502);
  /* a point Mixam didn't answer is asked again next time */
  if (!priced.some((p) => p.retry)) await keep(key, quotes);
  return json(quotes);
}
