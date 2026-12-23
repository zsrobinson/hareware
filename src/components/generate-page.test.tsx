// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useLayoutState, type LayoutState } from "~/lib/layout-state";
import { GeneratePage } from "./generate-page";

/*
  The image over each slide is what is saved, so it must always be of the
  slide as it is now. Here an "image" is the slide's own markup at the moment
  it was drawn, and drawing one takes a while, as it does in a browser.
*/

const DRAWING_MS = 200;
const PAUSE_MS = 300;
/* one drawing that takes longer than those after it */
const slow = vi.hoisted(() => ({ next: 0 }));
const drawn = vi.hoisted(() => vi.fn<(node: HTMLElement) => void>());
/* what the renderer meets while drawing a slide, by the slide */
const trouble = vi.hoisted(
  () => new Map<string, "throws" | "leaves a picture out">(),
);
vi.mock("modern-screenshot", () => ({
  domToPng: async (
    node: HTMLElement,
    options: { fetch: { placeholderImage: () => string } },
  ) => {
    drawn(node);
    const markup = node.outerHTML;
    const takes = slow.next || DRAWING_MS;
    slow.next = 0;
    await new Promise((done) => setTimeout(done, takes));
    const met = trouble.get(labelOf(node));
    if (met === "throws") throw new Error("cannot draw");
    if (met) options.fetch.placeholderImage();
    return `data:image/png,${encodeURIComponent(markup)}`;
  },
}));

const labelOf = (node: Element) =>
  node.closest("figure")!.getAttribute("aria-label")!;
const figure = (label: string) => screen.getByRole("figure", { name: label });
const image = (label: string) =>
  figure(label).querySelector("img.z-20")?.getAttribute("src") ?? null;
/* the slide itself, under its image and the "Rendering" over it */
const slide = (label: string) =>
  figure(label).querySelector(".font-serif")!.outerHTML;
const SLIDES = ["Title slide", "Content slide"];
const upToDate = () =>
  SLIDES.filter(
    (label) =>
      image(label) === `data:image/png,${encodeURIComponent(slide(label))}`,
  );

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = () => wait(PAUSE_MS + DRAWING_MS + 10);
const edit = (options: Partial<LayoutState>) =>
  act(() => useLayoutState.setState(options));

const faces = Object.assign(new EventTarget(), { ready: Promise.resolve() });
const page = (paragraphs: string[]) => (
  <GeneratePage
    defaultTitle="Invented headline"
    defaultArticleByline="Ada Example"
    defaultImageByline="Bo Sample"
  >
    {paragraphs.map((text) => (
      <p key={text}>{text}</p>
    ))}
  </GeneratePage>
);
async function open() {
  const view = render(page(["One.", "Two.", "Three."]));
  await settle();
  expect(upToDate()).toEqual(SLIDES);
  drawn.mockClear();
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(document, { fonts: faces });
});
afterEach(() => {
  cleanup();
  trouble.clear();
  useLayoutState.getState().reset();
  Reflect.deleteProperty(document, "fonts");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* two values of every option there is, so one added must be added here */
const EDITS: Record<
  Exclude<keyof LayoutState, "renderImages">,
  [string, string] | [number, number]
> = {
  textColor: ["#111111", "#222222"],
  bgColor: ["#333333", "#444444"],
  ratio: ["1/1", "9/16"],
  title: ["Another headline", "A third headline"],
  titleSize: [20, 30],
  articleByline: ["Cy Instance", "Di Specimen"],
  imageByline: ["Ed Pattern", "Flo Model"],
  bylineSize: [12, 20],
  paragraphShift: [1, 2],
};
const OPTIONS = Object.keys(EDITS) as (keyof typeof EDITS)[];

/* the second edit comes with the first, before the first is drawn, and while it
   is being drawn. One test for each pair of a gap and a first edit: together
   they outlast a test's time on a slow machine */
test.each(
  [0, 100, PAUSE_MS + DRAWING_MS / 2].flatMap((gap) =>
    OPTIONS.map((first) => ({ first, gap })),
  ),
)(
  "both images are of the slides as they are, $first edited and anything else $gap ms later",
  async ({ first, gap }) => {
    await open();
    /* always to the value it does not have */
    const change = (option: keyof typeof EDITS) => {
      const [one, other] = EDITS[option];
      const now = useLayoutState.getState()[option];
      edit({ [option]: now === one ? other : one });
    };
    for (const second of OPTIONS) {
      change(first);
      await wait(gap);
      change(second);
      await settle();
      expect(upToDate(), second).toEqual(SLIDES);
    }
  },
);

test("a drawing an edit has overtaken is thrown away, though it ends last", async () => {
  await open();
  slow.next = 2000;
  edit({ paragraphShift: 1 });
  await wait(PAUSE_MS + 10);
  expect(drawn).toHaveBeenCalledTimes(1);
  edit({ paragraphShift: 2 });
  await wait(3000);
  expect(upToDate()).toEqual(SLIDES);
});

test("an edit to one slide leaves the other's image where it is", async () => {
  await open();
  const content = image("Content slide");
  edit({ title: "Another headline" });
  expect(image("Title slide")).toBe("");
  expect(image("Content slide")).toBe(content);
  await settle();
  expect(drawn.mock.calls.map(([node]) => labelOf(node))).toEqual([
    "Title slide",
  ]);

  drawn.mockClear();
  edit({ paragraphShift: 1 });
  expect(image("Content slide")).toBe("");
  await settle();
  expect(drawn.mock.calls.map(([node]) => labelOf(node))).toEqual([
    "Content slide",
  ]);
  expect(upToDate()).toEqual(SLIDES);
});

test("images turned off and on again are of the slides as they are by then", async () => {
  await open();
  edit({ renderImages: false });
  expect(image("Title slide")).toBeNull();
  edit({ title: "Another headline", paragraphShift: 1 });
  await settle();
  edit({ renderImages: true });
  await settle();
  expect(upToDate()).toEqual(SLIDES);
});

/* nothing is edited, but the words wrap elsewhere, on either slide */
test("a font that lands late has both slides drawn again", async () => {
  await open();
  act(() => void faces.dispatchEvent(new Event("loadingdone")));
  expect(SLIDES.map(image)).toEqual(["", ""]);
  await settle();
  expect(drawn).toHaveBeenCalledTimes(2);
  expect(upToDate()).toEqual(SLIDES);
});

test("an article read again is drawn again", async () => {
  const { rerender } = await open();
  rerender(page(["One, corrected.", "Two.", "Three."]));
  await settle();
  expect(upToDate()).toEqual(SLIDES);
});

test("a picture missing from one slide is said until that slide is drawn with it", async () => {
  trouble.set("Title slide", "leaves a picture out");
  await open();
  const said = () => screen.queryByRole("alert") !== null;
  expect(said()).toBe(true);

  trouble.clear();
  edit({ paragraphShift: 1 });
  await settle();
  expect(said()).toBe(true);
  edit({ title: "Another headline" });
  await settle();
  expect(said()).toBe(false);
});

test("a slide that cannot be drawn says so, whatever becomes of the other", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await open();
  trouble.set("Title slide", "throws");
  edit({ bgColor: "#333333" });
  await settle();
  const says = (label: string) =>
    figure(label).textContent.includes("Couldn't make the image");
  expect(SLIDES.map(says)).toEqual([true, false]);
  expect(upToDate()).toEqual(["Content slide"]);

  edit({ paragraphShift: 1 });
  await settle();
  expect(SLIDES.map(says)).toEqual([true, false]);
});
