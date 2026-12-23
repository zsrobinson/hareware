/*
  Everything outside the browser, for the smoke tests: WordPress, Jetpack's
  counts, Mixam and the visit counter answer from here, and anything else that
  would leave the machine is refused and fails the test. HareWare's own Worker
  is real, and has no secrets, so to it every visitor is signed out; `signedIn`
  stands in for the answers it gives the board.

  Names are invented: what the Sheet maps is private.
*/

import { expect, test as base, type Route } from "@playwright/test";
import type { SheetPayload } from "~/lib/credits/load";
import { PRODUCT_URL } from "~/lib/services/mixam/catalog";
import { inventedProduct } from "~/lib/services/mixam/invented-product";
import { OFFER_URL } from "~/lib/services/mixam/quote";
import { COUNTED_SINCE, STATS_THROUGH } from "~/lib/services/wordpress/stats";
import { PASS_THROUGH } from "~/lib/services/wordpress/urls";

/** the featured image's one colour, which the exported slide must contain */
export const PHOTO = [0, 200, 120] as const;

const DAY_MS = 24 * 60 * 60_000;
/* recent, since the archive's views open on the last three months */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 19);

const article = (
  id: number,
  headline: string,
  writer: string,
  artist: string,
) => ({
  id,
  slug: headline.toLowerCase().replaceAll(" ", "-"),
  link: `https://theumdhare.com/2026/01/0${id}/${headline.toLowerCase().replaceAll(" ", "-")}/`,
  date: daysAgo(id * 5),
  date_gmt: daysAgo(id * 5),
  title: { rendered: headline },
  categories: [7],
  content: {
    rendered: `<p>Article by: ${writer}</p>
      <p>COLLEGE PARK &#8212; Something entirely invented took place.</p>
      <p>Nobody was available for comment.</p>
      <p><em>Image Credits: ${artist}</em></p>`,
  },
  jetpack_featured_media_url:
    "https://theumdhare.com/wp-content/uploads/invented.png",
  _embedded: { "wp:term": [[{ name: "Campus", taxonomy: "category" }]] },
});

const ARTICLES = [
  article(1, "Invented Squirrel Elected", "Ada Example", "Bo Sample"),
  article(2, "Imaginary Bridge Opens", "Penny Name", "Bo Sample"),
];

/** the board's one correction: who is behind the pen name */
const SHEET: SheetPayload = {
  sheet: {
    status: "read",
    overrides: [
      {
        postId: 2,
        role: null,
        byline: "Penny Name",
        realName: "Riley Real",
        note: "",
      },
    ],
    unscoped: [],
    ignored: [],
    labels: null,
    views: [],
    problems: [],
    tabs: { overrides: true, labels: true, ignored: true, views: true },
  },
};

const SESSION = {
  signedIn: true,
  discordUserId: "1",
  profile: {
    displayName: "Riley Real",
    username: "riley",
    avatarUrl: "/bot-logo.svg",
  },
};

function wordPress(url: URL) {
  const headers = {
    "x-wp-totalpages": "1",
    "x-wp-total": String(ARTICLES.length),
  };
  if (url.pathname.endsWith("/categories"))
    return { headers, json: [{ id: 7, name: "Campus" }] };
  const slugs = url.searchParams.get("slug")?.split(",");
  return {
    headers,
    json: ARTICLES.filter((a) => !slugs || slugs.includes(a.slug)),
  };
}

/** Jetpack's answer: every month since it began counting, all of them empty */
function stats() {
  const days: Record<string, object> = {};
  const today = new Date().toISOString().slice(0, 10);
  for (
    const month = new Date(`${COUNTED_SINCE}-01T00:00:00Z`);
    month.toISOString().slice(0, 7) <= today.slice(0, 7);
    month.setUTCMonth(month.getUTCMonth() + 1)
  )
    days[month.toISOString().slice(0, 10)] = { postviews: [] };
  return { json: { date: today, days } };
}

const CORS = { "access-control-allow-origin": "*" };

type Answer = Parameters<Route["fulfill"]>[0];

/** what stands in for the network, or null for something nothing stubs */
function stubbed(url: URL): Answer | null {
  /* /random sends the browser to the article itself */
  if (ARTICLES.some((a) => a.link === url.href))
    return { contentType: "text/html", body: "<h1>The Hare</h1>" };
  /* WordPress's uploads, from the site or resized by its image host */
  if (url.pathname.includes("/wp-content/uploads/"))
    return {
      headers: CORS,
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="864"><rect width="100%" height="100%" fill="rgb(${PHOTO.join()})"/></svg>`,
    };
  if (url.href === PRODUCT_URL) return { headers: CORS, json: inventedProduct };
  if (url.href === OFFER_URL)
    return {
      headers: { ...CORS, "access-control-allow-headers": "*" },
      json: {
        currency: { currencyCode: "USD" },
        offerTable: [
          { price: 1234, date: Date.now() + 9 * DAY_MS, printType: "DIGITAL" },
        ],
      },
    };
  if (url.href === "https://zsrobinson.com/rabbit.js")
    return { contentType: "text/javascript", body: "" };
  return null;
}

/** what the Worker would answer a board member, for the routes pages read */
function boardAnswer(url: URL): Answer | null {
  if (url.pathname === "/api/session.json") return { json: SESSION };
  if (url.pathname === "/api/archive.json") return { json: SHEET };
  if (url.pathname.startsWith(STATS_THROUGH)) return stats();
  return null;
}

export const test = base.extend<{ signedIn: boolean; quiet: void }>({
  signedIn: [false, { option: true }],

  /* every test: the stubs, and nothing gone wrong by the end of it */
  quiet: [
    async ({ page, baseURL, signedIn }, use) => {
      const wrong: string[] = [];

      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        const ours = url.origin === baseURL;
        const answer = !ours
          ? stubbed(url)
          : url.pathname.startsWith(PASS_THROUGH)
            ? wordPress(url)
            : signedIn
              ? boardAnswer(url)
              : null;
        if (answer) return route.fulfill(answer);
        if (ours) return route.continue();
        wrong.push(`asked a live service: ${url.href}`);
        return route.abort();
      });

      page.on("pageerror", (error) => wrong.push(`threw: ${error.stack}`));
      page.on("console", (message) => {
        /* the browser's own line for a failed request is checked below,
           where its status can be read */
        if (
          message.type() === "error" &&
          !message.text().startsWith("Failed to load resource")
        )
          wrong.push(`console: ${message.text()}`);
      });
      page.on("response", (response) => {
        const { pathname } = new URL(response.url());
        const refused =
          !signedIn &&
          pathname.startsWith("/api/") &&
          response.status() === 401;
        const missingPage =
          response.request().isNavigationRequest() && response.status() === 404;
        if (response.status() >= 400 && !refused && !missingPage)
          wrong.push(`${response.status()} from ${response.url()}`);
      });

      await use();
      expect(wrong).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
