// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "~/lib/query-client";
import { fromPost } from "~/lib/services/wordpress/scrape-article";
import { InstagramPosts } from "./instagram-posts";
import { articleQuery } from "./queries";

vi.mock("modern-screenshot", () => ({ domToPng: async () => "" }));

beforeEach(() => {
  window.history.replaceState(null, "", "/generate?article=invented");
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

function open(html: string) {
  queryClient.setQueryData(
    articleQuery("invented").queryKey,
    fromPost({
      title: { rendered: "Invented" },
      content: { rendered: html },
      date: "2026-09-05T12:00:00",
      link: "https://theumdhare.com/2026/09/05/invented/",
    }),
  );
  render(<InstagramPosts />);
}

test("credits are shown as printed, and never as markup", () => {
  open(
    `<p>Article by: &lt;img src=x onerror=alert(1)&gt;</p><p>Body.</p><p>Image Credits: Ada Example &amp; Bo Sample</p>`,
  );
  const slide = screen.getByRole("figure", { name: "Title slide" });
  expect(slide.textContent).toContain("<img src=x onerror=alert(1)>");
  expect(slide.querySelector("[onerror]")).toBeNull();
  expect(slide.textContent).toContain("Ada Example & Bo Sample");
  expect(screen.getByLabelText<HTMLInputElement>("Image byline").value).toBe(
    "Ada Example & Bo Sample",
  );
});
