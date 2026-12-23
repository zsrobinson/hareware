import { expect, test } from "vitest";
import { describeEdit, parseEdit, type Edit } from "./edits";

test("accepts each kind of edit the pages send", () => {
  expect(parseEdit({ kind: "ignore", postId: "42" })).toEqual({
    kind: "ignore",
    postId: 42,
    ignored: true,
  });
  expect(
    parseEdit({
      kind: "credits",
      changes: [
        {
          postId: 7,
          role: "image",
          byline: "",
          was: [],
          now: [{ realName: " Riley Real " }],
        },
        {
          postId: null,
          role: null,
          byline: " Penn Name ",
          was: [{ realName: "Riley Real", note: "typed" }],
          now: [],
        },
      ],
    }),
  ).toEqual({
    kind: "credits",
    changes: [
      {
        postId: 7,
        role: "image",
        byline: null,
        was: [],
        now: [{ realName: "Riley Real" }],
      },
      {
        postId: null,
        role: null,
        byline: "Penn Name",
        was: [{ realName: "Riley Real", note: "typed" }],
        now: [],
      },
    ],
  });
  expect(
    parseEdit({
      kind: "label",
      was: null,
      now: { label: "Comic by: ", role: "image" },
      at: 2,
    }),
  ).toEqual({
    kind: "label",
    was: null,
    now: { label: "Comic by", role: "image" },
    at: 2,
    fromDefaults: false,
  });
});

test("refuses what would write nonsense to the Sheet", () => {
  const good = {
    postId: 7,
    role: "writer",
    byline: "Penn Name",
    was: [],
    now: [{ realName: "Riley Real" }],
  };
  expect(parseEdit({ kind: "credits", changes: [good] })).not.toHaveProperty(
    "error",
  );
  for (const body of [
    undefined,
    { kind: "drop-table" },
    { kind: "credits" },
    { kind: "credits", changes: [] },
    { kind: "credits", changes: [null] },
    ...[
      { postId: -1 },
      { postId: "7" },
      { role: "author" },
      { byline: null, role: null },
      { byline: null, postId: null },
      { was: undefined },
      { now: [{ realName: " " }] },
      { now: "Riley Real" },
    ].map((bad) => ({ kind: "credits", changes: [{ ...good, ...bad }] })),
    /* two changes to one byline: neither could say what it was */
    { kind: "credits", changes: [good, { ...good, byline: "penn  name" }] },
    { kind: "label", was: null, now: null },
    { kind: "label", now: { label: "By", role: "writer" } },
    { kind: "label", was: null, now: { label: "By", role: "editor" } },
    { kind: "label", was: null, now: { label: ":", role: "writer" } },
    { kind: "different-people", names: ["Only one"] },
  ])
    expect(parseEdit(body)).toHaveProperty("error");
});

test("a page from before edits said what they change is asked to reload", () => {
  for (const kind of ["article-credits", "bylines", "labels"])
    expect(parseEdit({ kind, postId: 7, role: "writer", entries: [] })).toEqual(
      { error: expect.stringContaining("Reload the page") },
    );
});

test("a log line never carries a real name", () => {
  const credit = (postId: number | null) => ({
    postId,
    role: "writer" as const,
    byline: "Penn Name",
    was: [{ realName: "Riley Reel" }],
    now: [{ realName: "Riley Real" }],
  });
  const edits: Edit[] = [
    { kind: "credits", changes: [credit(7)] },
    { kind: "credits", changes: [credit(7), credit(8), credit(null)] },
    {
      kind: "different-people",
      names: ["Riley Real", "Riley Reel"],
      different: true,
    },
  ];
  expect(edits.slice(0, 2).map(describeEdit)).toEqual([
    "changed who a byline is on post 7",
    "changed who a byline is on 2 posts and in rows with no article",
  ]);
  for (const edit of edits) {
    expect(describeEdit(edit)).not.toContain("Riley");
    expect(describeEdit(edit)).not.toContain("Penn");
  }
});

const view = { v: 1, label: "Riley's picks", title: "What Riley picked" };

test("a change to views is checked for its page, id and declaration", () => {
  expect(
    parseEdit({
      kind: "view-save",
      page: "articles",
      id: "all",
      view,
      basedOn: "T0",
    }),
  ).toEqual({
    kind: "view-save",
    page: "articles",
    id: "all",
    view,
    basedOn: "T0",
    starter: null,
  });
  for (const body of [
    { kind: "view-save", page: "charts", id: "all", view, basedOn: "" },
    { kind: "view-save", page: "articles", id: "All Views", view, basedOn: "" },
    { kind: "view-save", page: "articles", id: "all", view },
    { kind: "view-save", page: "articles", id: "all", view: {}, basedOn: "" },
    /* a declaration's id and page are its row's columns, never its own */
    {
      kind: "view-save",
      page: "articles",
      id: "all",
      view: { ...view, source: "people" },
      basedOn: "",
    },
    {
      kind: "view-create",
      page: "articles",
      id: "x",
      view: { ...view, title: "x".repeat(9000) },
    },
    { kind: "view-reorder", page: "people", order: [], basedOn: [] },
    { kind: "views-restore", page: "people" },
    {
      kind: "view-delete",
      page: "people",
      id: "top",
      basedOn: "",
      starter: [{ id: "top" }],
    },
  ])
    expect(parseEdit(body)).toHaveProperty("error");
});

test("a change to views is logged by its page and id, never its words or its writer", () => {
  const starter = [{ id: "all", view }];
  const edits = [
    { kind: "view-save", page: "articles", id: "all", view, basedOn: "" },
    { kind: "view-rename", page: "articles", id: "all", view, basedOn: "" },
    { kind: "view-create", page: "articles", id: "v-1", view, starter },
    { kind: "view-delete", page: "articles", id: "all", basedOn: "" },
    { kind: "view-reorder", page: "articles", order: ["a"], basedOn: ["a"] },
    { kind: "views-restore", page: "articles", starter },
  ].map((body) => parseEdit(body) as Edit);

  expect(edits.map(describeEdit)).toEqual([
    "saved view all on articles",
    "renamed view all on articles",
    "added view v-1 on articles, first writing its 1 starter views",
    "deleted view all on articles",
    "moved the views on articles",
    "restored the 1 starter views on articles",
  ]);
  for (const line of edits.map(describeEdit))
    expect(line).not.toContain("Riley");
});
