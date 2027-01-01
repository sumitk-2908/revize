import { expect, test } from "@playwright/test";

for (const [width, height] of [[320, 844], [844, 390]]) {
  test(`guest sign-up fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.getByText("Join Revize", { exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Sign Up" });
    await expect(dialog).toBeVisible();
    const bounds = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        inside: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth,
        overflow: Math.max(element.scrollWidth - element.clientWidth, document.documentElement.scrollWidth - innerWidth),
      };
    });
    expect(bounds).toEqual({ inside: true, overflow: 0 });
    const submit = dialog.getByRole("button", { name: "Create Account" });
    await dialog.getByLabel("Password").focus();
    await page.keyboard.press("Tab");
    await expect(submit).toBeFocused();
    await submit.evaluate((button) => button.scrollIntoView({ block: "center" }));
    await expect(submit).toBeInViewport({ ratio: 1 });
    await submit.press("Escape");
    await expect(dialog).toBeHidden();
  });
}
