// @vitest-environment jsdom
/*
  The board's views, saved from the real page through the Worker's routes to
  a stand-in Google: what a save does to the Sheet, and to the page, when
  someone else is saving too, the person moves on, or an answer is lost.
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
import { queryClient } from "~/lib/query-client";
import { gate } from "~/test/fake-google";
import { SHEET_KEY } from "./archive-data";
import { ArticlesPage } from "./articles";
import { storedOf } from "./saved-views";
import { stubBoard } from "./stub-board";
import { VIEWS } from "./views";

/* invented names only: what the Sheet maps is private */

vi.mock("~/lib/log", () => ({ record: async () => {} }));
vi.mock("~/lib/admin", async () => ({
  adminAccess: (await import("./stub-board")).adminAccess,
}));

const HEADER = ["id", "page", "position", "view", "updated by", "updated at"];
const declared = (id: string, patch = {}) =>
  storedOf({ ...VIEWS.find((view) => view.id === id)!, ...patch }).view;
const row = (id: string, position: number) => [
  id,
  "articles",
  String(position),
  JSON.stringify(declared(id)),
  "Sam Second",
  "T0",
];
/** the articles page with these views in the Sheet, opened at a link */
async function open(link: string, ...ids: string[]) {
  const board = await stubBoard({
    posts: [
      {
        id: 1,
        title: "An invented headline",
        publishedAt: new Date().toISOString(),
        paragraphs: ["Article by: Ada Example"],
      },
    ],
    tabs: { Views: [HEADER, ...ids.map((id, i) => row(id, i + 1))] },
  });
  document.body.innerHTML = '<div id="page-actions"></div>';
  window.history.replaceState(null, "", link);
  render(<Toaster />);
  const page = render(<ArticlesPage />);
  await screen.findAllByRole("tab");
  const saved = () =>
    board.rows("Views").map(([id, , , view]) => ({
      id: id!,
      ...(JSON.parse(view!) as { label: string; range: string }),
    }));
  /** goes to another page, where the toasts stay */
  const leave = page.unmount;
  return { ...board, saved, leave, user: userEvent.setup() };
}

afterEach(() => {
  toast.dismiss();
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const press = async (user: UserEvent, name: string | RegExp) =>
  user.click(await screen.findByRole("button", { name }));
const inDialog = async (user: UserEvent, name: string) =>
  user.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name }),
  );
async function fromMenu(user: UserEvent, view: string, item: string) {
  await press(user, `${view}'s menu`);
  await user.click(await screen.findByRole("menuitem", { name: item }));
}
async function saveAsNew(user: UserEvent) {
  await press(user, "More ways to save");
  await user.click(
    await screen.findByRole("menuitem", { name: /Save as new view/ }),
  );
  await inDialog(user, "Save as new view");
}
const goTo = async (user: UserEvent, tab: string) => {
  await user.click(screen.getByRole("tab", { name: tab }));
  await screen.findByRole("tab", { name: tab, selected: true });
};
const openTab = () => screen.getByRole("tab", { selected: true }).textContent;
function slowWrite({ google }: { google: { hooks: { before?: unknown } } }) {
  const slow = gate();
  google.hooks.before = (op: string) => (op === "put" ? slow.wait : undefined);
  return slow;
}
const noNetwork = () => new TypeError("Failed to fetch");

/* ---- moving on while it saves --------------------------------------------- */

test("a new view saved after another tab was opened leaves that tab open", async () => {
  const board = await open("/articles?range=12m", "all", "history");
  const slow = slowWrite(board);
  await saveAsNew(board.user);
  await goTo(board.user, "History");
  slow.open();

  await screen.findByText("Saved “All copy” for everyone");
  expect(openTab()).toBe("History");
});

test("a view deleted after another tab was opened leaves that tab open", async () => {
  const board = await open("/articles?view=history", "all", "history", "top");
  const slow = slowWrite(board);
  await fromMenu(board.user, "History", "Delete");
  await inDialog(board.user, "Delete");
  const last = screen.getAllByRole("tab").at(-1)!.textContent!;
  await goTo(board.user, last);
  slow.open();

  await screen.findByText("Deleted History");
  await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
  expect(openTab()).toBe(last);
});

test("the view opened while another saved can be saved, with no conflict", async () => {
  const board = await open("/articles?range=12m", "all", "history");
  const slow = slowWrite(board);
  await press(board.user, "Save for everyone");
  await goTo(board.user, "History");
  slow.open();
  await screen.findByText("Saved All for everyone");

  await fromMenu(board.user, "History", "Rename");
  await board.user.type(
    within(await screen.findByRole("dialog")).getByRole("textbox"),
    " of it",
  );
  await inDialog(board.user, "Rename");

  await waitFor(() =>
    expect(board.saved().map((view) => view.label)).toEqual([
      "All",
      "History of it",
    ]),
  );
});

