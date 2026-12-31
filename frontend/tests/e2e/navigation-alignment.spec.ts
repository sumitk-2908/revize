import { expect, test } from "@playwright/test";

test("aligns the desktop Fox and sidebar icons in both sidebar states", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const sidebar = page.getByRole("complementary", { name: "Main Desktop Navigation" });
  const toggle = page.getByRole("button", { name: /^(Open|Close) sidebar$/ });
  const fox = toggle.locator("img");
  const navIcons = sidebar.locator("a > span > svg, button > span > svg");

  async function expectAligned() {
    await expect.poll(async () => {
      const [foxBox, centers] = await Promise.all([
        fox.boundingBox(),
        navIcons.evaluateAll((icons) => icons.map((icon) => {
          const bounds = icon.getBoundingClientRect();
          return bounds.left + bounds.width / 2;
        })),
      ]);
      if (!foxBox || centers.length === 0) return Infinity;
      return Math.max(Math.abs(foxBox.x + foxBox.width / 2 - 28), ...centers.map((center) => Math.abs(center - 28)));
    }).toBeLessThan(0.5);
  }

  // The signed-out session starts collapsed once the app has hydrated.
  await expect(toggle).toHaveAccessibleName("Open sidebar", { timeout: 15_000 });
  await expect(sidebar).toHaveCSS("width", "56px");
  await expect(sidebar.getByRole("link", { name: "Discussions" })).toHaveAttribute("href", "/discussions");
  await expectAligned();

  await toggle.click();
  await expect(toggle).toHaveAccessibleName("Close sidebar");
  await expect(sidebar).toHaveCSS("width", "240px");
  await expectAligned();

  await toggle.click();
  await expect(sidebar).toHaveCSS("width", "56px");
  await expectAligned();
});

test("keeps the mobile Fox home link and exposes Discussions in More", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(page.getByRole("link", { name: "Revize home" })).toHaveAttribute("href", "/");
  await expect(page.getByRole("complementary", { name: "Main Desktop Navigation" })).toBeHidden();
  await page.getByRole("button", { name: "Open more options menu" }).click();
  const menu = page.getByRole("dialog", { name: "More options" });
  const discussions = menu.getByRole("link", { name: "Discussions" });
  await expect(discussions).toBeVisible();
  await expect(discussions).toHaveAttribute("href", "/discussions");
});
