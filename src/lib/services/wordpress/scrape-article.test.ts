import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_LABELS } from "~/lib/credits/labels";
import { toArticleSlug } from "./article-url";
import { fromPost, scrapeArticle, scrapeArticles } from "./scrape-article";

afterEach(() => vi.unstubAllGlobals());

test("scrubs WordPress markup before returning an article", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json([
        {
          title: { rendered: `<img src=x onerror="alert(1)">Safe title` },
          content: {
            rendered: `<p>Article by: Jamie</p><script>alert(1)</script><p onclick="alert(2)">Body</p>`,
          },
          date: "2026-09-05T12:00:00",
          link: "https://theumdhare.com/2026/09/05/example/",
          _embedded: {
            "wp:term": [[{ name: "News", taxonomy: "category" }]],
          },
        },
      ]),
    ),
  );

  const article = await scrapeArticle("example");

  expect(article.title).toBe(`<img src="x">Safe title`);
  expect(article.author).toBe("Jamie");
  expect(article.body.map((element) => element.outerHTML)).toEqual([
    "<p>Body</p>",
  ]);
  expect(JSON.stringify(article)).not.toContain("alert(");
});

const post = (html: string) =>
  fromPost({
    title: { rendered: "Invented" },
    content: { rendered: html },
    date: "2026-09-05T12:00:00",
    link: "https://theumdhare.com/2026/09/05/invented/",
  });

const read = (html: string) => {
  const { author, imageCredits, body } = post(html);
  return { author, imageCredits, text: body.map((el) => el.textContent) };
};

test("the image credit is read past a quote, column or group", () => {
  for (const wrapped of [
    "<blockquote><p>Quoted.</p></blockquote>",
    '<div class="wp-block-column"><p>Quoted.</p></div>',
  ])
    expect(
      read(
        `<p>Article by: Ada Example</p>${wrapped}<p>Body.</p><p><em>Image Credits: Bo Sample</em></p>`,
      ),
    ).toEqual({
      author: "Ada Example",
      imageCredits: "Bo Sample",
      text: ["Quoted.", "Body."],
    });
});

test("an image credit counts however it is set, and reads as text", () => {
  expect(
    read(
      "<p>Body.</p><p>Image Credits: <em>Bo Sample</em> &amp; Dee Invented<br></p>",
    ),
  ).toEqual({
    author: undefined,
    imageCredits: "Bo Sample & Dee Invented",
    text: ["Body."],
  });
});

test.each([
  "Article by: Ada Example<br>Photos by: Bo Sample",
  "<em>Article by:<br>\nAda Example<br>\n<strong>Photos by:<br>Bo Sample</strong></em>",
])("two credits in one paragraph, a line each, are two: %s", (credits) => {
  expect(read(`<p>${credits}</p><p>Body.</p>`)).toEqual({
    author: "Ada Example",
    imageCredits: "Bo Sample",
    text: ["Body."],
  });
});

test("a credit under the article's last line takes only its own line", () => {
  const { body, imageCredits } = post(
    "<p>One.</p><p><em>Two,<br>three.<br>Image Credits: Bo Sample</em></p>",
  );
  expect(imageCredits).toBe("Bo Sample");
  expect(body.map((el) => el.outerHTML)).toEqual([
    "<p>One.</p>",
    "<p><em>Two,<br>three.</em></p>",
  ]);
});

test("a credit's names may run over a line break", () => {
  expect(
    read("<p>Article by: Ada Example,<br>Bo Sample</p><p>Body.</p>").author,
  ).toBe("Ada Example, Bo Sample");
});

test("a date above the byline, or credits below the article, hide neither", () => {
  expect(
    read("<p>December 1, 2026</p><p>Article By: Ada Example</p><p>Body.</p>"),
  ).toMatchObject({
    author: "Ada Example",
    text: ["December 1, 2026", "Body."],
  });
  expect(
    read(
      "<p>One.</p><p>Two.</p><p>Article by: Ada Example</p><p>Thumbnail Credits: Bo Sample</p>",
    ),
  ).toEqual({
    author: "Ada Example",
    imageCredits: "Bo Sample",
    text: ["One.", "Two."],
  });
});

test("a paragraph with a colon in it is not a credit", () => {
  const text = [
    "A note to our readers: we were wrong.",
    "Second.",
    "Presented by: nobody at all.",
    "Fourth.",
    "Correction: it was a goose.",
  ];
  expect(read(text.map((t) => `<p><em>${t}</em></p>`).join(""))).toEqual({
    author: undefined,
    imageCredits: undefined,
    text,
  });
});

