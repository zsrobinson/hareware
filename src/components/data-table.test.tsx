// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { DataTable } from "./data-table";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const chosen = (
  row: { getValue: (id: string) => unknown },
  id: string,
  value: string[],
) => value.includes(row.getValue(id) as string);

test("Copy table pastes the rows as filtered and sorted without a column someone hid, guarding every cell", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  render(
    <DataTable
      csv="invented"
      columns={[
        { accessorKey: "name", header: "Name" },
        { accessorKey: "secret", header: "Hidden" },
        { accessorKey: "count", header: "Count" },
        { accessorKey: "kind", header: "Kind", filterFn: chosen },
      ]}
      facets={[{ id: "kind", label: "Kind" }]}
      picked={{ secret: false, kind: false }}
      sorting={[{ id: "count", desc: true }]}
      data={[
        { name: "Hidden Person", secret: "private", count: 3, kind: "b" },
        { name: "=Example", secret: "private", count: 1, kind: "a" },
        { name: "Ada\tExample", secret: "private", count: 2, kind: "a" },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Kind" }));
  await user.click(await screen.findByRole("menuitemcheckbox", { name: "a" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: /^Copy table/ }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "Name\tCount\nAda Example\t2\n'=Example\t1",
    ),
  );
});

test("a facet's button says its choice", async () => {
  const user = userEvent.setup();
  render(
    <DataTable
      csv="invented"
      columns={[
        { accessorKey: "name", header: "Name" },
        { accessorKey: "outcome", header: "Outcome", filterFn: chosen },
      ]}
      facets={[{ id: "outcome", label: "Outcome" }]}
      data={[
        { name: "Ada Example", outcome: "Failed" },
        { name: "Bo Sample", outcome: "Announced" },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Outcome" }));
  await user.click(
    await screen.findByRole("menuitemcheckbox", { name: "Failed" }),
  );
  await user.keyboard("{Escape}");
  expect(
    await screen.findByRole("button", { name: "Outcome: Failed" }),
  ).toBeTruthy();
});

test("a table narrowed to nothing offers no copy or download", async () => {
  const user = userEvent.setup();
  render(
    <DataTable
      csv="invented"
      columns={[{ accessorKey: "name", header: "Name", filterFn: () => false }]}
      facets={[{ id: "name", label: "Name" }]}
      data={[{ name: "Ada Example" }]}
    />,
  );
  const buttons = [/^Copy table/, "Download CSV"].map((name) =>
    screen.getByRole<HTMLButtonElement>("button", { name }),
  );
  expect(buttons.map((button) => button.disabled)).toEqual([false, false]);

  await user.click(screen.getByRole("button", { name: "Name" }));
  await user.click(
    await screen.findByRole("menuitemcheckbox", { name: "Ada Example" }),
  );
  expect(buttons.map((button) => button.disabled)).toEqual([true, true]);
});

test("a narrow table leaves its lesser columns out of view, never out of a copy", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const table = (sort: string) => (
    <DataTable
      csv="invented"
      columns={["name", "a", "b", "c"].map((id) => ({
        id,
        accessorKey: id,
        header: id,
        size: 100,
      }))}
      drop={["c", "b", "a"]}
      picked={{ b: false }}
      sorting={[{ id: sort, desc: false }]}
      data={[{ name: "Ada Example", a: 1, b: 2, c: 3 }]}
    />
  );
  const shown = () =>
    screen.getAllByRole("columnheader").map((cell) => cell.textContent);

  width.mockReturnValue(320);
  const view = render(table("name"));
  expect(shown()).toEqual(["name", "a", "c"]);
  width.mockReturnValue(220);
  view.rerender(table("name"));
  expect(shown()).toEqual(["name", "a"]);
  /* what it is sorted by stays, and the next goes instead */
  view.rerender(table("c"));
  expect(shown()).toEqual(["name", "c"]);

  await user.click(screen.getByRole("button", { name: /^Copy table/ }));
  /* c or a is only out of room; b was hidden by hand */
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith("name\ta\tc\nAda Example\t1\t3"),
  );
  width.mockRestore();
});

test("a page is kept while its rows are redrawn or saved, and left when others are chosen", async () => {
  const user = userEvent.setup();
  const people = Array.from({ length: 55 }, (_, i) => ({
    name: `Invented ${String(i).padStart(2, "0")}`,
  }));
  /* each draw hands over a new sorting, as the archive's tables do */
  const table = (data: { name: string }[], search = "") => (
    <DataTable
      csv="invented"
      columns={[{ accessorKey: "name", header: "Name" }]}
      sorting={[{ id: "name", desc: false }]}
      chosenBy={{ search }}
      data={data}
    />
  );
  const { rerender } = render(table(people));
  const next = screen.getByRole("button", { name: "Next" });
  await user.click(next);
  await user.click(next);
  expect(screen.getByText("51–55 of 55")).toBeTruthy();
  /* at the last page there is no next, and the keyboard keeps its place */
  expect(document.activeElement).toBe(next);
  expect(next.getAttribute("aria-disabled")).toBe("true");
  await user.click(next);

  rerender(table(people));
  expect(screen.getByText("51–55 of 55")).toBeTruthy();
  /* a save that takes the last page's rows away */
  rerender(table(people.slice(0, 49)));
  expect(screen.getByText("26–49 of 49")).toBeTruthy();
  rerender(table(people.slice(0, 49), "invented"));
  expect(screen.getByText("1–25 of 49")).toBeTruthy();
});
