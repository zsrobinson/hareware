/*
  What the islands read, as TanStack query options, against the one client in
  ~/lib/query-client. Each first read takes the request the page's inline
  script already sent (~/lib/early, through readWordPress), and anything read
  once is there for the next page: back to the list, or from the slides to
  InDesign Export for the same article.
*/

import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import type { Catalog } from "~/lib/services/mixam/catalog";
import {
  quotesQuery,
  type Point,
  type Quote,
  type Spec,
} from "~/lib/services/mixam/quote";
import { readCatalog, readQuote } from "~/lib/services/mixam/read";
import { queryClient } from "~/lib/query-client";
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

/** the recent list on Instagram Posts, one page of it */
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

/* one point's price, kept on its own so both curves, and the next curve
   through it, ask Mixam for it once */
const printPointQuery = (spec: Spec, point: Point, catalog: Catalog) =>
  queryOptions({
    queryKey: [
      "print",
      "point",
      quotesQuery(spec, [point.copies], [point.pages]),
    ],
    queryFn: () => readQuote(spec, point, catalog),
    staleTime: PRINT_FRESH_MS,
    retry: 1,
  });

/**
 * Mixam's prices for a curve: every pairing of `copies` and `pages`. A
 * point Mixam didn't answer says so, and is asked again next time; the curve
 * fails only if none answered
 */
export const printQuotesQuery = (
  spec: Spec,
  copies: number[],
  pages: number[],
  catalog: Catalog,
) =>
  queryOptions({
    queryKey: ["print", "quotes", quotesQuery(spec, copies, pages)],
    queryFn: async (): Promise<Quote[]> => {
      const points = copies.flatMap((c) =>
        pages.map((p) => ({ copies: c, pages: p })),
      );
      const read = await Promise.allSettled(
        points.map((point) =>
          queryClient.fetchQuery(printPointQuery(spec, point, catalog)),
        ),
      );
      if (read.every((r) => r.status === "rejected"))
        throw new Error("Mixam didn't answer just now");
      return read.map((r, i) =>
        r.status === "fulfilled"
          ? r.value
          : { ...points[i]!, problem: "Mixam didn't answer" },
      );
    },
    staleTime: PRINT_FRESH_MS,
    /* the last curve stays drawn while the next is asked */
    placeholderData: keepPreviousData,
  });
