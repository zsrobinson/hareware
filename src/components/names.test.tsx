// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, expect, test } from "vitest";
import { TitleSlide } from "./title-slide";
import { Slider } from "./ui/slider";

afterEach(cleanup);

/* what a screen reader is told of the parts that draw no words */

test("a slider is named by its label", () => {
  render(<Slider aria-label="Title size" value={[20]} min={16} max={48} />);
  /* by its element: base ui hides it until it is measured, as jsdom cannot */
  expect(
    document.querySelector("input[type=range]")!.getAttribute("aria-label"),
  ).toBe("Title size");
});

test("the slide's pictures are decoration, not read out by their file names", () => {
  const { container } = render(
    <TitleSlide
      imageURI="data:image/png;base64,"
      ref={createRef<HTMLDivElement>()}
    />,
  );
  const pictures = [...container.querySelectorAll("img")];
  expect(pictures).toHaveLength(2);
  for (const picture of pictures) expect(picture.getAttribute("alt")).toBe("");
});
