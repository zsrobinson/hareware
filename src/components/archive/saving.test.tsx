// @vitest-environment jsdom
/*
  Pen names, labels and problems, saved from the real pages through the
  Worker's routes to a stand-in Google: what each save leaves in the Sheet
  when the page is behind it, the network is slow, or an answer is lost.
*/

import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, expect, test, vi } from "vitest";
import { Toaster } from "~/components/ui/sonner";
import type { Edit } from "~/lib/credits/edits";
import type { Label } from "~/lib/credits/labels";
import { queryClient } from "~/lib/query-client";
import { gate } from "~/test/fake-google";
import { ArticlesPage } from "./articles";
import { ProblemsPage } from "./problems";
import { SettingsPage } from "./settings";
import { session, stubBoard } from "./stub-board";

/* invented names only: what the Sheet maps is private */

vi.mock("~/lib/log", () => ({ record: async () => {} }));
vi.mock("~/lib/admin", async () => ({
  adminAccess: (await import("./stub-board")).adminAccess,
}));

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();
const posts = [
  {
    id: 1,
    title: "Older headline",
    publishedAt: daysAgo(20),
    paragraphs: ["Article by: Penn Name", "Image Credits: Ida Imager"],
  },
  {
    id: 2,
    title: "Shared headline",
    publishedAt: daysAgo(3),
    paragraphs: [
      "Article by: Penn Name and Other Pen",
      "Image Credits: Ida Imager",
    ],
  },
];
const names = (...rows: string[][]) => ({
  Overrides: [["post_id", "role", "byline", "real_name", "note"], ...rows],
});
const labels = (...rows: string[][]) => ({
  Labels: [["label", "role"], ...rows],
});
/* Ada was Penn Name before, so article 2 offers them for it */
const ADA = ["1", "writer", "Penn Name", "Ada Example", ""];

afterEach(() => {
  toast.dismiss();
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function open(path: string, Page: () => React.ReactNode): UserEvent {
  window.history.replaceState(null, "", path);
  render(
    <>
      <Toaster />
      <Page />
    </>,
  );
  return userEvent.setup();
}
type Board = Awaited<ReturnType<typeof stubBoard>>;
const labelsIn = (board: Board) => board.rows("Labels").map((row) => row[0]);
const realNamesIn = (board: Board) =>
  board.rows("Overrides").map((row) => row[3]);
const press = async (user: UserEvent, name: string | RegExp) =>
  user.click(await screen.findByRole("button", { name }));
const toasted = async () =>
  waitFor(() => {
    const shown = document.querySelector("[data-sonner-toast]");
    expect(shown).toBeTruthy();
    return shown!.textContent;
  });
const add = (now: Label): Edit => ({
  kind: "label",
  was: null,
  now,
  fromDefaults: false,
});
async function typeLabel(user: UserEvent, label: string) {
  const box = await screen.findByRole("textbox", { name: "Label" });
  await user.clear(box);
  await user.type(box, label);
}
async function typePerson(user: UserEvent, name: string) {
  const [writers] = await screen.findAllByRole("button", {
    name: /Add someone not printed/,
  });
  await user.click(writers!);
  await user.click(screen.getByText("Someone not printed"));
  await user.type(
    await screen.findByPlaceholderText("Search or type a name"),
    name,
  );
  await user.keyboard("{Enter}");
}
/** holds the next write until it is let go */
function slowWrite(board: Board) {
  const slow = gate();
  board.google.hooks.before = (op) => (op === "put" ? slow.wait : undefined);
  return slow;
}

/* ---- behind the Sheet ----------------------------------------------------- */

test("saving who one byline is keeps who a colleague said another is", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  const ada = await screen.findByRole("button", { name: "Ada Example" });
  await board.elsewhere({
    kind: "credits",
    changes: [
      {
        postId: 2,
        role: "writer",
        byline: "Other Pen",
        was: [],
        now: [{ realName: "Bo Sample" }],
      },
    ],
  });

  await user.click(ada);
  await press(user, "Save");
  await screen.findByText(/^Saved who wrote/);

  expect(board.rows("Overrides").map((row) => row.slice(0, 4))).toEqual([
    ADA.slice(0, 4),
    ["2", "writer", "Other Pen", "Bo Sample"],
    ["2", "writer", "Penn Name", "Ada Example"],
  ]);
});

test("a byline a colleague changed first is not saved over: it says so, and shows theirs", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  const ada = await screen.findByRole("button", { name: "Ada Example" });
  await board.elsewhere({
    kind: "credits",
    changes: [
      {
        postId: 2,
        role: "writer",
        byline: "Penn Name",
        was: [],
        now: [{ realName: "Bo Sample" }],
      },
    ],
  });

  await user.click(ada);
  await press(user, "Save");

  expect(await toasted()).toMatch(
    /^Not saved: Someone changed who “Penn Name” is on article 2 meanwhile\. The page now shows what the Sheet holds/,
  );
  expect(realNamesIn(board)).toEqual(["Ada Example", "Bo Sample"]);
  expect((await screen.findAllByText("Bo Sample")).length).toBeGreaterThan(0);
});

