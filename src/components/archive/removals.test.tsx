// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Edit } from "~/lib/credits/edits";
import type { Label } from "~/lib/credits/labels";
import { SHEET_KEY } from "./archive-data";
import { useRemovals } from "./removals";

/*
  The row a removal leaves, and its Undo, over a list of labels. The Sheet
  here is an array the stubbed /api/sheet changes, and the list rereads it as
  the page does; saving.test.tsx has the real ones.
*/

const change = (was: Label | null, now: Label | null): Edit => ({
  kind: "label",
  was,
  now,
  fromDefaults: false,
});

function setUp(labels: Label[]) {
  const sheet = { labels };
  const written: Label[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const edit = JSON.parse(init.body as string) as Edit;
      if (edit.kind !== "label") throw new Error("not a label's edit");
      const { was, now } = edit;
      sheet.labels = sheet.labels.filter((l) => l.label !== was?.label);
      if (now) sheet.labels.push(now);
      written.push([...sheet.labels]);
      return Response.json({ ok: true });
    }),
  );

  function Labels() {
    const { data = [] } = useQuery({
      queryKey: SHEET_KEY,
      queryFn: () => sheet.labels,
    });
    const removals = useRemovals(data, (label) => label.label);
    return (
      <ul>
        {removals.entries.map(({ key, item, removed }) =>
          removed ? (
            removals.removedRow(key)
          ) : (
            <li key={key}>
              {item.label}
              <button
                ref={removals.focusBack(key)}
                aria-label={`Remove ${item.label}`}
                onClick={() =>
                  removals.remove(item, {
                    done: `Removed “${item.label}”`,
                    restored: `Restored “${item.label}”`,
                    undoLabel: `Undo removing ${item.label}`,
                    edit: () => change(item, null),
                    undo: () => change(null, item),
                  })
                }
              />
            </li>
          ),
        )}
        {removals.status}
      </ul>
    );
  }

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Labels />
    </QueryClientProvider>,
  );
  return { sheet, written };
}

const names = (labels: Label[]) => labels.map((l) => l.label);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("a removal is written at once and undone in its own row", async () => {
  const user = userEvent.setup();
  const { sheet } = setUp([
    { label: "Article by", role: "writer" },
    { label: "Photos by", role: "image" },
  ]);

  await user.click(await screen.findByLabelText("Remove Photos by"));
  expect(
    screen.getByText("Removed “Photos by”", { selector: "li span" }),
  ).toBeTruthy();
  await waitFor(() => expect(names(sheet.labels)).toEqual(["Article by"]));
  /* the row stays, in place, after the reread has dropped it */
  expect(
    screen.getByText("Removed “Photos by”", { selector: "li span" }),
  ).toBeTruthy();
  /* named for what it puts back, as several can be on screen at once */
  const undo = screen.getByRole("button", { name: "Undo removing Photos by" });
  expect(document.activeElement).toBe(undo);

  await user.click(undo);
  await waitFor(() =>
    expect(names(sheet.labels)).toEqual(["Article by", "Photos by"]),
  );
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Remove Photos by",
    ),
  );
  expect(screen.getByRole("status").textContent).toBe("Restored “Photos by”");
});

test("undoing one of two removals puts back only that one", async () => {
  const user = userEvent.setup();
  const { sheet, written } = setUp([
    { label: "Article by", role: "writer" },
    { label: "By", role: "writer" },
    { label: "Photos by", role: "image" },
  ]);

  /* the second removal goes out before the first one's reread arrives */
  await user.click(await screen.findByLabelText("Remove By"));
  await user.click(screen.getByLabelText("Remove Photos by"));
  await waitFor(() => expect(names(sheet.labels)).toEqual(["Article by"]));
  expect(written.map(names)).toEqual([
    ["Article by", "Photos by"],
    ["Article by"],
  ]);

  const [undoBy] = screen.getAllByText("Undo");
  await user.click(undoBy!);
  await waitFor(() =>
    expect(names(sheet.labels)).toEqual(["Article by", "By"]),
  );
  expect(
    screen.getByText("Removed “Photos by”", { selector: "li span" }),
  ).toBeTruthy();
});

test("a removed row goes after eight seconds, but not while hovered", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { sheet } = setUp([{ label: "By", role: "writer" }]);

  await user.click(await screen.findByLabelText("Remove By"));
  await waitFor(() => expect(sheet.labels).toEqual([]));
  const row = screen
    .getByText("Removed “By”", { selector: "li span" })
    .closest("li")!;
  await user.hover(row);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(
    screen.queryByText("Removed “By”", { selector: "li span" }),
  ).toBeTruthy();

  await user.unhover(row);
  await act(() => vi.advanceTimersByTimeAsync(8_000));
  expect(
    screen.queryByText("Removed “By”", { selector: "li span" }),
  ).toBeNull();
});
