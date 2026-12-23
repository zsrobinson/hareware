// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, expect, test, vi } from "vitest";
import { useArchive } from "./archive-data";

const SHEET = { sheet: { status: "unconfigured", missing: ["GOOGLE_KEY"] } };
const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

/* the stored reads, by their keys in Cache Storage */
const SNAPSHOT = "/wordpress-snapshot-v4";
const VIEWS = "/wordpress-views-v2";

/* one invented article, as a stored read of WordPress keeps it */
const snapshot = (fetchedAt: string, publishedAt = "2026-10-01T10:00:00Z") => ({
  posts: [
    {
      id: 7,
      publishedAt,
      link: "https://theumdhare.com/7/",
      title: "Post 7",
      categoryIds: [103],
      paragraphs: ["Article by: Penn Name"],
      prose: { words: 120, paragraphs: ["Article by: Penn Name"] },
    },
  ],
  categories: [[103, "News"]],
  fetchedAt,
});

/* Jetpack's answer as of today: every month since counting began, with
   `october` in October 2026 */
function jetpack(october: object[] = [], months = monthsSince2023()) {
  const days = Object.fromEntries(
    months.map((m) => [
      `${m}-01`,
      { postviews: m === "2026-10" ? october : [] },
    ]),
  );
  return { date: new Date().toISOString().slice(0, 10), days };
}
function monthsSince2023() {
  const months: string[] = [];
  const at = new Date("2023-01-01T00:00:00Z");
  while (at <= new Date()) {
    months.push(at.toISOString().slice(0, 7));
    at.setUTCMonth(at.getUTCMonth() + 1);
  }
  return months;
}
const COUNTED = jetpack([{ id: 7, type: "post", views: 30 }]);

/* fetch answers the gate as given, and the stats with `stats`, and records
   everything asked for; Cache Storage holds `stored`, and records whether it
   was opened at all. WordPress lists `posts`, or answers each page of them
   with the function given */
function setUp(
  gate: Response,
  stored: Record<string, object> = {},
  stats: () => Response | Promise<Response> = () => Response.json(COUNTED),
  posts: object[] | ((page: number, fresh: boolean) => Promise<Response>) = [],
) {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      asked.push(url);
      if (url === "/api/archive.json") return gate.clone();
      if (url.startsWith("/api/stats/")) return stats();
      const { pathname, searchParams } = new URL(url, "https://example.com");
      if (typeof posts === "function" && pathname.endsWith("/posts"))
        return posts(
          Number(searchParams.get("page")),
          searchParams.get("fresh") === "1",
        );
      /* WordPress: `posts`, after a moment, as a real read takes one */
      await new Promise((wake) => setTimeout(wake, 100));
      const rows =
        Array.isArray(posts) && pathname.endsWith("/posts") ? posts : [];
      return Response.json(rows, {
        headers: {
          "x-wp-total": String(rows.length),
          "x-wp-totalpages": "1",
        },
      });
    }),
  );
  const kept: string[] = [];
  const opened = vi.fn(async () => ({
    match: async (key: string) =>
      stored[key] ? Response.json(stored[key]) : undefined,
    put: async (key: string) => void kept.push(key),
  }));
  vi.stubGlobal("caches", { open: opened });

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { asked, kept, opened, wrapper };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a refused viewer never reads WordPress, nor the copy kept from it", async () => {
  const { asked, opened, wrapper } = setUp(
    Response.json({ denial: "signed-out", you: null }, { status: 401 }),
    { [SNAPSHOT]: snapshot(minutesAgo(1)) },
  );
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("refused"));
  expect(asked).toEqual(["/api/archive.json"]);
  expect(opened).not.toHaveBeenCalled();
});

test("a recent copy is used as it is, without asking WordPress", async () => {
  const { asked, wrapper } = setUp(Response.json(SHEET), {
    [SNAPSHOT]: snapshot(minutesAgo(2)),
    [VIEWS]: { posts: {}, askedAt: minutesAgo(2), fetchedAt: minutesAgo(2) },
  });
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(asked).toEqual(["/api/archive.json"]);
});

test("an older copy is shown at once, and WordPress read behind it", async () => {
  const fetchedAt = minutesAgo(3 * 60);
  const { asked, wrapper } = setUp(Response.json(SHEET), {
    [SNAPSHOT]: snapshot(fetchedAt),
  });
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("ready"));
  const shown = result.current;
  if (shown.status !== "ready") throw new Error("not ready");
  expect(shown.archive.fetchedAt).toBe(fetchedAt);
  expect(shown.checking).toBe(true);

  /* the read behind finishes, and replaces the old copy */
  await waitFor(
    () => {
      const now = result.current;
      expect(now.status === "ready" && now.archive.fetchedAt).not.toBe(
        fetchedAt,
      );
    },
    { timeout: 3000 },
  );
  expect(asked.some((url) => url.includes("wp/v2/posts"))).toBe(true);
});

