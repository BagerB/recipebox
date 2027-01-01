const { test, expect } = require('@playwright/test');

test('manual video picker works as the iPhone and Android fallback', async ({ page }) => {
  await page.goto('/');
  const input = page.locator('#videoFile');
  await expect(input).toHaveAttribute('accept', 'video/*');
  await input.setInputFiles({
    name: 'recipe-clip.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from([0, 0, 0, 24, 102, 116, 121, 112])
  });
  await expect(page.locator('#analysisStatus')).toContainText('Videodatei übernommen');
});

test('clipboard button pastes an Instagram URL into the import form', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => 'https://www.instagram.com/reel/DhN2uALTjb8/' }
    });
  });
  await page.goto('/');
  await page.locator('#pasteLink').click();
  await expect(page.locator('#socialUrl')).toHaveValue('https://www.instagram.com/reel/DhN2uALTjb8/');
  await expect(page.locator('#analysisStatus')).toContainText('Zwischenablage übernommen');
});
