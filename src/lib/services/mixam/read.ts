/*
  Asking Mixam, from the browser. Mixam's quote endpoints answer any origin
  without a key, so Print Pricing asks them as Mixam's own page does, and
  HareWare's Worker is never involved: it costs the free plan nothing, and
  Mixam turns away requests from Cloudflare's servers anyway.

  A curve is a request per point. At most FEW are asked at once, so a curve
  of two dozen reaches Mixam a few at a time rather than all together.
*/

import { catalogOf, PRODUCT_URL, type Catalog } from "./catalog";
import {
  OFFER_URL,
  offerBody,
  offersOf,
  type Point,
  type Quote,
  type Spec,
} from "./quote";

const FEW = 4;
const TIMEOUT_MS = 15_000;

let asking = 0;
const waiting: (() => void)[] = [];

/* `ask`, once fewer than FEW others are being asked */
async function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  if (asking >= FEW) await new Promise<void>((go) => waiting.push(go));
  asking++;
  try {
    return await ask();
  } finally {
    asking--;
    waiting.shift()?.();
  }
}

/** what Mixam offers for a magazine; throws, in words, if it can't be read */
export async function readCatalog(): Promise<Catalog> {
  const response = await fetch(PRODUCT_URL, {
    headers: { accept: "application/json" },
    credentials: "omit",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw new Error("Mixam didn't answer");
  });
  if (!response.ok)
    throw new Error(`Mixam's options answered ${response.status}`);
  return catalogOf(await response.json());
}

/**
 * Mixam's price for one point, or why it has none. Throws only when Mixam
 * didn't answer, which asking again might fix, so a cache keeps no failure.
 */
export function readQuote(
  spec: Spec,
  point: Point,
  catalog: Catalog,
): Promise<Quote> {
  return inTurn(async () => {
    const response = await fetch(OFFER_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      credentials: "omit",
      body: JSON.stringify(offerBody(spec, point, catalog)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw new Error("Mixam didn't answer");
    });
    /* Mixam's answer to a magazine it won't print: no body at all */
    if (response.status === 400)
      return { ...point, problem: "Mixam won't print this" };
    if (!response.ok) throw new Error(`Mixam answered ${response.status}`);
    const offers = offersOf(await response.json());
    /* and to some it will, by its own options: an empty table */
    return offers.length > 0
      ? { ...point, offers }
      : { ...point, problem: "Mixam has no price for this" };
  });
}
