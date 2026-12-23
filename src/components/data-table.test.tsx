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
