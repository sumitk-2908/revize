import { test, expect } from '@playwright/test';

test.describe('PDF Viewer Flow', () => {
  test('should load and display a PDF document', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const pdfPath = process.env.PLAYWRIGHT_TEST_PDF_PATH;

    if (pdfPath) {
      await page.goto(pdfPath);
    } else {
      await page.goto('/');
      const documentLink = page.locator('a[href^="/document/"]').first();
      test.skip(!await documentLink.isVisible(), 'Set PLAYWRIGHT_TEST_PDF_PATH to a published PDF route.');
      await documentLink.click();
    }

    await expect(page.locator('.react-pdf__Page canvas').first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();

    const toolbar = page.locator('header[aria-label="Document reader controls"]');
    const zoom = toolbar.getByRole('button', { name: 'Zoom preset' });
    const zoomIn = toolbar.getByRole('button', { name: 'Zoom In', exact: true });
    const zoomOut = toolbar.getByRole('button', { name: 'Zoom Out', exact: true });
    await expect(toolbar).toHaveCSS('display', 'grid');
    await expect(toolbar.getByRole('button', { name: 'Use dark page mode' })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Download document' })).toBeVisible();
    await expect(toolbar.getByRole('heading')).toHaveCount(0);
    await expect(toolbar.getByRole('slider', { name: 'Page progress' })).toHaveCount(0);
    await expect.poll(async () => {
      const [bar, preset] = await Promise.all([toolbar.boundingBox(), zoom.boundingBox()]);
      return bar && preset ? Math.abs(bar.x + bar.width / 2 - preset.x - preset.width / 2) : Infinity;
    }).toBeLessThan(1);

    const next = toolbar.getByRole('button', { name: 'Next Page', exact: true });
    const pageJump = toolbar.getByRole('textbox', { name: 'Jump to page' });
    if (await next.isEnabled()) {
      const currentPage = Number(await pageJump.inputValue());
      await next.click();
      await expect(pageJump).toHaveValue(String(currentPage + 1));
    }

    await zoomIn.click();
    await expect(zoom).toHaveText('120%');
    await zoomOut.click();
    await expect(zoom).toHaveText('100%');
    await zoom.click();
    await page.getByRole('menuitem', { name: '150%', exact: true }).click();
    await expect(zoom).toHaveText('150%');
    await zoom.click();
    await page.getByRole('menuitem', { name: 'Fit to width' }).click();
    await expect(zoom).toHaveText('100%');

    const search = page.getByRole('textbox', { name: 'Search document text' });
    await toolbar.getByRole('button', { name: 'Open document search' }).click();
    await expect(search).toBeFocused();
    await search.fill('the');
    await expect(page.getByRole('button', { name: 'Next search result' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();

    const more = toolbar.getByRole('button', { name: 'More reader actions' });
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Upvote', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Report issue' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Find in document' })).toBeHidden();
    await expect(page.getByRole('menuitem', { name: 'Fullscreen' })).toBeHidden();
    await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Share on WhatsApp' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);

    await toolbar.getByRole('button', { name: 'Open in fullscreen reader' }).click();
    const readerDialog = page.getByRole('dialog', { name: /Reading / });
    await expect(readerDialog).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Document breadcrumb' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Toggle minimap' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Toggle document outline' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download document' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();

    await page.keyboard.press('?');
    await expect(page.getByRole('region', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(readerDialog).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(toolbar).toHaveCSS('height', '48px');
    await expect.poll(() => toolbar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await expect(toolbar.getByRole('button', { name: 'Open document search' })).toBeHidden();
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Fullscreen' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Find in document' }).click();
    await expect(search).toBeFocused();
    await page.getByRole('button', { name: 'Close document search' }).click();
    await expect(search).toBeHidden();
  });
});

test('desktop reading space allows manual expansion and mobile uses the same study modes', async ({ page }) => {
  const path = process.env.PLAYWRIGHT_TEST_PDF_PATH;
  test.skip(!path, 'Set PLAYWRIGHT_TEST_PDF_PATH to a published document with the full reader layout.');
  await page.route('**/api/v1/ai/status', route => route.fulfill({
    json: { chat: true, tutor: true, grading: true, sarvam_tasks: ['rag_chat'] },
  }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path!);
  const open = page.getByRole('button', { name: 'Open sidebar', exact: true });
  await expect(open).toBeVisible();
  await open.click();
  const tabs = page.getByRole('tablist', { name: 'Reader side panel' });
  await tabs.getByRole('tab', { name: /Discussion/ }).click();
  await tabs.getByRole('tab', { name: 'Study AI' }).click();
  await expect(page.getByRole('button', { name: 'Close sidebar', exact: true })).toBeVisible();
  const starters = page.getByRole('group', { name: 'Start with this document' });
  await expect(starters.getByRole('button')).toHaveCount(4);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('toolbar', { name: 'Document study and discussion actions' })
    .getByRole('button', { name: 'Study AI' }).click();
  const drawer = page.getByRole('dialog', { name: 'Study AI' });
  await expect(drawer).toBeVisible();
  await expect(starters.getByRole('button')).toHaveCount(4);
  await expect(drawer.getByRole('button', { name: 'Data retention and privacy details' })).toHaveCount(1);
  await drawer.getByRole('button', { name: /Discussion/ }).click();
  await expect(page.getByRole('dialog', { name: 'Discussion' })).toBeVisible();
});
