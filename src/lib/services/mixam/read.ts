/*
  Asking Mixam, from the browser. Mixam's quote endpoints answer any origin
  without a key, so Print Pricing asks them as Mixam's own page does, and
  HareWare's Worker is never involved: it costs the free plan nothing, and
  Mixam turns away requests from Cloudflare's servers anyway.

  A curve is a request per point, and Mixam stops answering a browser that
  asks too much too fast: its refusal carries no CORS headers, so it reaches
  the page only as a failed fetch. So the points are asked gently:

  - at most FEW at once, each at least GAP_MS after the last began;
  - a point no one is waiting for any more (the magazine changed while it
    was queued) is dropped before it is asked;
  - when Mixam doesn't answer, every point waits, BACKOFF_MS doubling, and
    the one that failed keeps its place and is asked again, up to TRIES times
    in all. Points in line that have seen Mixam answer nothing give up with
    it, so the page says so in seconds rather than after the last of them;
  - an answer is kept in the browser for an hour (KEEP_MS), so reloading the
    page, or coming back to a magazine, asks Mixam nothing.
*/

import { takeEarly } from "~/lib/early-requests";
import {
  catalogOf,
  PRODUCT_ASK,
  PRODUCT_URL,
  TIMEOUT_MS,
  type Catalog,
} from "./catalog";
import {
  OFFER_URL,
  offerBody,
  offersOf,
  quotesQuery,
  type Point,
  type Quote,
  type Spec,
} from "./quote";

const FEW = 3;
const GAP_MS = 150;
const TRIES = 3;
const BACKOFF_MS = 1500;
const KEEP_MS = 60 * 60_000;

/* ---- in turn --------------------------------------------------------- */

let asking = 0;
let lastBegan = 0;
/** no one is asked before this: Mixam failed, and is given a moment */
let restUntil = 0;
let rest = BACKOFF_MS;
let lastAnswered = 0;
type Waiting = { since: number; go: () => void; giveUp: (why: Error) => void };
let waiting: Waiting[] = [];

/* why an ask was given up, as an Error */
const abandoned = (signal: AbortSignal): Error =>
  signal.reason instanceof Error
    ? signal.reason
    : new DOMException("No one is waiting for this", "AbortError");

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done, fail) => {
    if (ms <= 0) return done();
    const timer = setTimeout(done, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        fail(abandoned(signal));
      },
      { once: true },
    );
  });

/* a place among the FEW, waited for in line; the wait is given up if
   `signal` aborts first */
function turn(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (asking < FEW) {
    asking++;
    return Promise.resolve();
  }
  return new Promise((go, fail) => {
    const mine: Waiting = {
      since: Date.now(),
      go: () => {
        signal?.removeEventListener("abort", leave);
        go();
      },
      giveUp: (why: Error) => {
        signal?.removeEventListener("abort", leave);
        fail(why);
      },
    };
    const leave = () => {
      const at = waiting.indexOf(mine);
      if (at >= 0) waiting.splice(at, 1);
      fail(abandoned(signal!));
    };
    waiting.push(mine);
    signal?.addEventListener("abort", leave, { once: true });
  });
}

/* the place goes to the next in line, or is free */
function release() {
  const next = waiting.shift();
  if (next) next.go();
  else asking--;
}

/* Mixam's answer to `ask`, once fewer than FEW others are being asked */
async function inTurn<T>(
  ask: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  await turn(signal);
  try {
    for (let tries = 1; ; tries++) {
      /* this ask's moment, taken now so the next waits GAP_MS past it */
      const now = Date.now();
      const began = Math.max(now, lastBegan + GAP_MS, restUntil);
      lastBegan = began;
      await sleep(began - now, signal);
      try {
        const answer = await ask();
        rest = BACKOFF_MS;
        lastAnswered = Date.now();
        return answer;
      } catch (error) {
        if (!(error instanceof NoAnswer)) throw error;
        /* Mixam is busy, or turning this browser away for asking too fast:
           everyone waits, longer each time it happens. The others asked
           before this rest began are the same time */
        if (began >= restUntil) {
          restUntil = Date.now() + rest;
          rest = Math.min(rest * 2, 30_000);
        }
        if (tries < TRIES) continue;
        /* given up: the points left, or Try again, begin with a short rest */
        rest = BACKOFF_MS;
        const unanswered = waiting.filter((p) => p.since > lastAnswered);
        waiting = waiting.filter((p) => !unanswered.includes(p));
        for (const { giveUp } of unanswered) giveUp(error);
        throw error;
      }
    }
  } finally {
    release();
  }
}