test("adding a label keeps one a colleague added since the page opened", async () => {
  const board = await stubBoard({
    posts,
    tabs: labels(["Article by", "writer"]),
  });
  const user = open("/settings", SettingsPage);
  await typeLabel(user, "Photos by:");
  await board.elsewhere(add({ label: "Comic by", role: "image" }));

  await press(user, "Add");
  await screen.findByText("Added “Photos by:”");

  expect(labelsIn(board)).toEqual(["Article by", "Comic by", "Photos by"]);
});

test("undoing a label's edit keeps a label added after it", async () => {
  const board = await stubBoard({
    posts,
    tabs: labels(["Article by", "writer"], ["Pics by", "image"]),
  });
  const user = open("/settings", SettingsPage);
  await press(user, "Edit Pics by:");
  const form = screen.getByDisplayValue("Pics by");
  await user.clear(form);
  await user.type(form, "Photos by");
  await press(user, "Save");
  const saved = await screen.findByText("Saved “Photos by:”");
  await typeLabel(user, "Comic by:");
  await press(user, "Add");
  await screen.findByText("Added “Comic by:”");

  await user.click(
    within(saved.closest("li")!).getByRole("button", { name: "Undo" }),
  );
  await screen.findByText("Undone");

  expect(labelsIn(board)).toEqual(["Article by", "Pics by", "Comic by"]);
});

test("a label edited again after an Undo starts from what the Undo put back", async () => {
  const board = await stubBoard({ posts, tabs: labels(["By", "writer"]) });
  const user = open("/settings", SettingsPage);
  const form = () => within(screen.getByDisplayValue("By").closest("form")!);
  await press(user, "Edit By:");
  await user.click(form().getByRole("combobox", { name: "Role" }));
  await user.click(await screen.findByRole("option", { name: "Other" }));
  await press(user, "Save");
  const saved = await screen.findByText("Saved “By:”");
  expect(board.rows("Labels")).toEqual([["By", "other"]]);
  await user.click(
    within(saved.closest("li")!).getByRole("button", { name: "Undo" }),
  );
  await screen.findByText("Undone");

  await press(user, "Edit By:");

  expect(form().getByRole("combobox", { name: "Role" }).textContent).toMatch(
    /^Writing/,
  );
});

/* Penn Name writes and draws article 3, and is Bo there whatever the role */
const twoRoles = () =>
  stubBoard({
    posts: [
      {
        id: 3,
        title: "Two roles",
        publishedAt: daysAgo(3),
        paragraphs: ["Article by: Penn Name", "Image Credits: Penn Name"],
      },
    ],
    tabs: names(["3", "", "Penn Name", "Bo Sample", ""]),
  });
const resets = () =>
  screen.findAllByRole("button", { name: /^Reset to printed/ });

