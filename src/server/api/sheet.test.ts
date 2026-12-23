import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Sheets, type Rows } from "~/lib/services/google/sheets";
import { fakeGoogle, gate, madeKey } from "~/test/fake-google";

/* invented names only: what the Sheet holds is private */

vi.mock("cloudflare:workers", () => ({ env: {} }));
const access = vi.hoisted(() => ({
  allowed: true,
  who: {
    session: { discordUserId: "42" },
    profile: { displayName: "Riley Real" },
  },
}));
vi.mock("~/lib/admin", () => ({ adminAccess: async () => access }));
const logged = vi.hoisted(() => [] as { outcome: string; summary: string }[]);
vi.mock("~/lib/log", () => ({
  record: async (_: unknown, row: { outcome: string; summary: string }) => {
    logged.push(row);
  },
}));
/* a stand-in for Google, behind the client the route asks for */
const KEY = await madeKey();
let google: ReturnType<typeof fakeGoogle>;
vi.mock("~/lib/credits/load", () => ({
  sheetsClient: () => new Sheets(KEY, "sheet"),
}));

const { POST } = await import("./sheet");

const send = (body: unknown) =>
  POST(
    new Request("https://hareware.test/api/sheet", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

const view = { v: 1, label: "All", title: "Everything" };

const OVERRIDES = ["post_id", "role", "byline", "real_name", "note"];
const VIEWS = ["id", "page", "position", "view", "updated by", "updated at"];
const viewRow = (id: string, position: number) => [
  id,
  "articles",
  String(position),
  "{}",
  "Sam Second",
  "T0",
];

function sheetOf(tabs: Record<string, Rows>, tabRows?: number) {
  google = fakeGoogle(tabs, tabRows);
  vi.stubGlobal("fetch", vi.fn(google.answer));
}
const shown = (title: string) => google.shown(title).slice(1);

/** Penn Name is this person on one article */
const credit = (postId: number, realName: string) => ({
  kind: "credits",
  changes: [
    {
      postId,
      role: "writer",
      byline: "Penn Name",
      was: [],
      now: [{ realName }],
    },
  ],
});

beforeEach(() => {
  logged.length = 0;
  sheetOf({ Overrides: [OVERRIDES], Views: [VIEWS, viewRow("all", 1)] });
});
afterEach(() => vi.unstubAllGlobals());

test("a save answers with the updated at it wrote, which the row holds", async () => {
  const response = await send({
    kind: "view-save",
    page: "articles",
    id: "all",
    view,
    basedOn: "T0",
  });

  expect(response.status).toBe(200);
  const { updatedAt } = (await response.json()) as { updatedAt: string };
  expect(shown("Views")[0]).toEqual([
    "all",
    "articles",
    "1",
    JSON.stringify(view),
    "Riley Real",
    updatedAt,
  ]);
  expect(logged).toEqual([
    expect.objectContaining({
      outcome: "ok",
      summary: "saved view all on articles",
    }),
  ]);
});

test("a save on an older copy is a 409 that says why, logged without a name", async () => {
  const response = await send({
    kind: "view-save",
    page: "articles",
    id: "all",
    view,
    basedOn: "T-older",
  });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    conflict: "Someone changed this view since you opened it",
  });
  expect(shown("Views")[0]![3]).toBe("{}");
  expect(logged).toHaveLength(1);
  expect(logged[0]!.outcome).toBe("skipped");
  expect(logged[0]!.summary).not.toContain("Riley");
});

test("a save is one read and one write, so another's cannot fall in between its writes", async () => {
  await send(credit(1, "Riley Real"));
  await send(credit(2, "Sam Second"));

  expect(google.log).toEqual([
    "token",
    "get Overrides",
    "put Overrides",
    "token",
    "get Overrides",
    "put Overrides",
  ]);
  expect(shown("Overrides").map((row) => row[3])).toEqual([
    "Riley Real",
    "Sam Second",
  ]);
});

test("a save begun once another's write has landed keeps it, though that one has not been answered", async () => {
  const written = gate();
  const answered = gate();
  google.hooks.after = (op, nth) => {
    if (op !== "put" || nth > 1) return;
    written.open();
    return answered.wait;
  };
  const first = send(credit(1, "Riley Real"));
  await written.wait;

  expect((await send(credit(2, "Sam Second"))).status).toBe(204);
  answered.open();

  expect((await first).status).toBe(204);
  expect(shown("Overrides")).toHaveLength(2);
});

test("someone else's change to the same byline is a 409, logged without a name", async () => {
  await send(credit(1, "Riley Real"));
  const response = await send(credit(1, "Sam Second"));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    conflict: "Someone else changed who “Penn Name” is on article 1 meanwhile",
  });
  expect(shown("Overrides").map((row) => row[3])).toEqual(["Riley Real"]);
  expect(logged.at(-1)!.outcome).toBe("skipped");
  expect(JSON.stringify(logged)).not.toMatch(/Riley|Sam|Penn/);
});

test("nothing is written on a read that failed", async () => {
  google.hooks.before = (op) =>
    op === "get" && new Response("busy", { status: 503 });

  const response = await send(credit(1, "Riley Real"));

  expect(response.status).toBe(502);
  expect(google.log).toEqual(["token"]);
});

test("a delete Google refused has deleted nothing, and left no view twice", async () => {
  sheetOf({ Views: [VIEWS, viewRow("all", 1), viewRow("top", 2)] });
  google.hooks.before = (op) =>
    op === "put" && new Response("no", { status: 400 });

  const response = await send({
    kind: "view-delete",
    page: "articles",
    id: "all",
    basedOn: "T0",
  });

  expect(response.status).toBe(502);
  expect(shown("Views").map((row) => row[0])).toEqual(["all", "top"]);
});

test("a write whose answer was lost is a 504, and logged as one that may have saved", async () => {
  google.hooks.after = (op) =>
    op === "put" && new Response("backend error", { status: 503 });

  const response = await send(credit(1, "Riley Real"));

  expect(response.status).toBe(504);
  expect(shown("Overrides")).toHaveLength(1);
  expect(logged).toEqual([
    expect.objectContaining({
      outcome: "failed",
      summary: "may not have saved: changed who a byline is on post 1",
    }),
  ]);
});

test("a tab with no spare rows takes one more", async () => {
  sheetOf({ Overrides: [OVERRIDES, ["1", "writer", "X", "Riley Real"]] }, 2);

  expect((await send(credit(2, "Sam Second"))).status).toBe(204);
  expect(shown("Overrides")).toHaveLength(2);
});

test("a page opened before the last deploy is told to reload, and writes nothing", async () => {
  const response = await send({
    kind: "labels",
    labels: [{ label: "By", role: "writer" }],
  });

  expect(response.status).toBe(400);
  expect(await response.text()).toContain("Reload the page");
  expect(google.log).toEqual([]);
});
