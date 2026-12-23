import { expect, test } from "vitest";
import type { Rows, Sheets } from "~/lib/services/google/sheets";
import { DEFAULT_LABELS } from "./labels";
import {
  changeCredits,
  changeLabel,
  labelsIn,
  readSheet,
  setDifferentPeople,
  setIgnored,
  SheetConflict,
  writeViews,
  type CreditChange,
} from "./sheet";

/* invented names only: what the Sheet maps is private */

/** a Sheet held in memory, with the calls the module makes */
function fakeSheet(tabs: Record<string, Rows>) {
  const sheets = {
    tabs: async () => Object.keys(tabs),
    read: async (titles: string[]) =>
      new Map(titles.filter((t) => t in tabs).map((t) => [t, tabs[t]!])),
    addTab: async (title: string) => {
      tabs[title] = [];
    },
    replace: async (title: string, rows: Rows) => {
      tabs[title] = rows;
    },
  } as unknown as Sheets;
  return { sheets, tabs };
}

test("reads overrides by their header, whatever order the columns are in", async () => {
  const { sheets } = fakeSheet({
    Overrides: [
      ["real_name", "byline", "post_id", "role"],
      ["Riley Real", "Penn Name", "3", ""],
      ["Cleo Drawer", "", "12", "Image"],
    ],
  });

  const state = await readSheet(sheets);

  expect(state.status === "read" && state.overrides).toEqual([
    {
      postId: 3,
      role: null,
      byline: "Penn Name",
      realName: "Riley Real",
      note: "",
    },
    {
      postId: 12,
      role: "image",
      byline: null,
      realName: "Cleo Drawer",
      note: "",
    },
  ]);
});

test("a tab typed in without a header is read in HareWare's column order", async () => {
  const { sheets } = fakeSheet({
    Overrides: [["3", "", "Penn Name", "Riley Real"]],
  });

  const state = await readSheet(sheets);

  expect(state.status === "read" && state.overrides[0]?.realName).toBe(
    "Riley Real",
  );
});

test("a row it cannot use is reported with its row number, not dropped silently", async () => {
  const { sheets } = fakeSheet({
    Overrides: [
      ["post_id", "role", "byline", "real_name", "note"],
      ["abc", "writer", "X", "Y"],
      ["5", "author", "X", "Y"],
      ["6", "writer", "X", ""],
      ["", "writer", "", "Y"],
    ],
  });

  const state = await readSheet(sheets);

  expect(state.status === "read" && state.problems.map((p) => p.row)).toEqual([
    2, 3, 4, 5,
  ]);
  expect(state.status === "read" && state.overrides).toEqual([]);
});

test("a missing or empty Labels tab means the defaults; one with rows replaces them", async () => {
  expect(labelsIn(await readSheet(fakeSheet({}).sheets))).toEqual(
    DEFAULT_LABELS,
  );
  expect(
    labelsIn(
      await readSheet(fakeSheet({ Labels: [["label", "role"]] }).sheets),
    ),
  ).toEqual(DEFAULT_LABELS);
  expect(
    labelsIn(
      await readSheet(
        fakeSheet({
          Labels: [
            ["label", "role"],
            ["Photo by:", "image"],
          ],
        }).sheets,
      ),
    ),
  ).toEqual([{ label: "Photo by", role: "image" }]);
});

test("a Sheet that cannot be read says so, rather than looking empty", async () => {
  const refuse = async () => {
    throw new Error("google sheets answered 403");
  };

  expect(
    await readSheet({ tabs: refuse, read: refuse } as unknown as Sheets),
  ).toEqual({
    status: "failed",
    reason: "google sheets answered 403",
  });
});

test("which tabs exist is reported, so a renamed one is not read as empty", async () => {
  const state = await readSheet(fakeSheet({ overrides: [["x"]] }).sheets);

  expect(state.status === "read" && state.tabs).toEqual({
    overrides: false,
    labels: false,
    ignored: false,
    views: false,
  });
});

/* ---- who bylines are ------------------------------------------------------ */

const OVERRIDES = ["post_id", "role", "byline", "real_name", "note"];
const people = (...names: string[]) => names.map((realName) => ({ realName }));
/** on article 7, unless told otherwise, Penn Name the writer was nobody */
const change = (patch: Partial<CreditChange>): CreditChange => ({
  postId: 7,
  role: "writer",
  byline: "Penn Name",
  was: [],
  now: [],
  ...patch,
});

