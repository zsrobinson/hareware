import { fetchWithin } from "~/lib/fetch-within";
import { FRESH, PASS_THROUGH, WORDPRESS_API } from "./urls";

/*
  WordPress's REST API, passed through from HareWare's own origin, for the
  browser. A browser's cross-origin request carries an Origin header, and
  WordPress.com answers any request with one from its server rather than its
  cache: about 400 ms for an article, against about 130 ms from the cache
  (measured 2026-11-07). Asked from the Worker there is no Origin, so the
  cache answers, and the browser reuses the connection it already has.

  ~/server/forward calls this ahead of the router, so it costs the Worker
  only the fetch, and the body is streamed through unread. It passes
  only what the pages ask for: two collections and the query keys they use,
  and refuses anything else rather than dropping it, since WordPress answers
  a request missing its filter with the wrong posts and a 200. When it fails,
  the browser asks WordPress itself (./request).
*/

const COLLECTIONS = new Set(["wp/v2/posts", "wp/v2/categories"]);
const KEYS = new Set([
  "slug",
  "per_page",
  "page",
  "offset",
  "status",
  "_embed",
  "_fields",
]);
/* WordPress's own headers worth keeping: what it is, how it is compressed,
   and how many pages. Content-Encoding has to stay: with it, the Worker
   forwards WordPress's compressed bytes as they are; without it, the Worker
   decompresses them and the edge compresses them again, which on the
   archive's 500 KB pages is CPU the Worker pays for */
const PASSED = [
  "content-type",
  "content-encoding",
  "vary",
  "x-wp-total",
  "x-wp-totalpages",
];

/* the browser asks WordPress itself on a 5xx (./request) */
const unanswered = (why: string) =>
  new Response(why, { status: 502, headers: { "cache-control": "no-store" } });

/**
 * WordPress's answer to a GET of `/api/wordpress/<collection>?<query>`.
 * `fresh=1` asks past every cache, for Refresh: WordPress's cache ignores a
 * request's no-cache headers, so a key it has never seen makes it answer from
 * its server, and the answer is kept nowhere (checked 2026-11-08)
 */
export async function passThrough(url: URL): Promise<Response> {
  const collection = url.pathname.slice(PASS_THROUGH.length);
  if (!COLLECTIONS.has(collection))
    return new Response("not a collection HareWare reads", { status: 404 });

  const query = new URLSearchParams(url.searchParams);
  const fresh = query.get(FRESH) === "1";
  query.delete(FRESH);
  for (const [key, value] of query)
    if (!KEYS.has(key) || value.length > 2000)
      return new Response(`not a query HareWare passes: ${key}`, {
        status: 400,
      });
  if (fresh) query.set("_fresh", String(Date.now()));

  let upstream: Response;
  try {
    upstream = await fetchWithin(
      `${WORDPRESS_API}${collection}?${query}`,
      {
        headers: { accept: "application/json", "accept-encoding": "br, gzip" },
      },
      { stream: true },
    );
  } catch (error) {
    console.error("[wordpress] could not pass the request through", error);
    return unanswered("WordPress did not answer");
  }

  /* a throttled WordPress.com has answered 200 with an HTML page. Passed on,
     it would be kept at the edge for a minute, and the browser would take it
     for the answer rather than ask WordPress itself */
  if (
    upstream.ok &&
    !upstream.headers.get("content-type")?.startsWith("application/json")
  ) {
    await upstream.body?.cancel();
    return unanswered("WordPress answered something other than JSON");
  }

  const headers = new Headers({ "x-content-type-options": "nosniff" });
  /* a minute at Cloudflare's edge, so a repeat from nearby never reaches the
     Worker; none in the browser, whose own query cache already keeps a read
     between pages, so a reload after a fix asks again. Only for an answer:
     a refusal or a failure is asked again at once */
  if (upstream.ok && !fresh)
    headers.set("cache-control", "public, max-age=0, s-maxage=60");
  else headers.set("cache-control", "no-store");
  for (const name of PASSED) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
