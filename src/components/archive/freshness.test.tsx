// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Freshness } from "./freshness";

afterEach(cleanup);

/* a disabled button cannot hold focus, and the browser gives it to nothing */
test("Reload cannot be pressed twice, and keeps focus while it reads", () => {
  render(
    <Freshness
      source="wordpress"
      readAt={new Date().toISOString()}
      checking
      checkFailed={false}
      onRefresh={() => {}}
      compact={false}
    />,
  );
  const reload = screen.getByRole<HTMLButtonElement>("button", {
    name: "Reload from WordPress",
  });
  expect(reload.getAttribute("aria-disabled")).toBe("true");
  expect(reload.disabled).toBe(false);
});
