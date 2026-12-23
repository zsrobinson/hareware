import { expect, test } from "vitest";
import { getWordCount } from "./get-word-count";
import { bodyProse } from "./credits/parse";
import { fromPost } from "./services/wordpress/scrape-article";

test("counts the words either side of a break, and a nested list once, as the archive does", () => {
  for (const [html, words] of [
    ["<p>one<br>two<br>three</p>", 3],
    ["<ul><li>one<ul><li>two</li></ul></li><li>three</li></ul>", 3],
    ["<h4>one</h4><pre>two\nthree</pre>", 3],
    ["<p>wo<em>r</em>d</p>", 1],
  ] as const) {
    const { body } = fromPost({
      title: { rendered: "Invented" },
      content: { rendered: html },
      date: "2026-09-05T12:00:00",
      link: "https://theumdhare.com/2026/09/05/invented/",
    });
    expect(getWordCount(body), html).toBe(words);
    expect(bodyProse(html).words, html).toBe(words);
  }
});
