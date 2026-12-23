// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { catalogOf } from "~/lib/services/mixam/catalog";
import { inventedProduct } from "~/lib/services/mixam/invented-product";
import { PrintOptions } from "./print-options";
import { startOf } from "./print-state";

afterEach(cleanup);

test("a quantity over the most Mixam prints is the most, not its first digits", async () => {
  const catalog = catalogOf(inventedProduct);
  let copies = 0;
  function Page() {
    const [choice, setChoice] = useState(() => startOf(catalog));
    copies = choice.copies;
    return (
      <PrintOptions catalog={catalog} choice={choice} onChange={setChoice} />
    );
  }
  render(<Page />);
  const box = screen.getByLabelText<HTMLInputElement>("Quantity");
  await userEvent.clear(box);
  await userEvent.type(box, `${catalog.copies.max * 2}`);
  expect(copies).toBe(catalog.copies.max);
  await userEvent.tab();
  expect(box.value).toBe(String(catalog.copies.max));
});