test("resetting both roles of a row for any role, quickly, does not bring its name back", async () => {
  const board = await twoRoles();
  const user = open("/articles?open=3", ArticlesPage);
  const [writer, image] = await resets();
  const slow = slowWrite(board);

  await user.click(writer!);
  await user.click(image!);
  slow.open();
  await screen.findByText(/^Not saved: Someone changed who “Penn Name” is/);
  expect(board.rows("Overrides").map((row) => row.slice(1, 4))).toEqual([
    ["image", "Penn Name", "Bo Sample"],
  ]);

  /* the page has caught up: one role is left to reset */
  await waitFor(async () => expect(await resets()).toHaveLength(1));
  await user.click((await resets())[0]!);
  await waitFor(() => expect(board.rows("Overrides")).toEqual([]));
});

test.each([
  ["one role", [{ role: "image" as const, now: [{ realName: "Bo Sample" }] }]],
  ["both roles", []],
])(
  "a reset from a page opened before a colleague reset %s brings no name back",
  async (_, left) => {
    const board = await twoRoles();
    const user = open("/articles?open=3", ArticlesPage);
    const [, image] = await resets();
    const on = { postId: 3, byline: "Penn Name", was: [] };
    await board.elsewhere({
      kind: "credits",
      changes: [
        { ...on, role: null, was: [{ realName: "Bo Sample" }], now: [] },
        ...left.map((change) => ({ ...on, ...change })),
      ],
    });
    const before = board.rows("Overrides");

    await user.click(image!);

    expect(await toasted()).toMatch(/^Not saved: Someone changed who/);
    expect(board.rows("Overrides")).toEqual(before);
  },
);

/* ---- one after another, quickly ------------------------------------------- */

test("a label removed and one added at once are both saved", async () => {
  const board = await stubBoard({
    posts,
    tabs: labels(["Article by", "writer"], ["By", "writer"]),
  });
  const user = open("/settings", SettingsPage);
  await typeLabel(user, "Comic by:");
  const slow = slowWrite(board);

  await press(user, "Remove By:");
  await press(user, "Add");
  slow.open();
  await screen.findByText("Added “Comic by:”");

  expect(labelsIn(board)).toEqual(["Article by", "Comic by"]);
  /* one at a time: the second read what the first wrote */
  expect(board.google.log.filter((call) => /get L|put/.test(call))).toEqual([
    "get Labels",
    "put Labels",
    "get Labels",
    "put Labels",
  ]);
});

test("undoing two removals straight after each other puts both back", async () => {
  const before = ["Article by", "By", "Photos by"];
  const board = await stubBoard({
    posts,
    tabs: labels(...before.map((label) => [label, "writer"])),
  });
  const user = open("/settings", SettingsPage);
  await press(user, "Remove By:");
  await press(user, "Remove Photos by:");
  await waitFor(() => expect(labelsIn(board)).toEqual(["Article by"]));

  const slow = slowWrite(board);
  await press(user, "Undo removing By:");
  await press(user, "Undo removing Photos by:");
  slow.open();

  await waitFor(() => expect(labelsIn(board).toSorted()).toEqual(before));
});

test("undoing the removal of both people behind one byline puts both back", async () => {
  const board = await stubBoard({
    posts,
    tabs: names(ADA, ["1", "writer", "Penn Name", "Bo Sample", "kept"]),
  });
  const user = open("/settings", SettingsPage);
  const [first] = await screen.findAllByRole("button", {
    name: "Remove Penn Name",
  });
  await user.click(first!);
  await press(user, "Remove Penn Name");
  await waitFor(() => expect(board.rows("Overrides")).toEqual([]));

  const slow = slowWrite(board);
  for (const undo of screen.getAllByRole("button", {
    name: /^Undo removing Penn Name/,
  }))
    await user.click(undo);
  slow.open();

  await waitFor(() =>
    expect(board.rows("Overrides").toSorted()).toEqual([
      ADA.slice(0, 4),
      ["1", "writer", "Penn Name", "Bo Sample", "kept"],
    ]),
  );
});