test("changing who a byline is changes its rows there alone, and keeps the tab's column order", async () => {
  const header = ["real_name", "byline", "post_id", "note", "role"];
  const { sheets, tabs } = fakeSheet({
    Overrides: [
      header,
      ["Old Guess", "penn name", "7", "", "writer"],
      ["Kept", "Penn Name", "8", "", "writer"],
      ["Typed By Hand", "Other Pen", "7", "", "writer"],
      ["", "", "not a number", "", ""],
    ],
  });

  await changeCredits(sheets, [
    change({ was: people("Old Guess"), now: people("Riley Real") }),
  ]);

  expect(tabs.Overrides).toEqual([
    header,
    ["Kept", "Penn Name", "8", "", "writer"],
    ["Typed By Hand", "Other Pen", "7", "", "writer"],
    ["", "", "not a number", "", ""],
    ["Riley Real", "Penn Name", "7", "", "writer"],
  ]);
});

test("a change to who a byline is, turned round, undoes it", async () => {
  const before = [
    ["7", "writer", "Other Pen", "Cleo Drawer", ""],
    ["7", "writer", "Penn Name", "Riley Real", "typed by hand"],
  ];
  const { sheets, tabs } = fakeSheet({
    Overrides: [OVERRIDES, ...structuredClone(before)],
  });
  const made = change({
    was: [{ realName: "Riley Real", note: "typed by hand" }],
    now: people("Sam Second"),
  });

  await changeCredits(sheets, [made], "An Editor, Nov 8, 2026");
  expect(tabs.Overrides!.at(-1)).toEqual([
    "7",
    "writer",
    "Penn Name",
    "Sam Second",
    "An Editor, Nov 8, 2026",
  ]);

  await changeCredits(sheets, [{ ...made, was: made.now, now: made.was }]);
  expect(tabs.Overrides!.slice(1)).toEqual(before);
});

test("a byline someone else changed is a conflict that names it, and nothing of the save is written", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [OVERRIDES, ["7", "writer", "Penn Name", "Sam Second", ""]],
  });
  const before = structuredClone(tabs.Overrides);

  const saving = changeCredits(sheets, [
    change({ byline: "Other Pen", now: people("Cleo Drawer") }),
    change({ now: people("Riley Real") }),
  ]);

  await expect(saving).rejects.toThrow(SheetConflict);
  await expect(saving).rejects.toThrow(
    "Someone changed who “Penn Name” is on article 7",
  );
  expect(tabs.Overrides).toEqual(before);
});

test("two people making the same change agree, and leave one row", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [OVERRIDES, ["7", "writer", "Penn Name", "Riley Real", "Sam"]],
  });

  await changeCredits(sheets, [change({ now: people("Riley Real") })]);

  expect(tabs.Overrides!.slice(1)).toEqual([
    ["7", "writer", "Penn Name", "Riley Real", "Sam"],
  ]);
});

/* a row for any role, split: the writer is set and the image keeps its name */
const split = (writer: string[]) => [
  change({ role: null, was: people("Bo Sample") }),
  change({ now: people(...writer) }),
  change({ role: "image", now: people("Bo Sample") }),
];

test("a row for any role that someone has since cleared is not split into its name again", async () => {
  const { sheets, tabs } = fakeSheet({ Overrides: [OVERRIDES] });

  await expect(changeCredits(sheets, split(["Sam Second"]))).rejects.toThrow(
    SheetConflict,
  );

  expect(tabs.Overrides).toEqual([OVERRIDES]);
});

test("a split sent twice is one split", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [OVERRIDES, ["7", "", "Penn Name", "Bo Sample", ""]],
  });

  await changeCredits(sheets, split(["Sam Second"]));
  await changeCredits(sheets, split(["Sam Second"]));

  expect(tabs.Overrides!.slice(1)).toEqual([
    ["7", "writer", "Penn Name", "Sam Second", ""],
    ["7", "image", "Penn Name", "Bo Sample", ""],
  ]);
});

