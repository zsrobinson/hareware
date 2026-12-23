import { expect, test } from "vitest";
import { creditChanges, undone, type Wanted } from "./changes";
import type { ArchiveArticle } from "./archive";
import type { Role } from "./labels";
import type { Override } from "./sheet";

/* invented names only: what the Sheet maps is private */

/** article 7, printing each byline in these roles */
const article = (printed: Partial<Record<Role, string[]>>): Wanted["article"] =>
  ({
    id: 7,
    credits: Object.entries(printed).map(([role, bylines]) => ({
      role,
      bylines,
    })),
  }) as Pick<ArchiveArticle, "id" | "credits">;
const row = (patch: Partial<Override>): Override => ({
  postId: 7,
  role: "writer",
  byline: "Penn Name",
  realName: "Riley Real",
  note: "",
  ...patch,
});
const riley = { realName: "Riley Real", note: "kept" };
const sam = { realName: "Sam Second" };

test("a row for any role is split into the roles that print it, so it neither stays nor vanishes", () => {
  const changes = creditChanges(
    [row({ role: null, note: "kept" }), row({ postId: 8, role: null })],
    [
      {
        article: article({ writer: ["Penn Name"], image: ["penn name"] }),
        role: "writer",
        byline: "Penn Name",
        people: [sam],
      },
    ],
  );

  const on = { postId: 7, byline: "Penn Name" };
  expect(changes).toEqual([
    { ...on, role: null, was: [riley], now: [] },
    { ...on, role: "writer", was: [], now: [sam] },
    { ...on, role: "image", was: [], now: [riley] },
  ]);
  expect(undone(changes)[0]).toEqual({
    ...on,
    role: null,
    was: [],
    now: [riley],
  });
});

test("a split says who every role it covers was, though nothing changes there", () => {
  expect(
    creditChanges(
      [row({ role: null })],
      [
        {
          article: article({ writer: ["Penn Name"], image: ["Penn Name"] }),
          role: "writer",
          byline: "Penn Name",
          people: [],
        },
      ],
    ),
  ).toContainEqual({
    postId: 7,
    role: "writer",
    byline: "Penn Name",
    was: [],
    now: [],
  });
});

test("a row for any role is left alone when another byline is saved", () => {
  expect(
    creditChanges(
      [row({ role: null, byline: "Image Pen" })],
      [
        {
          article: article({ writer: ["Penn Name"], image: ["Image Pen"] }),
          role: "writer",
          byline: "Penn Name",
          people: [sam],
        },
      ],
    ),
  ).toEqual([
    { postId: 7, role: "writer", byline: "Penn Name", was: [], now: [sam] },
  ]);
});

test("what the Sheet already says is no change, unless a note is given for it", () => {
  const wanted = (note?: string): Wanted[] => [
    {
      article: article({ writer: ["Penn Name"] }),
      role: "writer",
      byline: "Penn Name",
      people: [{ realName: "Riley Real", ...(note ? { note } : {}) }],
    },
  ];

  expect(creditChanges([row({ note: "kept" })], wanted())).toEqual([]);
  expect(creditChanges([row({ note: "kept" })], wanted("new"))).toHaveLength(1);
});
