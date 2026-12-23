/*
  What unit tests cannot see: that the built site runs in a browser. Kept to
  the few paths that would each take the site down for somebody, so it stays
  under a minute and is worth believing when it fails.
*/

import { readdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, PHOTO, test } from "./network";

/* read off the build, so a page added later is covered without a line here */
const PAGES = readdirSync("dist/client")
  .filter((file) => file.endsWith(".html"))
  .map((file) => `/${file.replace(/\.html$/, "")}`);

/** hydrated, and done asking for things */
async function settled(page: Page) {
  /* Astro takes `ssr` off an island as it hydrates. The phone's menu waits
     for a phone */
  await expect(
    page.locator("astro-island[ssr]:not([client=media])"),
  ).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

for (const path of PAGES)
  test(`${path} loads without an error`, async ({ page }) => {
    await page.goto(path);
    await settled(page);
    await expect(page.getByRole("heading").first()).toBeVisible();
  });

test("the front door and an unknown address are answered as in production", async ({
  page,
}) => {
  const home = await page.goto("/");
  expect(new URL(page.url()).pathname).toBe("/generate");
  expect(home?.headers()["content-security-policy"]).toContain("base-uri");

  const missing = await page.goto("/no-such-page");
  expect(missing?.status()).toBe(404);
});

/* how the build groups its files once put the table library in one every page
   needs, a sixth of what each downloaded */
test("a page without a table does not download the table library", () => {
  const scripts = new Set(
    readFileSync("dist/client/words.html", "utf8").match(
      /\/_astro\/[\w.-]+\.js/g,
    ),
  );
  expect(scripts.size).toBeGreaterThan(5);
  for (const script of scripts)
    expect(
      readFileSync(`dist/client${script}`, "utf8").includes("getCoreRowModel"),
      script,
    ).toBe(false);
});

test("Instagram Posts makes images of an article's slides", async ({
  page,
}) => {
  await page.goto("/generate");
  await page.getByRole("link", { name: "Invented Squirrel Elected" }).click();

  const slide = page.getByRole("figure", { name: "Title slide" });
  await expect(slide).toContainText("Invented Squirrel Elected");
  await expect(slide).toContainText("Ada Example");
  await expect(slide).toContainText("Bo Sample");
  await expect(
    page.getByRole("figure", { name: "Content slide" }),
  ).toContainText("COLLEGE PARK — Something entirely invented took place.");

  /* the saved image: full size, and with the photo in it, which goes missing
     without an error when the renderer cannot read it */
  const image = slide.locator('img[src^="data:image/png"]');
  await expect(image).toBeVisible();
  const saved = await image.evaluate(async (img: HTMLImageElement, photo) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(img, 0, 0);
    const at = context.getImageData(canvas.width / 2, 100, 1, 1).data;
    return {
      width: canvas.width,
      photo: photo.every((value, i) => Math.abs(value - at[i]!) < 8),
    };
  }, PHOTO);
  expect(saved).toEqual({ width: 4 * 384, photo: true });
});

/* a read that fails is asked again before the page says so, which is after
   "loads without an error" has looked: these look for what was read */
test("the newsletter lists the latest articles", async ({ page }) => {
  await page.goto("/email");
  await expect(
    page.frameLocator("iframe").getByText("Invented Squirrel Elected").first(),
  ).toBeVisible();
});

test("Print Pricing shows Mixam's price", async ({ page }) => {
  await page.goto("/print");
  await expect(page.getByText("$1,234.00").first()).toBeVisible();
});

test("a board page refuses someone signed out", async ({ page }) => {
  await page.goto("/articles");
  await expect(
    page.getByRole("heading", { name: "Editorial Board only" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Sign in with Discord" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test.describe("signed in", () => {
  test.use({ signedIn: true });

  test("the archive draws, with real names for pen names", async ({ page }) => {
    await page.goto("/articles");
    const table = page.getByRole("table");
    await expect(table).toContainText("Imaginary Bridge Opens");
    await expect(table).toContainText("Riley Real");

    await page.getByRole("link", { name: "People", exact: true }).click();
    await expect(page).toHaveURL(/\/people/);
    await expect(page.getByRole("table")).toContainText("Ada Example");
    await settled(page);
  });

  /* the panel's step in the history is one Astro's router passes over */
  test("on a phone, Back from another page returns to the panel left open", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/articles");
    await page.getByRole("button", { name: "Imaginary Bridge Opens" }).click();
    const panel = page.getByRole("complementary");
    await panel.getByRole("link", { name: "Riley Real" }).click();
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText("People");

    await page.goBack();
    await expect(heading).toHaveText("Articles");
    await expect(panel).toContainText("Imaginary Bridge Opens");
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(heading).toHaveText("Articles");
  });
});