test("Refresh reads past every cache, so a fix made in WordPress shows", async () => {
  const { asked, wrapper } = setUp(Response.json(SHEET), {
    [SNAPSHOT]: snapshot(minutesAgo(2)),
  });
  const { result } = renderHook(() => useArchive(), { wrapper });
  await waitFor(() => expect(result.current.status).toBe("ready"));
  const ready = result.current;
  if (ready.status !== "ready") throw new Error("not ready");

  asked.length = 0;
  await ready.refresh();

  const reads = asked.filter((url) => url.includes("wp/v2/"));
  expect(reads.length).toBeGreaterThan(0);
  for (const url of reads) expect(url).toMatch(/[?&]fresh=1$/);
});

/* years of posts parsed in one go would hold still the page someone is using
   while the read runs behind it */
test("the page gets a turn while a long read is parsed", async () => {
  const posts = Array.from({ length: 120 }, (_, i) => listed(i + 1));
  const parse = vi.spyOn(DOMParser.prototype, "parseFromString");
  let parsedByTheTurn: number | undefined;
  parse.mockImplementationOnce(function (this: DOMParser, ...args) {
    setTimeout(() => (parsedByTheTurn = parse.mock.calls.length));
    return this.parseFromString(...args);
  });
  const { wrapper } = setUp(Response.json(SHEET), {}, undefined, posts);
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("ready"), {
    timeout: 10_000,
  });
  const ready = result.current;
  expect(ready.status === "ready" && ready.archive.articles).toHaveLength(120);
  expect(parsedByTheTurn).toBeLessThan(120);
  parse.mockRestore();
});

/* an invented post as WordPress lists it, and a page of them out of `total` */
const listed = (id: number, html = `<p>Article by: Penn Name</p>`) => ({
  id,
  date_gmt: "2026-10-01T10:00:00",
  link: `https://theumdhare.com/${id}/`,
  title: { rendered: `Post ${id}` },
  categories: [],
  content: { rendered: html },
});
const pageOf = (rows: object[], total: number, pages = 2) =>
  Response.json(rows, {
    headers: { "x-wp-total": String(total), "x-wp-totalpages": String(pages) },
  });
const later = (ms = 50) => new Promise((wake) => setTimeout(wake, ms));

/* the articles read, newest first, once the archive is ready */
async function articlesRead(wrapper: ReturnType<typeof setUp>["wrapper"]) {
  const { result } = renderHook(() => useArchive(), { wrapper });
  await waitFor(() => expect(result.current.status).toBe("ready"));
  const ready = result.current;
  if (ready.status !== "ready") throw new Error("not ready");
  return ready.archive.articles;
}

test("a page of articles is parsed while WordPress sends the next", async () => {
  const parse = vi.spyOn(DOMParser.prototype, "parseFromString");
  const { asked, wrapper } = setUp(
    Response.json(SHEET),
    {},
    undefined,
    async (page) => {
      /* the second page comes only once the first has been parsed */
      if (page === 2)
        await vi.waitFor(() => expect(parse).toHaveBeenCalled(), 900);
      return pageOf([listed(3 - page)], 2);
    },
  );
  const articles = await articlesRead(wrapper);
  expect(articles.map((article) => article.id)).toEqual([2, 1]);
  /* and still one read of each, in turn */
  expect(asked.filter((url) => url.includes("wp/v2/posts"))).toHaveLength(2);
  parse.mockRestore();
});

/* the first read's pages are parsed by then, and none of it may be kept */
test("a list that moved while it was read is shown as read again", async () => {
  const words = (html: string) => `<p>${html}</p><p>Article by: Penn Name</p>`;
  const { kept, wrapper } = setUp(
    Response.json(SHEET),
    {},
    undefined,
    async (page, fresh) => {
      await later();
      if (fresh)
        return page === 1
          ? pageOf([listed(3, words("New.")), listed(2, words("Now two."))], 3)
          : pageOf([listed(1, words("One."))], 3);
      /* page 1 from after post 3 was published, page 2 from before */
      return page === 1
        ? pageOf([listed(3, words("New."))], 3)
        : pageOf([listed(1, words("One."))], 2);
    },
  );
  const articles = await articlesRead(wrapper);
  expect(articles.map(({ id, words }) => [id, words])).toEqual([
    [3, 1],
    [2, 2],
    [1, 1],
  ]);
  await waitFor(() => expect(kept).toContain(SNAPSHOT));
});

/* page 1 is parsed long before the read ends, with nothing waiting for it */
test("an article that cannot be parsed fails the read, and nothing is kept", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const parse = vi
    .spyOn(DOMParser.prototype, "parseFromString")
    .mockImplementation(() => {
      throw new Error("an article nothing can parse");
    });
  const { kept, wrapper } = setUp(
    Response.json(SHEET),
    {},
    undefined,
    async (page) => {
      await later();
      return pageOf([listed(3 - page)], 2);
    },
  );
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("failed"));
  const failed = result.current;
  expect(failed.status === "failed" && failed.error.message).toBe(
    "an article nothing can parse",
  );
  expect(kept).not.toContain(SNAPSHOT);
  expect(unhandled).not.toHaveBeenCalled();
  process.off("unhandledRejection", unhandled);

  /* and trying again reads and parses afresh */
  parse.mockRestore();
  if (failed.status === "failed") failed.retry();
  await waitFor(() => expect(result.current.status).toBe("ready"));
});

