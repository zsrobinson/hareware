/*
  An article, read from WordPress's REST API in the browser (ADR 0012): the API
  answers any origin, and parsing a body is more CPU than a Worker request may
  spend. The rendered-page fallback went with the move: a page cannot be read
  cross-origin, and from each reader's own address the API's throttle, which is
  per address, is far less likely to bite than it was from one Worker.
*/

import { scrub, scrubFragment } from "./scrub-html";
import { parseDocument, textOf } from "./parse-document";
import { toArticleSlug } from "./article-url";
import { articlesUrl, articleUrl, latestUrl } from "./urls";
import { jsonOf, readWordPress } from "./request";

type Term = { name: string; taxonomy: string };

/** a post as the wordpress rest api returns it */
export type WordPressPost = {
  /** asked for only when reading several at once */
  slug?: string;
  title: { rendered: string };
  content: { rendered: string };
  date: string;
  link: string;
  jetpack_featured_media_url?: string;
  _embedded?: { "wp:term"?: Term[][] };
};

/** the article a link names, read from the API */
export async function scrapeArticle(link: string) {
  return fromPost(await fetchPost(toArticleSlug(link)));
}

/** the fields we need, off a rest api response */
export function fromPost(post: WordPressPost) {
  // content.rendered is the markup that lands inside .entry-content on the
  // page; wrapped the same way, the selectors below read it as they would there
  /* wordpress decides this markup, so it is scrubbed before anything reads it
     — see ~/lib/services/wordpress/scrub-html for what that is defending against */
  const document = scrub(
    parseDocument(`<div class="entry-content">${post.content.rendered}</div>`),
  );

  return {
    ...readEntryContent(document),
    /* the title is rendered as html too, so it goes through the same scrub */
    title: scrubFragment(post.title.rendered),
    image: post.jetpack_featured_media_url?.split("?")[0],
    date: formatDate(post.date),
    link: post.link,
    // wp:term comes back grouped by taxonomy, and category happens to lead
    // today — ask for it by name rather than trusting the order to hold
    section: post._embedded?.["wp:term"]
      ?.flat()
      .find((term) => term.taxonomy === "category")?.name,
  };
}

/*
  "Article by: …", "Puzzle by: …", "Words by: …", "Image Credits: …": a short
  label ending in "by" or "credits", a colon, and whoever it names, if anyone.
  Every label in ~/lib/credits/labels has this shape; the board's own are in the
  Sheet, which a public page cannot read, so the shape is what is matched.
  What follows is short too: the longest published is 79 characters, and a
  paragraph taken for a credit is lost from the article
*/
const CREDIT = /^((?:[^:.!?]{0,40}\b)?(?:by|credits?))\s*:(.{0,160})$/i;
const IMAGE_LABEL =
  /\b(images?|photo\w*|pictures?|illustrat\w*|art|artwork|graphics?|thumbnail|cover|drawings?)\b/i;

type Credit = { el: Element; label: string; name: string };

const asLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * a paragraph, split in the document before each line of it that is a credit,
 * as Shift+Enter leaves two in one. Any other break stays: a label may have
 * its name on the next line, and names may run over one
 */
function splitCredits(paragraph: Element): Element[] {
  const copy = paragraph.cloneNode(true) as Element;
  for (const br of copy.querySelectorAll("br")) br.replaceWith("\u2028");
  const lines = copy.textContent.split("\u2028").map(asLine);

  const pieces = [paragraph];
  [...paragraph.querySelectorAll("br")].forEach((br, i) => {
    if (!CREDIT.test(lines[i + 1]!) || !lines.slice(0, i + 1).some(Boolean))
      return;
    /* everything after the break, in copies of whatever it was set in */
    const top = pieces.at(-1)!;
    let from: Element = br;
    let rest: Element | undefined;
    while (from !== top) {
      const parent = from.parentElement!;
      const half = parent.cloneNode(false) as Element;
      if (rest) half.appendChild(rest);
      while (from.nextSibling) half.appendChild(from.nextSibling);
      rest = half;
      from = parent;
    }
    br.remove();
    top.insertAdjacentElement("afterend", rest!);
    pieces.push(rest!);
  });
  return pieces;
}

/**
 * who the article and its image are credited to, and the paragraphs that say
 * so. They open or close the body, sometimes past a date line or behind one
 * another, so only the two paragraphs at each end are looked at: a line of the
 * article's own shaped like a credit stays where it is. A caption's credit is
 * its picture's
 */
