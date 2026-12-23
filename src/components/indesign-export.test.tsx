// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { queryClient } from "~/lib/query-client";
import { InDesignExport } from "./indesign-export";
import { recentQuery } from "./queries";

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

test("with no article named, recent ones open in this tool", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  queryClient.setQueryData(recentQuery(1).queryKey, {
    articles: [
      {
        link: "https://theumdhare.com/2026/11/22/an-invented-headline/",
        title: "An invented headline",
        date: "Nov 22",
      },
    ],
    pages: 2,
  } as never);
  render(<InDesignExport />);
  expect(
    screen
      .getByRole("link", { name: "An invented headline" })
      .getAttribute("href"),
  ).toBe("/magazine?article=an-invented-headline");
  expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe(
    "/magazine?page=2",
  );
});
