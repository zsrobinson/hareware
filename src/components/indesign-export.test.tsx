// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { queryClient } from "~/lib/query-client";
import { InDesignExport } from "./indesign-export";
import { fromPost } from "~/lib/services/wordpress/scrape-article";
import { articleQuery, recentQuery } from "./queries";

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

const noMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

function open(title: string, html: string) {
  vi.stubGlobal("matchMedia", noMedia);
  window.history.replaceState(null, "", "/magazine?article=invented");
  queryClient.setQueryData(
    articleQuery("invented").queryKey,
    fromPost({
      title: { rendered: title },
      content: { rendered: html },
      date: "2026-09-05T12:00:00",
      link: "https://theumdhare.com/2026/09/05/invented/",
    }),
  );
  render(<InDesignExport />);
}

test("says which text did not make it into the file", () => {
  open(
    "Invented",
    "<p>Body.</p><figure><img src=a.png><figcaption>A caption</figcaption></figure>",
  );
  expect(document.body.textContent).toContain(
    "Some text isn't in the file (figcaption); add those parts by hand.",
  );
});

test("the title and credits are text, not markup", () => {
  open(
    "Q&#038;A with <em>The Hare</em>",
    "<p>Article by: Ada Example</p><p>Body.</p><p><em>Image Credits: Bo Sample &amp; Dee Invented</em></p>",
  );
  const field = (name: string) =>
    screen.getByLabelText<HTMLInputElement>(name).value;
  expect(field("Title")).toBe("Q&A with The Hare");
  expect(field("Image byline")).toBe("Image by Bo Sample & Dee Invented");
});

test("with no article named, recent ones open in this tool", () => {
  vi.stubGlobal("matchMedia", noMedia);
  window.history.replaceState(null, "", "/magazine");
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