/* ---- kept answers ---------------------------------------------------- */

const KEPT = "hareware:mixam:";

function kept(key: string): Quote | null {
  try {
    const raw = localStorage.getItem(KEPT + key);
    if (!raw) return null;
    const { at, quote } = JSON.parse(raw) as { at: number; quote: Quote };
    return Date.now() - at < KEEP_MS ? quote : null;
  } catch {
    return null;
  }
}

function keep(key: string, quote: Quote) {
  try {
    localStorage.setItem(KEPT + key, JSON.stringify({ at: Date.now(), quote }));
    /* now and then, forget what's past its hour */
    if (Math.random() < 0.05)
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const name = localStorage.key(i);
        if (!name?.startsWith(KEPT)) continue;
        const { at } = JSON.parse(localStorage.getItem(name)!) as {
          at: number;
        };
        if (Date.now() - at >= KEEP_MS) localStorage.removeItem(name);
      }
  } catch {
    /* a private window, or storage full: the answer just isn't kept */
  }
}

/** forget every kept answer (the tests start clean) */
export function forgetKept() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const name = localStorage.key(i);
      if (name?.startsWith(KEPT)) localStorage.removeItem(name);
    }
  } catch {
    /* nothing kept */
  }
}

/* ---- reading --------------------------------------------------------- */

/** what Mixam offers for a magazine; throws, in words, if it can't be read */
export async function readCatalog(): Promise<Catalog> {
  /* the page may have sent it already: ~/lib/early */
  const response = await (
    takeEarly(PRODUCT_URL) ??
    fetch(PRODUCT_URL, {
      ...PRODUCT_ASK,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  ).catch(() => {
    throw new Error("Mixam didn't answer");
  });
  if (!response.ok)
    throw new Error(`Mixam's options answered ${response.status}`);
  return catalogOf(await response.json());
}

class NoAnswer extends Error {}

/* a signal that aborts when either does (AbortSignal.any, for browsers a
   year or two old that lack it) */
function either(a: AbortSignal, b: AbortSignal): AbortSignal {
  const both = new AbortController();
  for (const one of [a, b]) {
    if (one.aborted) both.abort(one.reason);
    else
      one.addEventListener("abort", () => both.abort(one.reason), {
        once: true,
      });
  }
  return both.signal;
}

/* one ask of Mixam for one point */
async function askOnce(
  spec: Spec,
  point: Point,
  catalog: Catalog,
  signal?: AbortSignal,
): Promise<Quote> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const response = await fetch(OFFER_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    credentials: "omit",
    body: JSON.stringify(offerBody(spec, point, catalog)),
    signal: signal ? either(signal, timeout) : timeout,
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw new NoAnswer("Mixam didn't answer");
  });
  /* Mixam's answer to a magazine it won't print: no body at all */
  if (response.status === 400)
    return { ...point, problem: "Mixam won't print this" };
  if (!response.ok) throw new NoAnswer(`Mixam answered ${response.status}`);
  const offers = offersOf(await response.json());
  /* and to some it will, by its own options: an empty table */
  return offers.length > 0
    ? { ...point, offers }
    : { ...point, problem: "Mixam has no price for this" };
}

/**
 * Mixam's price for one point, or why it has none. Throws only when Mixam
 * didn't answer it or the points before it, or no one wants the answer any more
 * (`signal`), so nothing keeps a failure.
 */
export async function readQuote(
  spec: Spec,
  point: Point,
  catalog: Catalog,
  signal?: AbortSignal,
): Promise<Quote> {
  const key = quotesQuery(spec, [point.copies], [point.pages]);
  const known = kept(key);
  if (known) return known;

  const quote = await inTurn(
    () => askOnce(spec, point, catalog, signal),
    signal,
  );
  keep(key, quote);
  return quote;
}
