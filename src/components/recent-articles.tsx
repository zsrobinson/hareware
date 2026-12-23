/*
  The recent articles a tool starts from, for Instagram Posts and InDesign
  Export: each opens in the tool at `action`, which reads `?article=` and
  `?page=`.
*/

import { useQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { queryClient } from "~/lib/query-client";
import { toArticleSlug } from "~/lib/services/wordpress/article-url";
import { articleQuery, recentQuery } from "./queries";
import { couldNotRead, ReadFailed, Reading } from "./read-state";

export function RecentArticles({
  action,
  page,
}: {
  action: string;
  page: number;
}) {
  /* a pointer resting on a title, or a finger on it, is a click on its way:
     the article is read in the meantime, and the page it opens finds it in
     the shared client. A short dwell, so sweeping across the list does not
     read every article */
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  const prefetch = (link: string) =>
    void queryClient.query(articleQuery(toArticleSlug(link))).catch(() => {});
  const soon = (link: string) => {
    clearTimeout(hover.current);
    hover.current = setTimeout(() => prefetch(link), 120);
  };
  const recent = useQuery(recentQuery(page), queryClient);
  useEffect(() => {
    if (recent.error)
      console.error("could not read the recent articles", recent.error);
  }, [recent.error]);

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">Recent articles</h2>

      {/* what was read stays on screen if a later read fails */}
      {!recent.data ? (
        recent.isError ? (
          <ReadFailed
            message={couldNotRead(recent.error, "the recent articles")}
            onRetry={() => void recent.refetch()}
            retrying={recent.isFetching}
          />
        ) : (
          <Reading>Reading the latest articles…</Reading>
        )
      ) : (
        <>
          <ul className="space-y-1.5 text-sm">
            {recent.data.articles.map((article) => (
              <li key={article.link} className="flex">
                <span className="text-muted-foreground w-16 shrink-0 pr-4 text-nowrap tabular-nums">
                  {article.date}
                </span>
                <a
                  className="decoration-muted-foreground/40 hover:decoration-foreground underline underline-offset-4"
                  href={`${action}?article=${toArticleSlug(article.link)}`}
                  onPointerEnter={() => soon(article.link)}
                  onPointerLeave={() => clearTimeout(hover.current)}
                  onTouchStart={() => prefetch(article.link)}
                  onFocus={() => soon(article.link)}
                  dangerouslySetInnerHTML={{ __html: article.title }}
                />
              </li>
            ))}
          </ul>

          <nav
            aria-label="Recent articles"
            className="text-muted-foreground flex items-center gap-4 text-sm"
          >
            {page > 1 && (
              <a
                href={`${action}?page=${page - 1}`}
                data-keep-scroll
                className="hover:text-foreground flex items-center gap-1"
              >
                <ChevronLeftIcon className="size-4" />
                <span className="underline underline-offset-4">Previous</span>
              </a>
            )}
            <p>Page {page}</p>
            {page < recent.data.pages && (
              <a
                href={`${action}?page=${page + 1}`}
                data-keep-scroll
                className="hover:text-foreground flex items-center gap-1"
              >
                <span className="underline underline-offset-4">Next</span>
                <ChevronRightIcon className="size-4" />
              </a>
            )}
          </nav>
        </>
      )}
    </section>
  );
}