test("a role's form takes no more names while it saves, as it starts afresh after", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  await press(user, "Ada Example");
  const slow = slowWrite(board);
  await press(user, "Save");

  const [writers, images] = screen.getAllByRole("button", {
    name: /Add someone not printed/,
  }) as HTMLButtonElement[];
  expect(writers!.matches(":disabled")).toBe(true);
  expect(images!.matches(":disabled")).toBe(false);

  slow.open();
  await screen.findByText(/^Saved who wrote/);
});

test("names chosen and not saved are still there when the article is opened again", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  await press(user, "Ada Example");

  await press(user, "Older headline");
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
  );
  await press(user, "Shared headline");
  await press(user, "Save");
  const saved = await screen.findByText(/^Saved who wrote/);
  expect(realNamesIn(board)).toEqual(["Ada Example", "Ada Example"]);

  /* and saved, they are not a draft to come back on Undo */
  await user.click(
    within(saved.closest("li")!).getByRole("button", { name: "Undo" }),
  );
  await screen.findByText("Undone");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

/* ---- where focus goes ----------------------------------------------------- */

const focused = () =>
  document.activeElement?.getAttribute("aria-label") ??
  document.activeElement?.textContent;

test("closing a label's form, saved, renamed or cancelled, leaves focus on its Edit button", async () => {
  const board = await stubBoard({
    posts,
    tabs: labels(["By", "writer"], ["Pics by", "image"]),
  });
  const user = open("/settings", SettingsPage);
  await press(user, "Edit By:");
  await press(user, "Cancel");
  expect(focused()).toBe("Edit By:");

  await press(user, "Edit By:");
  await press(user, "Save");
  await screen.findByText("Saved “By:”");
  await waitFor(() => expect(focused()).toBe("Edit By:"));

  await press(user, "Edit By:");
  await user.type(screen.getByDisplayValue("By"), "line");
  await press(user, "Save");
  await screen.findByText("Saved “Byline:”");
  await waitFor(() => expect(focused()).toBe("Edit Byline:"));
  expect(labelsIn(board)).toEqual(["Byline", "Pics by"]);
});

test("a role's buttons that go when pressed leave focus on the one that stays", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  const adding = " Add someone not printed";
  await press(user, "Ada Example");
  await press(user, "Cancel");
  expect(focused()).toBe(adding);

  await press(user, "Ada Example");
  await press(user, "Save");
  await screen.findByText(/^Saved who wrote/);
  await waitFor(() => expect(focused()).toBe(adding));

  await user.click(
    screen.getAllByRole("button", { name: /Add someone not printed/ })[0]!,
  );
  await press(user, "Remove this name");
  expect(focused()).toBe(adding);

  await press(user, /Reset to printed/);
  await screen.findByText(/back to its printed bylines/);
  await waitFor(() => expect(focused()).toBe(adding));
  expect(realNamesIn(board)).toEqual(["Ada Example"]);
});

/* ---- when something fails ------------------------------------------------- */