test("a paragraph that only opens or ends like a credit is not one", () => {
  const text = [
    `The study was paid for by: ${"a very long list of people ".repeat(8)}`,
    "The bronze turtle everyone rubs before an exam was paid for by: alumni",
  ].map((line) => line.trim());
  expect(read(text.map((t) => `<p>${t}</p>`).join(""))).toEqual({
    author: undefined,
    imageCredits: undefined,
    text,
  });
});

test("the article's image credit is the last, and not a caption's", () => {
  expect(
    read(
      `<p>Article by: Ada Example</p><p>Photo by: Dee Invented</p><p>Body.</p><p>Image Credits: Bo Sample</p><div class="wp-caption"><p class="wp-caption-text">Photo by: Cy Placeholder</p></div>`,
    ),
  ).toEqual({
    author: "Ada Example",
    imageCredits: "Bo Sample",
    text: ["Photo by: Dee Invented", "Body.", "Photo by: Cy Placeholder"],
  });
});

test("every label the archive knows is read as a credit, and some it does not", () => {
  for (const { label, role } of DEFAULT_LABELS)
    expect(read(`<p>${label}: Ada Example</p><p>Body.</p>`), label).toEqual({
      author: role === "image" ? undefined : "Ada Example",
      imageCredits: role === "image" ? "Ada Example" : undefined,
      text: ["Body."],
    });
  expect(read("<p>Words by: Ada Example</p><p>Body.</p>").author).toBe(
    "Ada Example",
  );
  for (const label of [
    "Photography by",
    "Illustrated by",
    "Photographer credit",
  ])
    expect(
      read(`<p>Body.</p><p>${label}: Bo Sample</p>`).imageCredits,
      label,
    ).toBe("Bo Sample");
  expect(read("<p>Words and photos by: Ada Example</p>")).toEqual({
    author: "Ada Example",
    imageCredits: "Ada Example",
    text: [],
  });
});

test("who formatted it is not who made the image", () => {
  expect(
    read(
      "<p>Activity by: Ada Example</p><p><em>Formatted by: Bo Sample</em></p>",
    ),
  ).toMatchObject({ author: "Ada Example", imageCredits: undefined });
});

test("a space in italics still separates two words", () => {
  expect(
    read("<p><strong>Senior:</strong><em> </em>Bad Back</p><p><em> </em></p>")
      .text,
  ).toEqual(["Senior: Bad Back"]);
});

test("small headings, verse, tables and bare quotes are part of the article", () => {
  expect(
    read(
      "<p>One.</p><h4>Heading</h4><pre>Verse</pre><figure><table><tr><td>Cell</td></tr></table></figure><blockquote>Quote</blockquote><blockquote><p>Two.</p></blockquote>",
    ).text,
  ).toEqual(["One.", "Heading", "Verse", "Cell", "Quote", "Two."]);
});

test("a list inside a list is read once", () => {
  expect(
    read("<ul><li>one<ul><li>two</li></ul></li><li><p>three</p></li></ul>")
      .text,
  ).toEqual(["onetwothree"]);
});

test("names what holds text the article's own blocks do not", () => {
  const { body, leftOut } = post(
    `<div><time>December 1, 2026</time></div><p>Body.</p><figure><img src="a.png"><figcaption>A caption</figcaption></figure><blockquote><p>Quote.</p><cite>Bo Sample</cite></blockquote>`,
  );
  expect(body).toHaveLength(2);
  expect(leftOut).toEqual(["figcaption", "cite"]);
});

test("an article is found by its link however the link is written", async () => {
  /* WordPress matches a slug in any case and answers with its own */
  const fetch = vi.fn(async () =>
    Response.json(
      ["an-invented-headline", "caf%c3%a9-turtle"].map((slug) => ({
        slug,
        title: { rendered: slug },
        content: { rendered: "<p>Body.</p>" },
        date: "2026-09-05T12:00:00",
        link: `https://theumdhare.com/2026/09/05/${slug}/`,
      })),
    ),
  );
  vi.stubGlobal("fetch", fetch);

  const slugs = [
    "https://theumdhare.com/2026/09/05/An-Invented-Headline/",
    "https://theumdhare.com/2026/09/05/caf%C3%A9-turtle/",
    "https://theumdhare.com/2026/09/05/caf\u00e9-turtle/",
  ].map(toArticleSlug);
  const found = await scrapeArticles(slugs);
  expect(slugs.map((slug) => found.has(slug))).toEqual([true, true, true]);
});