test("the offer to put dropped edits back goes when the page is left", async () => {
  const board = await open("/articles?range=12m", "all", "history");
  await fromMenu(board.user, "All", "Duplicate");
  await screen.findByText("Duplicated as All copy");
  await screen.findByText("Unsaved changes to All discarded");

  board.leave();

  await waitFor(() =>
    expect(screen.queryByText("Unsaved changes to All discarded")).toBeNull(),
  );
  expect(screen.queryByText("Duplicated as All copy")).toBeTruthy();
});

test("a conflict met after the page was left is still said", async () => {
  const board = await open("/articles?range=12m", "all");
  await board.elsewhere({
    kind: "view-save",
    page: "articles",
    id: "all",
    view: declared("all", { range: "all" }),
    basedOn: "T0",
    starter: null,
  });
  const slow = gate();
  board.net.save = () => slow.wait;
  await press(board.user, "Save for everyone");
  board.leave();
  slow.open();

  await screen.findByText(
    "Not saved: Someone changed this view since you opened it",
  );
});

/* ---- someone else's change ------------------------------------------------ */

test("a view someone deleted while it was open is saved as a new one, not over another", async () => {
  const board = await open(
    "/articles?view=history&range=12m",
    "all",
    "history",
  );
  await board.elsewhere({
    kind: "view-delete",
    page: "articles",
    id: "history",
    basedOn: "T0",
    starter: null,
  });
  await queryClient.invalidateQueries({ queryKey: SHEET_KEY });

  await screen.findByText(/^The view that was open here has been deleted/);
  await press(board.user, "Save for everyone");
  const dialog = await screen.findByRole("dialog");
  await board.user.type(within(dialog).getAllByRole("textbox")[0]!, " of mine");
  await inDialog(board.user, "Save for everyone");

  await waitFor(() => expect(board.saved()).toHaveLength(2));
  expect(board.saved()[0]).toEqual({ id: "all", ...declared("all") });
  expect(board.saved()[1]).toMatchObject({
    label: expect.stringContaining("of mine"),
    range: "12m",
  });
});

test("undoing a delete that overwrote someone's save puts back theirs", async () => {
  const board = await open("/articles?view=history", "all", "history");
  await board.elsewhere({
    kind: "view-save",
    page: "articles",
    id: "history",
    view: declared("history", { label: "Sam's recap" }),
    basedOn: "T0",
    starter: null,
  });

  await fromMenu(board.user, "History", "Delete");
  await inDialog(board.user, "Delete");
  await press(board.user, "Overwrite");
  const done = await screen.findByText("Deleted History");
  await board.user.click(
    within(done.closest("li")!).getByRole("button", { name: "Undo" }),
  );
  await screen.findByText("History is back");

  expect(board.saved().map((view) => view.label)).toEqual([
    "All",
    "Sam's recap",
  ]);
});

/* ---- when something fails ------------------------------------------------- */

test.each([
  ["Overwrite", /^Not saved: Failed to fetch/],
  ["Reload", /^Not reloaded: Failed to fetch/],
])("%s, when the Sheet can't be read for it, says so", async (choice, says) => {
  const board = await open("/articles?range=12m", "all");
  await board.elsewhere({
    kind: "view-save",
    page: "articles",
    id: "all",
    view: declared("all", { range: "all" }),
    basedOn: "T0",
    starter: null,
  });
  await press(board.user, "Save for everyone");
  const dialog = await screen.findByRole("dialog");
  board.net.read = noNetwork;

  await board.user.click(
    within(dialog).getByRole("button", { name: new RegExp(`^${choice}`) }),
  );

  await screen.findByText(says);
  expect(board.sent).toHaveLength(1);
});

test("a save whose answer was lost is confirmed from the Sheet", async () => {
  const board = await open("/articles?range=12m", "all");
  board.net.save = noNetwork;

  await press(board.user, "Save for everyone");

  await screen.findByText("Saved All for everyone");
});

test("saving a new view again, after nobody could tell, makes one view", async () => {
  const board = await open("/articles?range=12m", "all");
  board.net.save = noNetwork;
  board.net.read = noNetwork;
  await saveAsNew(board.user);
  await screen.findByText(/^Not confirmed: the answer was lost/);

  board.net.save = undefined;
  board.net.read = undefined;
  await saveAsNew(board.user);
  await screen.findByText("Saved “All copy” for everyone");

  expect(board.saved().map((view) => view.label)).toEqual(["All", "All copy"]);
});

test("a save is confirmed though a read begun before it is still on its way", async () => {
  const board = await open("/articles?range=12m", "all");
  const save = await screen.findByRole("button", { name: "Save for everyone" });
  const slow = gate();
  let reads = 0;
  board.net.read = () => (reads++ === 0 ? slow.wait : undefined);
  void queryClient.invalidateQueries({ queryKey: SHEET_KEY });
  await waitFor(() => expect(reads).toBe(1));

  await board.user.click(save);

  await screen.findByText("Saved All for everyone");
  slow.open();
  /* what that read found is older than the save, and must not replace it */
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(openTab()).toBe("All");
  expect(screen.queryByRole("tab", { name: "All, edited" })).toBeNull();
});