test.each([
  ["/settings", SettingsPage, /^(Add|Edit .*|Remove .*)$/, /^Labels can't be/],
  [
    "/articles?open=2",
    ArticlesPage,
    /Add someone not printed/,
    /^Who made this can't be/,
  ],
  ["/problems", ProblemsPage, /^Ignore$/, /couldn't be read/],
])(
  "%s offers no edit while the Sheet could not be read",
  async (path, Page, edits, says) => {
    const board = await stubBoard({
      posts: [
        ...posts,
        {
          id: 3,
          title: "Uncredited headline",
          publishedAt: daysAgo(2),
          paragraphs: ["No one is credited."],
        },
      ],
      tabs: labels(["Article by", "writer"]),
    });
    open(path, Page);
    expect(
      (await screen.findAllByRole("button", { name: edits })).length,
    ).toBeGreaterThan(0);
    cleanup();
    queryClient.clear();

    board.google.hooks.before = (op) =>
      op === "get" ? new Response("busy", { status: 503 }) : undefined;
    open(path, Page);
    await screen.findByText(says);
    expect(screen.queryAllByRole("button", { name: edits })).toEqual([]);
  },
);

test("a save whose answer was lost is not called unsaved, and the page shows it", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  await press(user, "Ada Example");
  board.google.hooks.after = (op) =>
    op === "put" && new Response("backend error", { status: 503 });

  await press(user, "Save");

  expect(await toasted()).toMatch(/^HareWare can't tell whether that went/);
  expect(realNamesIn(board)).toEqual(["Ada Example", "Ada Example"]);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
  );
});

test.each([500, 502, 503, 504, 520])(
  "a %i in place of the answer is not called unsaved, as the save may have landed",
  async (status) => {
    const board = await stubBoard({ posts, tabs: names(ADA) });
    const user = open("/articles?open=2", ArticlesPage);
    await press(user, "Ada Example");
    board.net.save = () => new Response("<h1>Error</h1>", { status });

    await press(user, "Save");

    expect(await toasted()).toMatch(
      /^HareWare can't tell whether that went through .*The page now shows what the Sheet holds/,
    );
    expect(realNamesIn(board)).toEqual(["Ada Example", "Ada Example"]);
  },
);

test("a save turned away because Discord could not be asked is said to be unsaved", async () => {
  const board = await stubBoard({ posts, tabs: names(ADA) });
  const user = open("/articles?open=2", ArticlesPage);
  await press(user, "Ada Example");
  board.net.save = () =>
    Response.json({ denial: "unreachable", who: null }, { status: 503 });

  await press(user, "Save");

  expect(await toasted()).toMatch(/^Not saved: /);
});

test("rows pasted before the session ended can be saved after signing in again", async () => {
  const board = await stubBoard({ posts, tabs: names() });
  const user = open("/settings", SettingsPage);
  await press(user, /Paste rows/);
  await user.type(
    screen.getByRole("textbox", { name: "Rows" }),
    "2\twriter\tOther Pen\tBo Sample",
  );
  session.ended = true;
  await press(user, "Save rows");
  expect(await toasted()).toMatch(/^Not saved: you're signed out/);

  session.ended = false;
  await press(user, "Save rows");
  await waitFor(() => expect(realNamesIn(board)).toEqual(["Bo Sample"]));
});

/* ---- choosing a person ---------------------------------------------------- */

test("a first and last name typed and entered are that person, not one with a longer name", async () => {
  const board = await stubBoard({
    posts,
    tabs: names(["1", "writer", "Penn Name", "Ada Examplesson", ""]),
  });
  const user = open("/articles?open=2", ArticlesPage);
  await typePerson(user, "Ada Example");
  await press(user, "Save");

  await waitFor(() =>
    expect(realNamesIn(board)).toEqual(["Ada Examplesson", "Ada Example"]),
  );
});

test("a save that is never answered lets the next one go, and closing the page asks first meanwhile", async () => {
  const board = await stubBoard({
    posts,
    tabs: labels(["Art by", "image"], ["By", "writer"], ["Words by", "writer"]),
  });
  const user = open("/settings", SettingsPage);
  const leaving = () =>
    !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  await screen.findByRole("button", { name: "Remove Art by:" });
  expect(leaving()).toBe(false);
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ["setTimeout", "clearTimeout"],
  });
  board.net.save = () => new Promise(() => {});

  await press(user, "Remove Art by:");
  await waitFor(() => expect(board.sent).toHaveLength(1));
  await press(user, "Remove By:");
  expect(leaving()).toBe(true);
  expect(board.sent).toHaveLength(1);
  board.net.save = undefined;
  await vi.advanceTimersByTimeAsync(31_000);

  await waitFor(() => expect(labelsIn(board)).toEqual(["Words by"]));
  await screen.findByText(
    /^HareWare can't tell whether that went through \(no answer in 30 seconds\)/,
  );
  await waitFor(() => expect(leaving()).toBe(false));
  vi.useRealTimers();
});
