// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CustomPage } from "./custom-page";

vi.mock("modern-screenshot", () => ({ domToPng: async () => "" }));

beforeEach(() =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const press = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

test("edits made beside the slides are in the form on the way back", async () => {
  render(<CustomPage />);
  await userEvent.type(field("Title"), "First title");
  await userEvent.type(field("Text"), "Body.");
  await press("Make slides");
  await userEvent.type(field("Title"), ", corrected");
  await userEvent.type(field("Article byline"), "Ada Example");
  await userEvent.type(field("Image byline"), "Bo Sample");
  await press("Back to the form");

  expect(field("Title").value).toBe("First title, corrected");
  expect(field("Article byline").value).toBe("Ada Example");
  expect(field("Image byline").value).toBe("Bo Sample");
  expect(field("Text").value).toBe("Body.");
});

test("a blank line that holds a space still parts two paragraphs", async () => {
  render(<CustomPage />);
  await userEvent.type(field("Title"), "Title");
  await userEvent.type(
    field("Text"),
    "One.{enter} {enter}Two.{enter}Still two.",
  );
  await press("Make slides");
  const slide = screen.getByRole("figure", { name: "Content slide" });
  expect([...slide.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
    "One.",
    "Two.\nStill two.",
  ]);
});

test("a file that is not a picture is turned down", async () => {
  /* jsdom draws nothing, so this stands in for the browser's own answer */
  const decode = vi.fn(async () => {
    throw new DOMException("cannot be decoded", "EncodingError");
  });
  Object.assign(HTMLImageElement.prototype, { decode });
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(<CustomPage />);
  await userEvent.upload(
    document.querySelector<HTMLInputElement>("#image")!,
    new File(["not a picture"], "a.png", { type: "image/png" }),
  );
  expect(
    await screen.findByText("That file couldn't be read as an image."),
  ).toBeTruthy();
  expect(document.querySelector("form img")).toBeNull();
});
