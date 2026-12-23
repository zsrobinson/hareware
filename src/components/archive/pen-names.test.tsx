// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { buildArchive, type SourcePost } from "~/lib/credits/archive";
import type { Edit } from "~/lib/credits/edits";
import { DEFAULT_LABELS } from "~/lib/credits/labels";
import type { Named, Override } from "~/lib/credits/sheet";
import { ArticlePanel, type Drafts } from "./articles";
import { PenNames } from "./settings-pen-names";

/* invented names only: what the Sheet maps is private */

const post = (id: number, byline: string): SourcePost => ({
  id,
  publishedAt: `2026-10-0${id}T10:00:00Z`,
  link: `https://theumdhare.com/${id}/`,
  title: `Post ${id}`,
  categoryIds: [103],
  paragraphs: [`Article by: ${byline}`, "Image Credits: Ida Imager"],
  prose: { words: 0, paragraphs: [] },
});

const answered = (postId: number): Override => ({
  postId,
  role: "writer",
  byline: "Penn Name",
  realName: "Riley Real",
  note: "",
});

const archiveOf = (overrides: Override[]) =>
  buildArchive({
    posts: [post(1, "Penn Name"), post(2, "Penn Name"), post(3, "Penn Name")],
    categories: new Map([[103, "News"]]),
    sheet: {
      status: "read",
      overrides,
      unscoped: [],
      ignored: [],
      labels: null,
      views: [],
      problems: [],
      tabs: { overrides: true, labels: true, ignored: true, views: true },
    },
    labels: DEFAULT_LABELS,
    fetchedAt: "2026-10-05T00:00:00Z",
  });

/* the stubbed /api/sheet records each edit the page sends */
function renderWith(ui: ReactNode) {
  const sent: Edit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string) as Edit);
      return Response.json({ ok: true });
    }),
  );
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return sent;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Panel({ archive }: { archive: ReturnType<typeof archiveOf> }) {
  const [drafts, setDrafts] = useState<Drafts>({});
  return (
    <ArticlePanel
      article={archive.articles[2]!}
      archive={archive}
      drafts={drafts}
      setDrafts={setDrafts}
      onClose={() => {}}
    />
  );
}
const panel = (overrides: Override[]) =>
  renderWith(<Panel archive={archiveOf(overrides)} />);

/* one byline on one article, and who it was and is */
const change = (
  postId: number | null,
  role: string | null,
  byline: string | null,
  was: Named[],
  now: Named[],
) => ({ postId, role, byline, was, now });
const riley = { realName: "Riley Real" };
const sam = { realName: "Sam Second" };

test("a pen name printed again offers who it was, and saves only on this article", async () => {
  const sent = panel([answered(1), answered(2)]);

  expect(screen.getByText(/on 2 articles/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Riley Real" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(sent).toEqual([
    {
      kind: "credits",
      changes: [
        change(3, "writer", "Penn Name", [], [{ realName: "Riley Real" }]),
      ],
    },
  ]);
});