function readCredits(paragraphs: Element[]) {
  const credits = paragraphs
    .filter((_, i) => i < 2 || i >= paragraphs.length - 2)
    .flatMap(splitCredits)
    .flatMap((el): Credit[] => {
      const match = CREDIT.exec(asLine(textOf(el)));
      return match ? [{ el, label: match[1]!, name: match[2]!.trim() }] : [];
    });

  return {
    /* "Words and photos by:" at the top is the byline too */
    byline:
      credits.find(({ label }) => !IMAGE_LABEL.test(label)) ??
      credits.find(
        ({ el, label }) => el === paragraphs[0] && /\band\b|&/i.test(label),
      ),
    imageCredit: credits.findLast(({ label }) => IMAGE_LABEL.test(label)),
  };
}

/* what an article's text is set in; one inside another is part of it */
const BLOCKS = "p, h1, h2, h3, h4, h5, h6, ol, ul, dl, pre, table";

/** the pieces that live inside .entry-content */
function readEntryContent(document: Document) {
  // linkedom splits text at entity boundaries (`a&nbsp;b` becomes three text
  // nodes), which makes getTaggedText emit redundant typeface tags
  document.querySelector(".entry-content")?.normalize();

  /* empty elements go, leaving any space they held: an italic space still
     separates two words. An empty cell stays, or its row would shift */
  for (const el of document.querySelectorAll(".entry-content *"))
    if (el.innerHTML.trim() === "" && !el.matches("br, td, th"))
      el.replaceWith(el.textContent);

  const { byline, imageCredit } = readCredits(
    [...document.querySelectorAll(".entry-content p")].filter(
      (el) => el.textContent.trim() && !el.closest("figure, .wp-caption"),
    ),
  );

  const elements = [
    ...document.querySelectorAll(`.entry-content :is(${BLOCKS}, blockquote)`),
  ].filter(
    (el) =>
      el.innerHTML.trim() !== "" &&
      !el.parentElement?.closest(BLOCKS) &&
      /* a quote is its paragraphs, unless its text is in none */
      !(el.matches("blockquote") && el.querySelector(BLOCKS)),
  );

  /* the credits sit in the body as ordinary paragraphs, so the pass that reads
     them out is the one that takes them off, whether or not they name anyone */
  const body = elements.filter(
    (el) => el !== byline?.el && el !== imageCredit?.el,
  );

  /* text in none of them, by what holds it: a caption, a quote's source. The
     date WordPress prints above an article is not the article's */
  const leftOut = new Set(
    [...document.querySelectorAll(".entry-content, .entry-content *")]
      .filter(
        (el) =>
          !elements.some((block) => block.contains(el)) &&
          !el.closest("time") &&
          [...el.childNodes].some(
            (node) => node.nodeName === "#text" && node.nodeValue?.trim(),
          ),
      )
      .map((el) => el.tagName.toLowerCase()),
  );

  return {
    author: byline?.name || undefined,
    imageCredits: imageCredit?.name || undefined,
    body,
    leftOut: [...leftOut],
  };
}

/**
 * the one post matching a slug
 *
 * this reads the rest api rather than the rendered page: the page is 183 KB of
 * theme chrome around the same content the api returns in about 10 KB, and a
 * bare slug permalink 301s to its dated form on the way in, which the api skips
 */
async function fetchPost(slug: string): Promise<WordPressPost> {
  const describe = `the article ${slug}`;
  const [post] = await jsonOf<WordPressPost[]>(
    await readWordPress(articleUrl(slug), describe),
    describe,
  );
  if (!post) throw new Error(`no published post matches ${slug}`);

  return post;
}

/**
 * wordpress dates carry no offset and are already in the site's timezone, so
 * they get pinned to utc rather than reinterpreted against wherever this runs
 */
function formatDate(date: string): string {
  return new Date(`${date}Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * the latest articles, each read as `scrapeArticle` reads one, in a single
 * request rather than one per article: the newsletter needs ten of them
 */
export async function latestArticles(count: number) {
  const posts = await jsonOf<WordPressPost[]>(
    await readWordPress(latestUrl(count), "the latest articles"),
    "the latest articles",
  );
  return posts.map(fromPost);
}

/**
 * several articles, keyed by slug, in one request: a slug that matches no
 * published post is simply absent
 */
export async function scrapeArticles(slugs: string[]) {
  const found = new Map<string, ReturnType<typeof fromPost>>();
  if (slugs.length === 0) return found;

  const posts = await jsonOf<WordPressPost[]>(
    await readWordPress(articlesUrl(slugs), "the articles"),
    "the articles",
  );
  for (const post of posts) if (post.slug) found.set(post.slug, fromPost(post));
  return found;
}
