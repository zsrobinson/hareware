import { expect, test } from "vitest";
import { getTaggedText } from "./get-tagged-text";
import { fromPost } from "./services/wordpress/scrape-article";

const PARAGRAPH =
  "<ParaStyle:><pSpaceAfter:9.000000><pTextAlignment:JustifyLeft>";
const DIAMOND =
  " <cLigatures:0><cOTFContAlt:0><0x25C6><cLigatures:><cOTFContAlt:>";

/** the text of each paragraph of an article's file, checking what is around it */
function paragraphs(html: string) {
  const { output } = getTaggedText(
    fromPost({
      title: { rendered: "Invented" },
      content: { rendered: html },
      date: "2026-09-05T12:00:00",
      link: "https://theumdhare.com/2026/09/05/invented/",
    }).body,
  );
  const [start, colors, ...lines] = output.split("\n");
  expect(start).toBe("<ASCII-MAC>");
  expect(colors).toMatch(/^<Version:/);
  expect(output.endsWith(DIAMOND)).toBe(true);
  return lines.map((line) => {
    expect(line.startsWith(PARAGRAPH), line).toBe(true);
    return line.slice(PARAGRAPH.length).replace(DIAMOND, "");
  });
}

test("a heading is a paragraph of its own, and one at the end keeps its last letter", () => {
  expect(
    paragraphs("<h2>Heading</h2><p>Text.</p><h3>The \u201cEnd\u201d</h3>"),
  ).toEqual(["Heading", "Text.", "The <0x201C>End<0x201D>"]);
});

test("a list is a paragraph an item, marked as the article marks it", () => {
  expect(
    paragraphs(
      `<ol start="3">\n<li>three</li>\n\n\n<li><p>four</p>\n<ul>\n<li>inner</li>\n</ul>\n</li>\n</ol>`,
    ),
  ).toEqual(["3. three", "4. four", "<0x2022> inner"]);
  expect(
    paragraphs(
      `<ol style="list-style-type:upper-alpha"><li>one</li><li>two</li></ol><ol reversed><li>one</li><li>two</li></ol>`,
    ),
  ).toEqual(["A. one", "B. two", "2. one", "1. two"]);
});

test("a line break is one return, and a newline in the source is a space", () => {
  expect(paragraphs("<p>one<br />\ntwo\nthree  <em> four</em></p>")).toEqual([
    "one<0x000D>two three <cTypeface:Italic>four<cTypeface:>",
  ]);
  expect(paragraphs("<pre>one\n  two</pre>")).toEqual(["one<0x000D>  two"]);
});

test("a table is a paragraph a row, with tabs between the cells", () => {
  expect(
    paragraphs(
      "<table><tr><th>a</th><th>b</th></tr><tr><td>c</td><td>d</td></tr></table>",
    ),
  ).toEqual(["a\tb", "c\td"]);
  /* an empty cell keeps its place */
  expect(
    paragraphs(
      "<table><tr><th></th><th>Mon</th><th>Tue</th></tr><tr><td>Noon</td><td></td><td>Exam</td></tr></table>",
    ),
  ).toEqual(["\tMon\tTue", "Noon\t\tExam"]);
});

test("characters InDesign reads as its own go as codes", () => {
  expect(paragraphs("<p>a \\ &lt;b&gt; \u{1F642}</p>")).toEqual([
    "a <0x005C> <0x003C>b<0x003E> <0xD83D><0xDE42>",
  ]);
});

test("italics inside bold are both", () => {
  expect(paragraphs("<p><strong>a <em>b</em></strong></p>")).toEqual([
    "<cTypeface:Bold>a <cTypeface:><cTypeface:Bold Italic>b<cTypeface:>",
  ]);
});

test("bold inside bold does not end it early", () => {
  expect(
    paragraphs("<p><strong>a <strong>b</strong> c</strong> d</p>"),
  ).toEqual([
    "<cTypeface:Bold>a <cTypeface:><cTypeface:Bold>b<cTypeface:><cTypeface:Bold> c<cTypeface:> d",
  ]);
});
