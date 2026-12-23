/*
  What the islands read, as TanStack query options, against the one client in
  ~/lib/query-client. Each first read takes the request the page's inline
  script already sent (~/lib/early, through readWordPress), and anything read
  once is there for the next page: back to the list, or from the slides to
  InDesign Export for the same article.
*/

import { queryOptions } from "@tanstack/react-query";
import type { Catalog } from "~/lib/services/mixam/catalog";
import { quotesQuery, type Point, type Spec } from "~/lib/services/mixam/quote";
import { readCatalog, readQuote } from "~/lib/services/mixam/read";
import type { ReminderView } from "~/lib/reminder-view";
import { toArticleLink } from "~/lib/services/wordpress/article-url";
import { NEWSLETTER_COUNT } from "~/lib/services/wordpress/urls";
import { getRecentArticles } from "~/lib/services/wordpress/get-recent-articles";
import {
  latestArticles,
  scrapeArticle,
} from "~/lib/services/wordpress/scrape-article";
import { fetchGated } from "~/lib/gated";

/* WordPress changes when someone publishes, a few times a day */
const ARTICLES_FRESH_MS = 5 * 60_000;

/** the recent list a tool opens on, one page of it */
export const recentQuery = (page: number) =>
  queryOptions({
    queryKey: ["recent", page],
    queryFn: () => getRecentArticles(page),
    staleTime: ARTICLES_FRESH_MS,
  });

/** one article, read and scrubbed, by its slug */
export const articleQuery = (slug: string) =>
  queryOptions({
    queryKey: ["article", slug],
    queryFn: () => scrapeArticle(toArticleLink(slug) ?? slug),
    staleTime: ARTICLES_FRESH_MS,
    /* the body is DOM elements, which are kept as they are */
    structuralSharing: false,
  });

/** the newsletter's latest articles */
export const latestQuery = queryOptions({
  queryKey: ["latest", NEWSLETTER_COUNT],
  queryFn: () => latestArticles(NEWSLETTER_COUNT),
  staleTime: ARTICLES_FRESH_MS,
});

/** the Social Reminder's log and next run, behind the gate */
export const reminderQuery = queryOptions({
  queryKey: ["reminder"],
  queryFn: () => fetchGated<ReminderView>("/api/reminder.json"),
  staleTime: 30_000,
});

/* Mixam changes prices now and then, not by the hour */
const PRINT_FRESH_MS = 60 * 60_000;

/** what Mixam offers for a magazine, read from Mixam by the browser */
export const printCatalogQuery = queryOptions({
  queryKey: ["print", "catalog"],
  queryFn: readCatalog,
  staleTime: PRINT_FRESH_MS,
});

/**
 * Mixam's price for one point, kept on its own, so both curves, the price
 * above them and the next curve through it ask Mixam for it once. A point no
 * one shows any more is dropped from Mixam's queue (~/lib/services/mixam/read)
 */
export const printPointQuery = (spec: Spec, point: Point, catalog: Catalog) =>
  queryOptions({
    queryKey: [
      "print",
      "point",
      quotesQuery(spec, [point.copies], [point.pages]),
    ],
    queryFn: ({ signal }) => readQuote(spec, point, catalog, signal),
    staleTime: PRINT_FRESH_MS,
    /* readQuote asks again itself, waiting Mixam out between */
    retry: false,
  });
