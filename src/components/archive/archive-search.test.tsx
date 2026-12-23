// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queryClient } from "~/lib/query-client";
import { ArticlesPage } from "./articles";
import { stubArchive } from "./stub-archive";

/*
  The search box shows a letter before the table behind it is drawn again, so
  for a moment the two differ. Whatever is done in that moment, they must end
  up agreeing, with nothing typed lost.
*/

const post = (id: number, title: string, by: string) => ({
  id,
  title,
  publishedAt: new Date(Date.now() - id * 86_400_000).toISOString(),
  paragraphs: [`Article by: ${by}`],
});

beforeEach(() =>
  stubArchive({
    posts: [
      post(1, "Moon found", "Ada Example"),
      post(2, "Moon lost", "Ben Sample"),
      post(3, "Pond drained", "Ada Example"),
    ],
  }),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  queryClient.clear();
  window.history.replaceState(null, "", "/");
});

async function open(address: string) {
  window.history.replaceState(null, "", address);
  render(<ArticlesPage />);
  return screen.findByRole<HTMLInputElement>("searchbox", { name: "Search" });
}

const rows = () =>
  ["Moon found", "Moon lost", "Pond drained"].filter((title) =>
    screen.queryByRole("button", { name: title }),
  );
const query = () => new URLSearchParams(window.location.search);

/* Testing Library waits for the table after every event. These are sent as a
   browser would, the next one before the table has caught up */
const caughtUp = () => new Promise<void>((done) => queueMicrotask(done));
async function type(box: HTMLInputElement, value: string) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  box.focus();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await caughtUp();
}
async function press(button: HTMLElement) {
  button.focus();
  await caughtUp();
  button.click();
}

test("letters show before the table is drawn again, which then follows them", async () => {
  const box = await open("/articles");
  expect(rows()).toHaveLength(3);
  await type(box, "m");
  await type(box, "moon");
  expect(box.value).toBe("moon");
  expect(rows()).toHaveLength(3);

  await waitFor(() => expect(rows()).toEqual(["Moon found", "Moon lost"]));
  expect(box.value).toBe("moon");
  expect(query().get("q")).toBe("moon");
});

test("letters typed just before another filter changes are kept", async () => {
  const box = await open("/articles?people=Ada+Example");
  expect(rows()).toEqual(["Moon found", "Pond drained"]);
  await type(box, "moon");
  await press(screen.getByRole("button", { name: /^Ada Example, remove/ }));

  await waitFor(() => expect(rows()).toEqual(["Moon found", "Moon lost"]));
  expect(box.value).toBe("moon");
  expect(query().get("q")).toBe("moon");
});

test("Reset and another view win over letters the table has not caught up with", async () => {
  for (const button of [
    () => screen.getByRole("button", { name: "Reset" }),
    () => screen.getByRole("tab", { name: "Most read" }),
  ]) {
    const box = await open("/articles?q=pond");
    expect(rows()).toEqual(["Pond drained"]);
    await type(box, "moon");
    await press(button());

    await waitFor(() => expect(box.value).toBe(""));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(query().has("q")).toBe(false);
    cleanup();
  }
});

test("a search taken back to nothing shows every article", async () => {
  const box = await open("/articles?q=pond");
  expect(rows()).toEqual(["Pond drained"]);
  await userEvent.clear(box);
  await waitFor(() => expect(rows()).toHaveLength(3));
  expect(box.value).toBe("");
  expect(query().has("q")).toBe(false);
});
