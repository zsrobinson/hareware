// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { saveCsv } from "./save-file";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("a CSV saved in the evening is named for today, not tomorrow", () => {
  /* 9pm Eastern on the 9th, already the 10th in UTC */
  vi.useFakeTimers({ now: new Date("2026-11-10T02:00:00Z") });
  URL.createObjectURL = () => "blob:invented";
  let saved = "";
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved = this.download;
  });
  saveCsv("articles", ["Title"], [["An invented headline"]]);
  expect(saved).toBe("articles-2026-11-09.csv");
});
