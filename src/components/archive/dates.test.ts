import { expect, test } from "vitest";
import { formatDate, formatMonth } from "./dates";

test("a date is the campus's day, whichever way it is given", () => {
  /* 9pm the evening before, in College Park */
  expect(formatDate("2026-11-07T02:00:00Z")).toBe("Nov 6, 2026");
  expect(formatDate("2026-11-07")).toBe("Nov 7, 2026");
  expect(formatMonth("2026-11-01")).toBe("Nov 2026");
  expect(formatMonth("2026-10-31T23:00:00Z")).toBe("Oct 2026");
});
