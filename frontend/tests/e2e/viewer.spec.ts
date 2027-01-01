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
    const checkShare = async () => {
      const copy = page.getByRole('menuitem', { name: 'Copy link' });
      const whatsapp = page.getByRole('menuitem', { name: 'Share on WhatsApp' });
      await expect(copy).toBeHidden();
      await expect(whatsapp).toBeHidden();
      await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
      await expect(copy).toBeInViewport({ ratio: 1 });
      await expect(whatsapp).toBeInViewport({ ratio: 1 });
    };
    await checkShare();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);

    await toolbar.getByRole('button', { name: 'Open in fullscreen reader' }).click();
    const readerDialog = page.getByRole('dialog', { name: /Reading / });
    await expect(readerDialog).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Document breadcrumb' })).toHaveCount(0);
    const controls = readerDialog.locator('header[aria-label="Fullscreen reader controls"]');
    await expect(controls.getByRole('button', { name: /minimap|outline|pen tool|split view|bookmarks|sticky note|highlight|go back/i })).toHaveCount(0);
    await controls.getByRole('button', { name: 'More reader actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Download' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toBeVisible();
    await checkShare();
    await page.keyboard.press('Escape');
    await expect(readerDialog).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();

    await page.keyboard.press('?');
    await expect(page.getByRole('region', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(readerDialog).toBeHidden();

    for (const width of [320, 390, 510]) {
      await page.setViewportSize({ width, height: 844 });
      await more.click();
      for (const [button, item] of [['Open document search', 'Find in document'], ['Download document', 'Download']]) {
        const onToolbar = await toolbar.getByRole('button', { name: button }).isVisible();
        await expect(page.getByRole('menuitem', { name: item, exact: true })).toBeVisible({ visible: !onToolbar });
      }
      await checkShare();
      await page.keyboard.press('Escape');
    }

    await page.setViewportSize({ width: 320, height: 740 });
    await more.click();
    await page.getByRole('menuitem', { name: 'Fullscreen' }).click();
    await expect(controls).toBeVisible();
    await expect.poll(() => controls.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await controls.getByRole('button', { name: 'More reader actions' }).click();
    await checkShare();
    await page.keyboard.press('Escape');
    await controls.getByRole('button', { name: 'Zoom preset' }).click();
    await page.getByRole('menuitem', { name: '150%' }).click();
    await controls.getByRole('button', { name: 'Open document search' }).click();
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await controls.getByRole('button', { name: 'Exit fullscreen reader' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(toolbar).toHaveCSS('height', '48px');
    await expect.poll(() => toolbar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await expect(toolbar.getByRole('button', { name: 'Open document search' })).toBeHidden();
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Fullscreen' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Share', exact: true })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Find in document' }).click();
    await expect(search).toBeFocused();
    await page.getByRole('button', { name: 'Close document search' }).click();
    await expect(search).toBeHidden();
  });
});

test('desktop reading space allows manual expansion and mobile uses the same study suggestions', async ({ page }) => {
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
  const panel = page.getByRole('complementary', { name: 'Document study panel' });
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Study AI", exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Study AI' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: /Discussion/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close Study AI' }).click();
  await expect(page.getByRole('button', { name: 'Study AI', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Study AI' }).click();
  await expect(panel.getByRole('button', { name: 'Close Study AI' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Close sidebar', exact: true })).toBeVisible();
  const desktopSuggestions = panel.getByRole('group', { name: 'Suggested questions' });
  await expect(desktopSuggestions.getByRole('button')).toHaveCount(3);
  await expect(desktopSuggestions.getByRole('button', { name: /Give me 2 MCQs and 1 short answer/ })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = page.getByRole('toolbar', { name: 'Document study actions' }).getByRole('button', { name: 'Study AI' });
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: 'Study AI' });
  await expect(drawer).toBeVisible();
  const mobileSuggestions = drawer.getByRole('group', { name: 'Suggested questions' });
  await expect(mobileSuggestions.getByRole('button')).toHaveCount(3);
  await expect(mobileSuggestions.getByRole('button', { name: /Give me 2 MCQs and 1 short answer/ })).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Data retention and privacy details' })).toHaveCount(1);
  await expect(drawer.getByRole('button', { name: /Discussion/ })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Close panel' }).click();
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('shared page links open the requested PDF page', async ({ page }) => {
  const path = process.env.PLAYWRIGHT_TEST_PDF_PATH;
  test.skip(!path, 'Set PLAYWRIGHT_TEST_PDF_PATH to a published PDF with multiple pages.');
  await page.goto(`${path!.split('#')[0]}#page=2`);
  const toolbar = page.locator('header[aria-label="Document reader controls"]');
  await expect(page.locator('.react-pdf__Page canvas').first()).toBeVisible({ timeout: 20000 });
  test.skip(await toolbar.getByText('/ 1', { exact: true }).isVisible(), 'The published PDF must have at least two pages.');
  const jump = toolbar.getByRole('textbox', { name: 'Jump to page' });
  await expect(jump).toHaveValue('2');
  await page.evaluate(() => { window.location.hash = 'page=1'; });
  await expect(jump).toHaveValue('1');
  await expect(page.getByText(/^(Discuss( \(\d+\))?|Ask Community)$/)).toBeVisible();
});