test("a row whose name stays keeps its note, and rows the change does not name stay", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [
      OVERRIDES,
      ["7", "writer", "Penn Name", "Riley Real", "told us in person"],
      /* a spelling WordPress has since corrected, so no page shows it */
      ["7", "writer", "Penn Nam", "Riley Real", ""],
      ["7", "writer", "Penn Name", "", "ask Cleo"],
    ],
  });

  await changeCredits(
    sheets,
    [
      change({
        was: people("Riley Real"),
        now: people("Riley Real", "Sam Second"),
      }),
      change({ byline: null, now: people("Cleo Drawer") }),
    ],
    "signed",
  );

  expect(tabs.Overrides!.slice(1)).toEqual([
    ["7", "writer", "Penn Name", "Riley Real", "told us in person"],
    ["7", "writer", "Penn Nam", "Riley Real", ""],
    ["7", "writer", "Penn Name", "", "ask Cleo"],
    ["7", "writer", "Penn Name", "Sam Second", "signed"],
    ["7", "writer", "", "Cleo Drawer", "signed"],
  ]);
});

test("an old every-article row is read apart, and converting it retires it", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [
      OVERRIDES,
      ["", "", "Penn Name", "Riley Real", ""],
      ["", "", "Other Pen", "Sam Second", ""],
      ["", "Writr", "Penn Name", "Cleo Drawer", "mistyped"],
    ],
  });
  const penn = {
    byline: "Penn Name",
    role: null,
    realName: "Riley Real",
    note: "",
  };

  const state = await readSheet(sheets);
  expect(state.status === "read" && state.overrides).toEqual([]);
  expect(state.status === "read" && state.unscoped).toEqual([
    penn,
    { byline: "Other Pen", role: null, realName: "Sam Second", note: "" },
  ]);

  await changeCredits(sheets, [
    change({ postId: null, role: null, was: people("Riley Real") }),
    change({ postId: 3, now: people("Riley Real") }),
  ]);
  expect(tabs.Overrides!.slice(1)).toEqual([
    ["", "", "Other Pen", "Sam Second", ""],
    ["", "Writr", "Penn Name", "Cleo Drawer", "mistyped"],
    ["3", "writer", "Penn Name", "Riley Real", ""],
  ]);
});

test("a post id typed with a leading zero is the same article to a write", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [OVERRIDES, ["0123", "writer", "Penn Name", "Riley Real", ""]],
  });

  await changeCredits(sheets, [
    change({ postId: 123, was: people("Riley Real"), now: [] }),
  ]);

  expect(tabs.Overrides).toEqual([OVERRIDES]);
});

/* ---- what a write leaves alone -------------------------------------------- */

test("a column HareWare does not know is carried through a write", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [
      ["post_id", "Checked by", "role", "byline", "real_name", "note"],
      ["8", "Cleo", "writer", "Penn Name", "Riley Real", "", "off the edge"],
    ],
  });

  await changeCredits(sheets, [change({ now: people("Sam Second") })]);

  expect(tabs.Overrides).toEqual([
    ["post_id", "Checked by", "role", "byline", "real_name", "note"],
    ["8", "Cleo", "writer", "Penn Name", "Riley Real", "", "off the edge"],
    ["7", "", "writer", "Penn Name", "Sam Second", "", ""],
  ]);
});

test.each([
  ["a heading retyped", ["post_id", "role", "byline", "real name", "note"]],
  ["a heading twice", [...OVERRIDES, "note"]],
  ["no headings", ["8", "writer", "Penn Name", "Riley Real", ""]],
])("a tab with %s is not written, and both sides say so", async (_, first) => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [first, ["9", "writer", "Penn Name", "Riley Real", ""]],
  });
  const before = structuredClone(tabs.Overrides);

  await expect(
    changeCredits(sheets, [change({ now: people("Sam Second") })]),
  ).rejects.toThrow("The first row of the Sheet's Overrides tab must");
  expect(tabs.Overrides).toEqual(before);

  const state = await readSheet(sheets);
  expect(state.status === "read" && state.problems[0]).toEqual({
    tab: "Overrides",
    row: 1,
    message: expect.stringContaining("Nothing can be saved there until"),
  });
});

test("a tab with no note heading gets one, past every column with something in it", async () => {
  const { sheets, tabs } = fakeSheet({
    Overrides: [
      ["post_id", "role", "byline", "real_name", "", "notes"],
      ["8", "", "Other Pen", "Cleo Drawer", "no heading", "ours", "", "far"],
    ],
  });

  await changeCredits(
    sheets,
    [change({ now: people("Sam Second") })],
    "signed",
  );

  expect(tabs.Overrides).toEqual([
    ["post_id", "role", "byline", "real_name", "", "notes", "", "", "note"],
    ["8", "", "Other Pen", "Cleo Drawer", "no heading", "ours", "", "far", ""],
    ["7", "writer", "Penn Name", "Sam Second", "", "", "", "", "signed"],
  ]);
  const state = await readSheet(sheets);
  expect(state.status === "read" && state.problems).toEqual([]);
  expect(state.status === "read" && state.overrides[1]?.note).toBe("signed");
});

