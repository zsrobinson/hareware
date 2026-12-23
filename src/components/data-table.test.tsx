// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { DataTable } from "./data-table";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("Copy table pastes visible columns in the filtered sort order, guarding every cell", async () => {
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
      ]}
      hidden={["secret"]}
      sorting={[{ id: "count", desc: true }]}
      data={[
        { name: "Hidden Person", secret: "private", count: 3 },
        { name: "=Example", secret: "private", count: 1 },
        { name: "Ada\tExample", secret: "private", count: 2 },
      ]}
    />,
  );
  await user.type(
    screen.getByRole("searchbox", { name: "Search the table" }),
    "Example",
  );
  await user.click(screen.getByRole("button", { name: /^Copy table/ }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "Name\tCount\nAda Example\t2\n'=Example\t1",
    ),
  );
});

test("a facet's button says its choice, and nothing left to copy cannot be copied", async () => {
  const user = userEvent.setup();
  render(
    <DataTable
      csv="invented"
      columns={[
        { accessorKey: "name", header: "Name" },
        {
          accessorKey: "outcome",
          header: "Outcome",
          filterFn: (row, id, value: string[]) =>
            value.includes(row.getValue(id)),
        },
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

  await user.type(screen.getByRole("searchbox"), "Nobody at all");
  for (const name of [/^Copy table/, "Download CSV"])
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name }).disabled,
    ).toBe(true);
});