test("a real person under a name once used as a pen name can be said so", async () => {
  const sent = panel([answered(1)]);

  await userEvent.click(
    screen.getByRole("button", { name: "Not a pen name here" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(sent).toEqual([
    {
      kind: "credits",
      changes: [
        change(3, "writer", "Penn Name", [], [{ realName: "Penn Name" }]),
      ],
    },
  ]);
});

test("a save sends what was changed, and not the two people behind another byline", async () => {
  const sent = panel([
    { ...answered(3) },
    { ...answered(3), realName: "Sam Second" },
  ]);

  await userEvent.click(
    screen.getAllByRole("button", { name: /Add someone not printed/ })[0]!,
  );
  /* an empty row is no one, and no change */
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(sent).toEqual([]);

  await userEvent.click(
    screen.getAllByRole("button", { name: /Add someone not printed/ })[0]!,
  );
  await userEvent.click(screen.getByText("Someone not printed"));
  await userEvent.type(
    await screen.findByPlaceholderText("Search or type a name"),
    "Cleo Drawer{Enter}",
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(sent).toEqual([
    {
      kind: "credits",
      changes: [change(3, "writer", null, [], [{ realName: "Cleo Drawer" }])],
    },
  ]);
});

const rows = (text: string) => text.replaceAll(" | ", "\t");

test("pasted rows are checked against the articles, and saved per article", async () => {
  const archive = archiveOf([]);
  const sent = renderWith(<PenNames archive={archive} reloadButton={null} />);

  await userEvent.click(screen.getByRole("button", { name: /Paste rows/ }));
  await userEvent.type(
    screen.getByRole("textbox"),
    rows(
      [
        "post_id | role | byline | real_name | note",
        "2 | writer | Penn Name | Riley Real, Jr. | back-fill",
        "2 | Image | Ida Imager | Cleo Drawer",
        "2 | writer | Someone Else | Sam Second",
        "9 | writer | Penn Name | Riley Real",
      ].join("\n"),
    ),
  );

  expect(screen.getByText("2 to save · 2 skipped")).toBeTruthy();
  expect(
    screen.getByText("Line 4 skipped: “Post 2” does not print “Someone Else”"),
  ).toBeTruthy();
  expect(
    screen.getByText("Line 5 skipped: no published article is 9"),
  ).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Save rows" }));
  expect(sent).toEqual([
    {
      kind: "credits",
      changes: [
        change(
          2,
          "writer",
          "Penn Name",
          [],
          [{ realName: "Riley Real, Jr.", note: "back-fill" }],
        ),
        change(2, "image", "Ida Imager", [], [{ realName: "Cleo Drawer" }]),
      ],
    },
  ]);
  /* what was skipped stays, to fix and paste again */
  await screen.findByText(
    "Line 1 skipped: “Post 2” does not print “Someone Else”",
  );
});

test("an old every-article row shows where it would go, and leaves answered articles alone", async () => {
  const archive = buildArchive({
    ...{
      posts: [post(1, "Penn Name"), post(2, "Penn Name")],
      categories: new Map([[103, "News"]]),
      labels: DEFAULT_LABELS,
      fetchedAt: "2026-10-05T00:00:00Z",
    },
    sheet: {
      status: "read",
      overrides: [{ ...answered(2), realName: "Sam Second" }],
      unscoped: [
        { byline: "Penn Name", role: null, realName: "Riley Real", note: "" },
      ],
      ignored: [],
      labels: null,
      views: [],
      problems: [],
      tabs: { overrides: true, labels: true, ignored: true, views: true },
    },
  });
  const sent = renderWith(<PenNames archive={archive} reloadButton={null} />);

  await userEvent.click(
    screen.getByRole("button", { name: "Set on 1 article" }),
  );
  expect(screen.getByText("Post 1 · Writing")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Set on these" }));

  expect(sent).toEqual([
    {
      kind: "credits",
      changes: [
        change(null, null, "Penn Name", [{ ...riley, note: "" }], []),
        change(1, "writer", "Penn Name", [], [riley]),
      ],
    },
  ]);
});

test("old rows for different roles are set role by role, each with its own name", async () => {
  const both = (id: number): SourcePost => ({
    ...post(id, "Penn Name"),
    paragraphs: ["Article by: Penn Name", "Image Credits: Penn Name"],
  });
  const writer = {
    byline: "Penn Name",
    role: "writer" as const,
    realName: "Riley Real",
    note: "",
  };
  const image = {
    byline: "Penn Name",
    role: "image" as const,
    realName: "Sam Second",
    note: "",
  };
  const archive = buildArchive({
    posts: [both(1)],
    categories: new Map([[103, "News"]]),
    labels: DEFAULT_LABELS,
    fetchedAt: "2026-10-05T00:00:00Z",
    sheet: {
      status: "read",
      overrides: [],
      unscoped: [writer, image],
      ignored: [],
      labels: null,
      views: [],
      problems: [],
      tabs: { overrides: true, labels: true, ignored: true, views: true },
    },
  });
  const sent = renderWith(<PenNames archive={archive} reloadButton={null} />);

  await userEvent.click(
    screen.getByRole("button", { name: "Set on 1 article" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Set on these" }));

  expect(sent).toEqual([
    {
      kind: "credits",
      changes: [
        change(null, "writer", "Penn Name", [{ ...riley, note: "" }], []),
        change(null, "image", "Penn Name", [{ ...sam, note: "" }], []),
        change(1, "writer", "Penn Name", [], [riley]),
        change(1, "image", "Penn Name", [], [sam]),
      ],
    },
  ]);
});
