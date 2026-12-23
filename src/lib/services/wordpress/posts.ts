/*
  Published posts from the public REST API, which needs no sign-in and answers
  any origin: the cron reads it from the Worker, and the archive from the
  browser. WordPress.com answers 429 to a handful of quick requests, so pages
  are read one at a time and every read goes through `readWordPress`.
*/

import { jsonOf, readWordPress, type ReadOptions } from "./request";
import { CATEGORIES, POSTS } from "./urls";

const PER_PAGE = 100;

/** a published post, as much of it as anything here reads */
export type Post = {
  id: number;
  /** an instant, ISO 8601 with a Z */
  publishedAt: string;
  link: string;
  /** plain text: the API sends `title.rendered` with entities in it */
  title: string;
  categoryIds: number[];
  /** `content.rendered`: markup as the site serves it, never shown here */
  html: string;
};

export type Category = { id: number; name: string };

type OnPage = (read: number, total: number, posts: Post[]) => void;

type ApiPost = {
  id: number;
  date_gmt: string;
  link: string;
  title: { rendered: string };
  categories: number[];
  content?: { rendered: string };
};

/**
 * every published post, newest first, and how many WordPress counts beyond
 * them. `onPage` hears each page as it lands, with its posts, which are the
 * very ones returned unless the list moved and was read again
 */
export async function allPosts(
  onPage?: OnPage,
  read: ReadOptions = {},
): Promise<{ posts: Post[]; missing: number }> {
  /* WordPress's cache keeps each page on its own, so just after a post is
     published one page can hold it while the next is from before, and a post
     is on neither. Read past the cache, they agree */
  const all = await everyPage(onPage, read);
  return all.missing === 0 ? all : everyPage(onPage, { ...read, fresh: true });
}

async function everyPage(
  onPage: OnPage | undefined,
  read: ReadOptions,
): Promise<{ posts: Post[]; missing: number }> {
  const posts = new Map<number, Post>();
  let counted = 0;

  for (let page = 1; ; page++) {
    const { rows, totalPages, total } = await readPage(
      {
        page: String(page),
        _fields: "id,date_gmt,link,title,categories,content",
      },
      `posts page ${page}`,
      read,
    );
    for (const post of rows) posts.set(post.id, post);
    counted = Math.max(counted, total ?? 0);
    /* a full page and no count of pages: there may be more */
    if (totalPages === null && rows.length >= PER_PAGE)
      throw new Error("wordpress did not say how many posts there are");
    onPage?.(page, totalPages ?? 1, rows);
    if (page >= (totalPages ?? 1))
      return {
        posts: [...posts.values()],
        missing: Math.max(0, counted - posts.size),
      };
  }
}

/**
 * posts published strictly after `instant`, without their bodies. Throws when
 * WordPress cannot be read, so a failure never looks like a quiet day
 */
export async function postsPublishedAfter(
  instant: Date,
  read: ReadOptions = {},
): Promise<Post[]> {
  /* `after` is compared against the site's local `date`, whatever offset it is
     given, so ask for a day early and compare `date_gmt` here */
  const early = new Date(instant.getTime() - 24 * 60 * 60 * 1000);

  const { rows } = await readPage(
    {
      after: early.toISOString(),
      _fields: "id,date_gmt,link,title,categories",
      order: "asc",
    },
    "recent posts",
    read,
  );

  return rows.filter((post) => {
    const published = Date.parse(post.publishedAt);
    /* NaN is after nothing, so every post would drop out as already announced */
    if (Number.isNaN(published))
      throw new Error(`wordpress recent posts: ${post.link} has no date`);
    return published > instant.getTime();
  });
}

export async function categories(read: ReadOptions = {}): Promise<Category[]> {
  const rows = await jsonOf<{ id: number; name: string }[]>(
    await readWordPress(
      `${CATEGORIES}?per_page=100&_fields=id,name`,
      "wordpress categories",
      read,
    ),
    "wordpress categories",
  );
  return rows.map((row) => ({ id: row.id, name: decodeEntities(row.name) }));
}

async function readPage(
  query: Record<string, string>,
  describe: string,
  read: ReadOptions = {},
): Promise<{
  rows: Post[];
  totalPages: number | null;
  total: number | null;
}> {
  const params = new URLSearchParams({
    per_page: String(PER_PAGE),
    status: "publish",
    ...query,
  });

  const response = await readWordPress(
    `${POSTS}?${params}`,
    `wordpress ${describe}`,
    read,
  );
  /* a throttled wordpress.com answers html with a 200 often enough that the
     body has to prove it is a list */
  const body = await jsonOf<unknown>(response, `wordpress ${describe}`);
  if (!Array.isArray(body))
    throw new Error(`wordpress ${describe} did not answer a list`);

  /* absent on an empty result; never let it become NaN (silent-failures.md) */
  const count = (name: string) => {
    const header = Number(response.headers.get(name));
    return Number.isFinite(header) && header > 0 ? header : null;
  };

  return {
    rows: (body as ApiPost[]).map(toPost),
    totalPages: count("x-wp-totalpages"),
    total: count("x-wp-total"),
  };
}

function toPost(row: ApiPost): Post {
  return {
    id: row.id,
    /* `date_gmt` carries no zone marker, and Date.parse would read it as local */
    publishedAt: `${row.date_gmt}Z`,
    link: row.link,
    title: decodeEntities(row.title.rendered.replace(/<[^>]+>/g, "")),
    categoryIds: row.categories,
    html: row.content?.rendered ?? "",
  };
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

/** what WordPress's texturizer writes: numeric entities and a few named ones */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const point =
        code[1] === "x" || code[1] === "X"
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
      return Number.isFinite(point) ? String.fromCodePoint(point) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}