test("the first write to a missing tab creates it with a header", async () => {
  const { sheets, tabs } = fakeSheet({});

  await setIgnored(sheets, 42, true, "a quiz");

  expect(tabs.Ignored).toEqual([
    ["post_id", "names", "note"],
    ["42", "", "a quiz"],
  ]);
});

test("ignoring twice leaves one row, and restoring removes it", async () => {
  const { sheets, tabs } = fakeSheet({});

  await setIgnored(sheets, 42, true);
  await setIgnored(sheets, 42, true);
  expect(tabs.Ignored).toHaveLength(2);

  await setIgnored(sheets, 42, false);
  expect(tabs.Ignored).toEqual([["post_id", "names", "note"]]);
});

test("different people are remembered as a pair, in either order", async () => {
  const { sheets, tabs } = fakeSheet({});

  await setDifferentPeople(sheets, ["Zed Name", "Abe Name"], true);
  await setDifferentPeople(sheets, ["Abe Name", "Zed Name"], true);

  expect(tabs.Ignored).toEqual([
    ["post_id", "names", "note"],
    ["", "Abe Name | Zed Name", ""],
  ]);
});

/* ---- labels --------------------------------------------------------------- */

const writer = (label: string) => ({ label, role: "writer" as const });
const labels = (...rows: string[][]) =>
  fakeSheet({ Labels: [["label", "role"], ...rows] });
const changing = { was: null, now: null, fromDefaults: false };

test("a label is added, changed and removed beside whatever else the tab holds", async () => {
  const { sheets, tabs } = labels(
    ["Old", "writer"],
    ["Photos by", "photographer"],
    ["Added meanwhile:", "image"],
  );

  await changeLabel(sheets, { ...changing, now: writer("Puzzle by") });
  await changeLabel(sheets, {
    ...changing,
    was: writer("Old"),
    now: writer("Words by"),
  });
  await changeLabel(sheets, { ...changing, was: writer("Puzzle by") });

  expect(tabs.Labels).toEqual([
    ["label", "role"],
    ["Words by", "writer"],
    ["Photos by", "photographer"],
    ["Added meanwhile:", "image"],
  ]);
});

test("changing a label keeps what the board typed beside it", async () => {
  const { sheets, tabs } = fakeSheet({
    Labels: [
      ["label", "role", "why"],
      ["Old", "writer", "used until 2019"],
    ],
  });

  await changeLabel(sheets, {
    ...changing,
    was: writer("Old"),
    now: writer("Words by"),
  });

  expect(tabs.Labels![1]).toEqual(["Words by", "writer", "used until 2019"]);
});

test("a label put back goes where it was", async () => {
  const { sheets, tabs } = labels(["One", "writer"], ["Three", "writer"]);

  await changeLabel(sheets, { ...changing, now: writer("Two"), at: 1 });

  expect(tabs.Labels!.slice(1).map((row) => row[0])).toEqual([
    "One",
    "Two",
    "Three",
  ]);
});

test("a label someone else changed, or already added, is a conflict", async () => {
  const { sheets, tabs } = labels(["By", "image"], ["Words by", "writer"]);
  const before = structuredClone(tabs.Labels);

  for (const [edit, why] of [
    [{ was: writer("By"), now: writer("From") }, "changed the label “By:”"],
    [{ now: writer("By") }, "“By:” is already a label"],
    [{ was: writer("Words by"), now: writer("By") }, "already a label"],
  ] as const) {
    const saving = changeLabel(sheets, { ...changing, ...edit });
    await expect(saving).rejects.toThrow(SheetConflict);
    await expect(saving).rejects.toThrow(why);
  }
  expect(tabs.Labels).toEqual(before);
});

test("the first label written brings the defaults with it, if they were what the page showed", async () => {
  const { sheets, tabs } = fakeSheet({});
  const added = { ...changing, now: writer("Riddles by") };

  await expect(changeLabel(sheets, added)).rejects.toThrow(SheetConflict);
  expect(tabs.Labels).toBeUndefined();

  await changeLabel(sheets, { ...added, fromDefaults: true });
  expect(labelsIn(await readSheet(sheets))).toEqual([
    ...DEFAULT_LABELS,
    writer("Riddles by"),
  ]);
});

