/*
  What unit tests cannot see: that the built site runs in a browser. Kept to
  the few paths that would each take the site down for somebody, so it stays
  under a minute and is worth believing when it fails.
*/

import { readdirSync, readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { PRODUCT_URL } from "~/lib/services/mixam/catalog";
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

/* a file can be missing for a moment while a deploy spreads, and a 404 carries
   the headers of the file it stands in for */
for (const missing of ["/_astro/gone.js", "/SourceSerif4-gone.woff2"])
  test(`a 404 for ${missing} is not kept`, async ({ request }) => {
    const answer = await request.get(missing);
    expect(answer.status()).toBe(404);
    const kept = answer.headers()["cache-control"];
    expect(kept).toBe("public, max-age=3600, stale-while-revalidate=31536000");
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

/* what only a stylesheet or the renderer decides, so no unit test sees it */
test("a slide keeps a list's numbers, its logo in the middle without a credit, and says a picture is missing", async ({
  page,
}) => {
  await page.route("**/api/wordpress/**", (route) =>
    route.fulfill({
      json: [
        {
          title: { rendered: "Invented List" },
          content: {
            rendered: `<p>Article by: Ada Example</p><p>First.</p><ol start="3"><li>Three</li></ol><ol style="list-style-type:upper-alpha"><li>A</li></ol><ul><li>Bullet</li></ul>`,
          },
          date: "2026-01-05T12:00:00",
          link: "https://theumdhare.com/2026/01/05/invented-list/",
          jetpack_featured_media_url:
            "https://theumdhare.com/wp-content/uploads/invented.png",
        },
      ],
    }),
  );
  await page.route("**/wp-content/uploads/**", (route) => route.abort());
  await page.goto("/generate?article=invented-list");

  const content = page.getByRole("figure", { name: "Content slide" });
  await expect(content.locator("ol").first()).toHaveCSS(
    "list-style-type",
    "decimal",
  );
  await expect(content.locator("ol").first()).toHaveAttribute("start", "3");
  await expect(content.locator("ol").last()).toHaveCSS(
    "list-style-type",
    "upper-alpha",
  );
  await expect(content.locator("ul")).toHaveCSS("list-style-type", "disc");
  await page.getByRole("button", { name: "Later paragraph" }).click();
  await expect(content.getByText("First.")).toBeHidden();
  await expect(content.getByText("Three")).toBeVisible();

  const middle = async (of: Locator) => {
    const box = (await of.boundingBox())!;
    return box.x + box.width / 2;
  };
  const title = page.getByRole("figure", { name: "Title slide" });
  expect(
    Math.abs(
      (await middle(title.locator('img[src="/hare-logo.webp"]'))) -
        (await middle(title)),
    ),
  ).toBeLessThan(2);

  await expect(page.getByRole("alert")).toContainText("A picture didn't load");
});

test("a custom post crops its picture to fit", async ({ page }) => {
  await page.goto("/custom");
  await page.getByLabel("Title").fill("Invented");
  await page.locator("#image").setInputFiles({
    name: "square.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"/>',
    ),
  });
  await expect(page.locator("form img")).toBeVisible();
  await page.getByRole("button", { name: "Make slides" }).click();
  await expect(
    page.getByRole("figure", { name: "Title slide" }).locator("img").first(),
  ).toHaveCSS("object-fit", "cover");
});

/* a read that fails is asked again before the page says so, which is after
   "loads without an error" has looked: these look for what was read */
test("the newsletter lists the latest articles", async ({ page }) => {
  await page.goto("/email");
  await expect(
    page.frameLocator("iframe").getByText("Invented Squirrel Elected").first(),
  ).toBeVisible();
});

/* the page itself asks what Mixam offers, and its JavaScript takes that answer
   rather than asking again */
test("Print Pricing shows Mixam's price, and asks its options once", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.goto("/print");
  await expect(page.getByText("$1,234.00").first()).toBeVisible();
  expect(asked.filter((url) => url === PRODUCT_URL)).toHaveLength(1);
  expect(readFileSync("dist/client/print.html", "utf8")).toContain(PRODUCT_URL);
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
