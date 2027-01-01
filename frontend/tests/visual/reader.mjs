// Run against a published PDF on the local app, without E2E account seeding.
// node tests/visual/reader.mjs http://localhost:3000/subject/math/module-1/sample
import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const url = new URL(process.argv[2]);
const output = "artifacts/ui-review/reader";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});

try {
  const page = await browser.newPage({ hasTouch: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const toolbar = page.locator("header").filter({ has: button("Zoom preset") });
  const canvas = page.locator(".react-pdf__Page canvas").first();
  const pane = page.locator(".overflow-auto").filter({ has: canvas }).last();
  const overflow = (element) => element.evaluate((el) => el.scrollWidth - el.clientWidth);

  async function checkFit() {
    await expect(canvas).toBeVisible({ timeout: 20000 });
    await expect(toolbar).toHaveCSS("height", "48px");
    await expect.poll(() => overflow(toolbar)).toBe(0);
    await expect.poll(() => overflow(pane)).toBe(0);
    await expect.poll(() => overflow(page.locator("html"))).toBe(0);
  }

  for (const [width, height] of [
    [320, 700], [390, 844], [768, 1024], [1024, 768], [1280, 800], [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => document.fonts.ready);
    await checkFit();
    const initialUrl = page.url();
    const breadcrumb = page.getByRole("navigation", { name: "breadcrumb" });
    if (width < 768) {
      const parent = new URL(".", initialUrl).pathname.replace(/\/$/, "");
      await expect(breadcrumb.getByRole("link")).toHaveAttribute("href", parent);
      await expect.poll(() => overflow(breadcrumb)).toBe(0);
      const jump = toolbar.getByLabel("Jump to page");
      const next = button("Next Page");
      const pageCount = Number((await toolbar.locator("form span").innerText()).replace("/", "").trim());
      if (pageCount > 1) {
        await jump.fill(String(pageCount - 1));
        await jump.blur();
        await next.tap();
        await expect(jump).toHaveValue(String(pageCount));
        await expect(next).toBeDisabled();
        await button("Previous Page").tap();
        await expect(jump).toHaveValue(String(pageCount - 1));
        await expect(next).toBeEnabled();
      }
    } else {
      await expect(breadcrumb.getByRole("link", { name: "Subjects" })).toBeVisible();
      await expect(breadcrumb.locator('[aria-current="page"]')).toBeVisible();
    }
    if (width < 1024) {
      const actions = page.getByRole("toolbar", { name: "Document study actions" });
      const trigger = actions.getByRole("button", { name: "Study AI" });
      await trigger.click();
      await expect(page.getByRole("dialog", { name: "Study AI" })).toBeVisible();
      await expect(button("Close panel")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(button("Close panel")).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(page).toHaveURL(initialUrl);
      await checkFit();
    } else {
      await expect(button("Download document")).toBeVisible();
      await button("Study AI").click();
      await button("Close Study AI").click();
      await expect(button("Study AI")).toBeVisible();
      await checkFit();
      await button("Study AI").click();
      await expect(button("Close Study AI")).toBeVisible();
      await checkFit();
    }
    await button("Use dark page mode").click();
    await expect(page.locator(".pdf-page-dark").first()).toBeVisible();
    await button("Use light page mode").click();
    for (const name of ["150%", "Fit to width"]) {
      await button("Zoom preset").click();
      await page.getByRole("menuitem", { name, exact: true }).click();
      if (name === "150%") await expect.poll(() => overflow(pane)).toBeGreaterThan(0);
      else await checkFit();
    }
    await page.keyboard.press("Control+f");
    const search = page.getByRole("textbox", { name: "Search document text" });
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await expect(page).toHaveURL(initialUrl);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${output}/${width}.png`, fullPage: true });
    console.log(`Passed ${width}x${height}`);
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
