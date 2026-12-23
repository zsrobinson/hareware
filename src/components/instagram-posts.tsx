/*
  Instagram Posts, read in the browser (ADR 0012). The page is a static file;
  this reads `?article=` and `?page=` off the address and asks WordPress for the
  article or the recent list itself.
*/

import { createElement, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import {
  SLIDE_IMAGE_WIDTH,
  toSizedImage,
} from "~/lib/services/wordpress/image-url";
import { pageOf } from "~/lib/services/wordpress/urls";
import { ArticleLink } from "./article-link";
import { GeneratePage } from "./generate-page";
import { Reading } from "./read-state";
import { RecentArticles } from "./recent-articles";
import { buttonVariants } from "./ui/button";
import { useArticleFromAddress } from "./use-article";

/** the article's body elements as react ones, so the content slide can
    show and hide them one by one */
function bodyNodes(body: Element[]): ReactNode[] {
  return body.map((element, index) =>
    createElement(element.tagName.toLowerCase(), {
      key: index,
      /* scrubbed when the article was read */
      dangerouslySetInnerHTML: { __html: element.innerHTML },
    }),
  );
}

/* a credit is plain text, and the byline boxes hold html, as a <br> may be
   typed in them */
const typedAs = (credit = "") => credit.replaceAll("<", "&lt;");

export function InstagramPosts() {
  const { params, typed, reading, article, error } = useArticleFromAddress();
  const bar = (
    <ArticleLink
      action="/generate"
      verb="Make slides"
      typed={typed}
      link={article?.link}
      error={error}
    />
  );

  if (article)
    return (
      <GeneratePage
        defaultTitle={article.title}
        defaultArticleByline={typedAs(article.author)}
        defaultImageByline={typedAs(article.imageCredits)}
        imageURI={toSizedImage(article.image, SLIDE_IMAGE_WIDTH)}
        linkBar={bar}
      >
        {bodyNodes(article.body)}
      </GeneratePage>
    );

  return (
    <div className="max-w-2xl space-y-8">
      {bar}
      {reading ? (
        <Reading>Reading the article…</Reading>
      ) : (
        <>
          <RecentArticles action="/generate" page={pageOf(params)} />
          <div>
            <a
              href="/custom"
              data-astro-prefetch
              /* merged, or the base's transparent border beats the outline's */
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              Custom post
            </a>
          </div>
        </>
      )}
    </div>
  );
}