test("the last label cannot be removed, which would bring the defaults back", async () => {
  const { sheets } = labels(["By", "writer"]);

  await expect(
    changeLabel(sheets, { ...changing, was: writer("By") }),
  ).rejects.toThrow("Keep at least one label");
});

/* ---- views ---------------------------------------------------------------- */

const HEADER = ["id", "page", "position", "view", "updated by", "updated at"];
const declared = (label: string) => ({ v: 1, label, title: label });
const starterOf = (...ids: string[]) =>
  ids.map((id) => ({ id, view: declared(id) }));

test("the Views tab comes through as the rows it holds, unread", async () => {
  const { sheets } = fakeSheet({
    Views: [
      ["updated at", "id", "page", "view", "position", "updated by"],
      [
        "2026-11-01T00:00:00.000Z",
        "all",
        "articles",
        "{not json",
        "1",
        "Riley",
      ],
      ["", "", "", "", "", ""],
    ],
  });

  const state = await readSheet(sheets);

  expect(state.status === "read" && state.views).toEqual([
    {
      row: 2,
      id: "all",
      page: "articles",
      position: "1",
      view: "{not json",
      updatedBy: "Riley",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
  ]);
  expect(state.status === "read" && state.tabs.views).toBe(true);
});

test("the first write on a page writes its starter views with the change, creating the tab", async () => {
  const { sheets, tabs } = fakeSheet({});

  const at = await writeViews(
    sheets,
    "people",
    { kind: "save", id: "top", view: declared("Top"), basedOn: "" },
    { starter: starterOf("everyone", "top"), who: "Riley", at: "T1" },
  );

  expect(at).toBe("T1");
  expect(tabs.Views).toEqual([
    HEADER,
    [
      "everyone",
      "people",
      "1",
      JSON.stringify(declared("everyone")),
      "Riley",
      "T1",
    ],
    ["top", "people", "2", JSON.stringify(declared("Top")), "Riley", "T1"],
  ]);
});

test("a starter copy is refused once someone has written the page", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [HEADER, ["everyone", "people", "1", "{}", "Sam", "T0"]],
  });
  const before = structuredClone(tabs.Views);

  await expect(
    writeViews(
      sheets,
      "people",
      { kind: "save", id: "everyone", view: declared("E"), basedOn: "" },
      { starter: starterOf("everyone"), who: "Riley" },
    ),
  ).rejects.toThrow(SheetConflict);
  expect(tabs.Views).toEqual(before);
});

test("a save based on an older copy of the row is a conflict, and writes nothing", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [
      HEADER,
      ["all", "articles", "1", "{}", "Sam", "T2"],
      ["everyone", "people", "1", "{}", "Sam", "T0"],
    ],
  });
  const before = structuredClone(tabs.Views);

  await expect(
    writeViews(
      sheets,
      "articles",
      { kind: "save", id: "all", view: declared("All"), basedOn: "T1" },
      { starter: null, who: "Riley" },
    ),
  ).rejects.toThrow("Someone changed this view since you opened it");
  expect(tabs.Views).toEqual(before);

  await expect(
    writeViews(
      sheets,
      "articles",
      { kind: "delete", id: "gone", basedOn: "T1" },
      { starter: null, who: "Riley" },
    ),
  ).rejects.toThrow("Someone deleted this view since you opened it");
  expect(tabs.Views).toEqual(before);
});

test("a save on the copy it was based on rewrites that row alone", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [
      ["view", "id", "page", "position", "updated by", "updated at"],
      ["{}", "all", "articles", "1", "Sam", "T0"],
      ["{}", "all", "people", "1", "Sam", "T0"],
      ["typed by hand", "", "", "", "", ""],
    ],
  });

  await writeViews(
    sheets,
    "articles",
    { kind: "save", id: "all", view: declared("All"), basedOn: "T0" },
    { starter: null, who: "Riley", at: "T1" },
  );

  expect(tabs.Views).toEqual([
    ["view", "id", "page", "position", "updated by", "updated at"],
    [JSON.stringify(declared("All")), "all", "articles", "1", "Riley", "T1"],
    ["{}", "all", "people", "1", "Sam", "T0"],
    ["typed by hand", "", "", "", "", ""],
  ]);
});

