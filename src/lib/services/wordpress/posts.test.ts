import { afterEach, expect, test, vi } from "vitest";
import { allPosts } from "./posts";

const row = (id: number) => ({
  id,
  date_gmt: "2026-10-01T10:00:00",
  link: `https://theumdhare.com/${id}/`,
  title: { rendered: `Post ${id}` },
  categories: [],
});
/* newest first, as WordPress lists them */
const listed = (count: number) =>
  Array.from({ length: count }, (_, i) => row(count - i));

/* WordPress, answering page `n` of its cached list or of its fresh one */
function wordpress(
  answer: (page: number, attempt: number) => { of: number; headers?: object },
) {
  const seen = new Map<number, number>();
  vi.stubGlobal("fetch", (url: string) => {
    const page = Number(new URL(url).searchParams.get("page"));
    const attempt = (seen.get(page) ?? 0) + 1;
    seen.set(page, attempt);
    const { of, headers } = answer(page, attempt);
    return Promise.resolve(
      Response.json(listed(of).slice((page - 1) * 100, page * 100), {
        headers: {
          "x-wp-total": String(of),
          "x-wp-totalpages": String(Math.ceil(of / 100)),
          ...headers,
        },
      }),
    );
  });
}

afterEach(() => vi.unstubAllGlobals());

test("every page is read", async () => {
  wordpress(() => ({ of: 250 }));
  const { posts, missing } = await allPosts();
  expect(posts).toHaveLength(250);
  expect(missing).toBe(0);
});

/* page 1 from after a post was published, page 2 from before: the post
   pushed off page 1 is on neither */
test("pages from either side of a new post are read again", async () => {
  wordpress((page, attempt) => ({
    of: page === 2 && attempt === 1 ? 150 : 151,
  }));
  const { posts, missing } = await allPosts();
  const ids = posts.map((post) => post.id);
  expect(missing).toBe(0);
  expect(new Set(ids).size).toBe(151);
  expect(ids).toHaveLength(151);
});

test("a read that never adds up says how many posts it is missing", async () => {
  wordpress((page) => ({ of: page === 2 ? 150 : 151 }));
  const { posts, missing } = await allPosts();
  expect(posts).toHaveLength(150);
  expect(missing).toBe(1);
});

test("no total is nothing to check against", async () => {
  wordpress(() => ({ of: 250, headers: { "x-wp-total": "" } }));
  expect((await allPosts()).posts).toHaveLength(250);
});

test("a full page with no count of the rest is not taken for them all", async () => {
  wordpress(() => ({
    of: 250,
    headers: { "x-wp-total": "", "x-wp-totalpages": "" },
  }));
  await expect(allPosts()).rejects.toThrow("how many posts");
});
