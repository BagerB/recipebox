const { test, expect } = require('@playwright/test');

const viewports = [
  { width: 320, height: 640 },
  { width: 360, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 600, height: 900 },
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 }
];

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#importer')).toBeVisible();
  // Avoid service-worker activation reloads while interacting with the form.
  await page.evaluate(async () => {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready.catch(() => null);
      if (registration) await registration.unregister();
    }
  });
});

for (const viewport of viewports) {
  test(`responsive layout at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(100);
    const metrics = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth
    }));
    expect(metrics.document, 'Document must not overflow horizontally').toBeLessThanOrEqual(metrics.viewport + 1);
    expect(metrics.body, 'Body must not overflow horizontally').toBeLessThanOrEqual(metrics.viewport + 1);
    await expect(page.locator('#analyze')).toBeVisible();
    await expect(page.locator('#theme')).toBeVisible();
  });
}

test('main navigation opens every app section', async ({ page }) => {
  for (const section of ['recipes', 'week', 'settings', 'importer']) {
    await page.locator(`[data-page="${section}"]`).click();
    await expect(page.locator(`#${section}`)).toHaveClass(/active/);
  }
});

test('theme switch changes the appearance', async ({ page }) => {
  const before = await page.locator('body').getAttribute('class') || '';
  await page.locator('#theme').click();
  const after = await page.locator('body').getAttribute('class') || '';
  expect(after).not.toBe(before);
});

test('a recipe can be created and shown in the collection', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await expect(page.locator('#formPanel')).toBeVisible();
  await expect(page.locator('#steps')).toBeVisible();
  await page.locator('#name').fill('Playwright Testgericht');
  await page.locator('#category').fill('Test');
  await page.locator('#servings').fill('2');
  await page.locator('#ingredients').fill('200 g Nudeln\n1 EL Öl');
  await page.locator('#steps').fill('Nudeln kochen.\nMit Öl vermengen.');
  await page.locator('#form button[type="submit"]').click();
  await expect(page.locator('#cards')).toContainText('Playwright Testgericht');
});