test.each(["save", "rename"] as const)(
  "a %s sent again, its first answer lost, is the same one and no conflict",
  async (kind) => {
    const { sheets, tabs } = fakeSheet({
      Views: [HEADER, ["all", "articles", "1", "{}", "Sam", "T0"]],
    });
    const send = (at: string) =>
      writeViews(
        sheets,
        "articles",
        { kind, id: "all", view: declared("All"), basedOn: "T0" },
        { starter: null, who: "Riley", at },
      );

    expect(await send("T1")).toBe("T1");
    expect(await send("T2")).toBe("T1");
    expect(tabs.Views![1]!.at(-1)).toBe("T1");
  },
);

test("a page whose rows have gone refuses a write based on them", async () => {
  const { sheets } = fakeSheet({ Views: [HEADER] });

  await expect(
    writeViews(
      sheets,
      "articles",
      { kind: "save", id: "all", view: declared("All"), basedOn: "T0" },
      { starter: null, who: "Riley" },
    ),
  ).rejects.toThrow(SheetConflict);
});

test("a new view goes last, or where it is put back; an id taken is a conflict", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [HEADER, ["all", "articles", "1", "{}", "Sam", "T0"]],
  });
  const create = (id: string, position?: number) =>
    writeViews(
      sheets,
      "articles",
      { kind: "create", id, view: declared(id), position },
      { starter: null, who: "Riley", at: "T1" },
    );

  await create("v-new");
  await create("v-back", 7);

  expect(tabs.Views!.slice(2).map((row) => row.slice(0, 3))).toEqual([
    ["v-new", "articles", "2"],
    ["v-back", "articles", "7"],
  ]);
  await expect(create("all")).rejects.toThrow(SheetConflict);
});

test("a move rewrites positions alone, and is refused if the order it saw has changed", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [
      HEADER,
      ["b", "articles", "2", "{}", "Sam", "T0"],
      ["a", "articles", "1", "{}", "Sam", "T0"],
    ],
  });
  const move = (order: string[], basedOn: string[]) =>
    writeViews(
      sheets,
      "articles",
      { kind: "reorder", order, basedOn, unreadable: [] },
      { starter: null, who: "Riley", at: "T1" },
    );

  await expect(move(["b", "a"], ["b", "a"])).rejects.toThrow(SheetConflict);
  await expect(move(["b"], ["a", "b"])).rejects.toThrow(SheetConflict);
  await move(["b", "a"], ["a", "b"]);

  expect(tabs.Views).toEqual([
    HEADER,
    ["b", "articles", "1", "{}", "Sam", "T0"],
    ["a", "articles", "2", "{}", "Sam", "T0"],
  ]);
});

test("restoring a page replaces its rows with the starter set and leaves the other page's", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [
      HEADER,
      ["mine", "articles", "1", "{}", "Sam", "T0"],
      ["everyone", "people", "1", "{}", "Sam", "T0"],
    ],
  });

  await writeViews(
    sheets,
    "articles",
    { kind: "restore" },
    { starter: starterOf("all"), who: "Riley", at: "T1" },
  );

  expect(tabs.Views).toEqual([
    HEADER,
    ["everyone", "people", "1", "{}", "Sam", "T0"],
    ["all", "articles", "1", JSON.stringify(declared("all")), "Riley", "T1"],
  ]);
});

test("a save sent again, as when its answer was lost, is the same save", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [HEADER, ["all", "articles", "1", "{}", "Sam", "T0"]],
  });
  const send = (at: string) =>
    writeViews(
      sheets,
      "articles",
      { kind: "create", id: "v-new", view: declared("New") },
      { starter: null, who: "Riley", at },
    );

  expect(await send("T1")).toBe("T1");
  expect(await send("T2")).toBe("T1");
  expect(tabs.Views).toHaveLength(3);
});

test("a move leaves out the rows the page could not read, and leaves them be", async () => {
  const { sheets, tabs } = fakeSheet({
    Views: [
      HEADER,
      ["a", "articles", "1", "{}", "Sam", "T0"],
      ["typo", "articles", "2", "{not json", "Sam", "T0"],
      ["b", "articles", "3", "{}", "Sam", "T0"],
      ["b", "articles", "4", "{}", "Sam", "T0"],
    ],
  });

  await writeViews(
    sheets,
    "articles",
    {
      kind: "reorder",
      order: ["b", "a"],
      basedOn: ["a", "b"],
      unreadable: ["typo"],
    },
    { starter: null, who: "Riley" },
  );

  expect(tabs.Views!.slice(1).map((row) => [row[0], row[2]])).toEqual([
    ["a", "2"],
    ["typo", "2"],
    ["b", "1"],
    ["b", "4"],
  ]);
});
