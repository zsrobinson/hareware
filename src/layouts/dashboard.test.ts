// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, test } from "vitest";

/* the layout's own inline script, the only one in it with a body */
const fold = () => {
  const layout = readFileSync(`${import.meta.dirname}/dashboard.astro`, "utf8");
  return layout.match(/<script is:inline>([^]*?)<\/script>/)![1]!;
};
const SHELL = '<div id="shell" data-state="expanded"></div>';
const state = (page: Document) => page.getElementById("shell")!.dataset.state;

afterEach(() => {
  document.cookie = "sidebar_state=; path=/; max-age=0";
});

test("a folded sidebar is folded as the page is parsed, and in the next page before it is swapped in", () => {
  document.cookie = "sidebar_state=false; path=/";
  document.body.innerHTML = SHELL;
  window.eval(fold());
  expect(state(document)).toBe("collapsed");

  const newDocument = new DOMParser().parseFromString(SHELL, "text/html");
  document.dispatchEvent(
    Object.assign(new Event("astro:before-swap"), { newDocument }),
  );
  expect(state(newDocument)).toBe("collapsed");
});

test("an open sidebar stays open", () => {
  document.cookie = "sidebar_state=true; path=/";
  document.body.innerHTML = SHELL;
  window.eval(fold());
  expect(state(document)).toBe("expanded");
});