test("a read that fails after some pages keeps none of them", async () => {
  const { kept, wrapper } = setUp(
    Response.json(SHEET),
    {},
    undefined,
    async (page) => {
      await later();
      return page === 1
        ? pageOf([listed(2)], 2)
        : new Response("not here", { status: 404 });
    },
  );
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("failed"));
  await later();
  expect(kept).not.toContain(SNAPSHOT);
});

/* WordPress may never add up again, and an error then would be everyone's
   archive gone for good */
test("a read WordPress leaves short is shown, and said, but not kept", async () => {
  const warning = vi.spyOn(toast, "warning");
  /* counted twice, listed once */
  const { wrapper, kept } = setUp(Response.json(SHEET), {}, undefined, [
    listed(1),
    listed(1),
  ]);
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(warning.mock.calls[0]?.[0]).toContain("left out 1 of its 2 articles");
  expect(kept).not.toContain(SNAPSHOT);
});

/* the archive's one article, once views have had their say */
async function shown(wrapper: ReturnType<typeof setUp>["wrapper"]) {
  const { result } = renderHook(() => useArchive(), { wrapper });
  await waitFor(() => {
    const now = result.current;
    expect(now.status).toBe("ready");
    expect(now.status === "ready" && now.archive.views.status).not.toBe(
      "reading",
    );
  });
  const ready = result.current;
  if (ready.status !== "ready") throw new Error("not ready");
  return ready;
}

test("views are merged onto the article they count, without holding up the archive", async () => {
  const { asked, wrapper } = setUp(Response.json(SHEET), {
    [SNAPSHOT]: snapshot(minutesAgo(2)),
  });
  const ready = await shown(wrapper);

  expect(asked.some((url) => url.startsWith("/api/stats/top-posts?"))).toBe(
    true,
  );
  expect(ready.archive.views.status).toBe("read");
  /* the stored count less "Article by: Penn Name" */
  expect(ready.archive.articles[0]!.words).toBe(120 - 4);
  expect(ready.archive.articles[0]!.views).toEqual({
    status: "counted",
    total: 30,
  });
});

test("views WordPress will not give are unavailable, never zero", async () => {
  for (const stats of [
    () => new Response("WordPress stats are busy", { status: 429 }),
    () => new Response("WordPress stats aren't set up", { status: 503 }),
    /* answered, but not a count */
    () => Response.json([]),
    /* a count, but of no months, or not of October */
    () => Response.json({ ...jetpack(), days: {} }),
    /* a count of article 7 with no number in it */
    () => Response.json(jetpack([{ id: 7, type: "post", views: null }])),
    () =>
      Response.json(
        jetpack(
          [],
          monthsSince2023().filter((m) => m !== "2026-10"),
        ),
      ),
  ]) {
    const { wrapper } = setUp(
      Response.json(SHEET),
      { [SNAPSHOT]: snapshot(minutesAgo(2)) },
      stats,
    );
    const ready = await shown(wrapper);

    expect(ready.archive.views.status).toBe("unavailable");
    expect(ready.archive.articles[0]!.views).toEqual({ status: "unavailable" });
  }
});

test("a kept count is shown while it is read again, and says so when that fails", async () => {
  const { wrapper } = setUp(
    Response.json(SHEET),
    {
      [SNAPSHOT]: snapshot(minutesAgo(2)),
      [VIEWS]: {
        posts: { 7: { "2026-10": 12 } },
        askedAt: minutesAgo(60),
        fetchedAt: minutesAgo(60),
      },
    },
    () => new Response("WordPress stats are busy", { status: 429 }),
  );
  const { result } = renderHook(() => useArchive(), { wrapper });

  await waitFor(() => {
    const now = result.current;
    expect(now.status === "ready" && now.viewsCheckFailed?.message).toBe(
      "WordPress stats are busy",
    );
  });
  const ready = result.current;
  if (ready.status !== "ready") throw new Error("not ready");
  expect(ready.archive.articles[0]!.views).toMatchObject({ total: 12 });
});

/* Jetpack's answer takes a while; an article published while it is on its
   way is in WordPress's read and cannot be in Jetpack's */
test("an article published while the count was being read is unavailable, not zero", async () => {
  const published = new Date(Date.now() + 150).toISOString();
  const { wrapper } = setUp(
    Response.json(SHEET),
    { [SNAPSHOT]: snapshot(minutesAgo(2), published) },
    async () => {
      await new Promise((wake) => setTimeout(wake, 400));
      return Response.json(jetpack());
    },
  );
  const ready = await shown(wrapper);

  expect(ready.archive.views.status).toBe("read");
  expect(Date.parse(published)).toBeLessThan(
    Date.parse(
      ready.archive.views.status === "read"
        ? ready.archive.views.fetchedAt
        : "",
    ),
  );
  expect(ready.archive.articles[0]!.views).toEqual({ status: "unavailable" });
});
