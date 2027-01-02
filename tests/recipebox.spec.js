const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('rb-preserve-local') === '1') sessionStorage.removeItem('rb-preserve-local');
    else localStorage.clear();
    localStorage.setItem('rb-theme', 'light');
  });
  await page.goto('/');
  await expect(page.locator('#importer')).toBeVisible();
});

test('app starts without uncaught JavaScript errors', async ({ page }) => {
  await page.addInitScript(() => {
    window.__recipeBoxErrors = [];
    window.addEventListener('error', event => window.__recipeBoxErrors.push(event.message || 'window error'));
    window.addEventListener('unhandledrejection', event => window.__recipeBoxErrors.push(String(event.reason || 'unhandled rejection')));
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /Ein Reel/i })).toBeVisible();
  expect(await page.evaluate(() => window.__recipeBoxErrors)).toEqual([]);
});

test('layout stays within common phone, tablet and desktop widths', async ({ page }, testInfo) => {
  const widths = [320, 360, 375, 390, 414, 430, 600, 768, 820, 900, 1024, 1280, 1440, 1920];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(60);
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth
    }));
    expect(dimensions.document, `horizontal overflow at ${width}px: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.body, `body overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport + 1);
    if ([320, 390, 768, 1024, 1440].includes(width)) {
      await page.screenshot({ path: testInfo.outputPath(`layout-${width}.png`), fullPage: true });
    }
  }
});


test('AI import buttons have equal columns and consistent spacing', async ({ page }) => {
  const layout = await page.locator('.ai-panel .actions').evaluate(el => {
    const buttons = [...el.children].map(node => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    return { gap: getComputedStyle(el).columnGap, buttons };
  });
  expect(layout.buttons).toHaveLength(2);
  expect(layout.buttons[0].width).toBeCloseTo(layout.buttons[1].width, 0);
  expect(layout.buttons[0].height).toBeCloseTo(layout.buttons[1].height, 0);
  expect(parseFloat(layout.gap)).toBeGreaterThanOrEqual(10);
  const analyze = await page.locator('#analyze').evaluate(el => ({ marginTop: parseFloat(getComputedStyle(el).marginTop), width: el.getBoundingClientRect().width }));
  expect(analyze.marginTop).toBeGreaterThanOrEqual(10);
  expect(analyze.width).toBeGreaterThan(layout.buttons[0].width);
});

test('settings tab offers default portions and keeps them for new recipes', async ({ page }) => {
  await page.locator('[data-page="settings"]').click();
  await expect(page.locator('#settings h1')).toHaveText('Einstellungen');
  await page.locator('#defaultServings').selectOption('4');
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await expect(page.locator('#servings')).toHaveValue('4');
  await expect(page.locator('#sourceServingsDisplay')).toHaveText('4');
});


test('language setting switches the interface between German and English', async ({ page }) => {
  await page.locator('[data-page="settings"]').click();
  await page.locator('#appLanguage').selectOption('en');
  await expect(page.locator('#settings h1')).toHaveText('Settings');
  await expect(page.locator('[data-page="recipes"] span')).toHaveText('Recipes');
  await page.locator('#appLanguage').selectOption('de');
  await expect(page.locator('#settings h1')).toHaveText('Einstellungen');
});

test('US and metric units convert recipe amounts and keep automatic portion scaling', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Unit conversion');
  await page.locator('#sourceServings').fill('2');
  await page.locator('#servings').fill('4');
  await page.locator('#baseIngredients').evaluate(el => { el.value = '200 g flour\n2 eggs\n250 ml milk'; });
  await page.locator('#servings').dispatchEvent('input');
  await page.locator('#form').evaluate(el => el.requestSubmit());
  await page.locator('[data-page="settings"]').click();
  await page.locator('#unitSystem').selectOption('us');
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#cards [data-edit]').first().click();
  await expect(page.locator('#ingredients')).toHaveValue(/14[.,]11 oz flour/);
  await expect(page.locator('#ingredients')).toHaveValue(/4 eggs/);
  await expect(page.locator('#ingredients')).toHaveValue(/2[.,]11 cups milk/);
  await page.locator('[data-page="settings"]').click();
  await page.locator('#unitSystem').selectOption('metric');
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#cards [data-edit]').first().click();
  await expect(page.locator('#ingredients')).toHaveValue(/400 g flour/);
  await expect(page.locator('#ingredients')).toHaveValue(/4 eggs/);
  await expect(page.locator('#ingredients')).toHaveValue(/500 ml milk/);
});
test('settings remain responsive on narrow phone and desktop widths', async ({ page }) => {
  await page.locator('[data-page="settings"]').click();
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth }));
    expect(dimensions.document, 'settings overflow at '+width+'px').toBeLessThanOrEqual(dimensions.viewport + 1);
    const selects = await page.locator('#appLanguage, #unitSystem, #defaultServings').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().width));
    expect(selects.every(w => w > 0 && w <= width)).toBeTruthy();
  }
});


test('buttons keep balanced proportions without stretched full-row controls', async ({ page }) => {
  for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.locator('[data-page="importer"]').click();
    const importer = await page.evaluate(() => {
      const pair = [...document.querySelectorAll('.ai-panel .actions > *')].map(el => {
        const r = el.getBoundingClientRect();
        return { width:r.width, height:r.height };
      });
      const cta = document.querySelector('.ai-panel .analyze').getBoundingClientRect();
      return { pair, cta:{width:cta.width,height:cta.height}, viewport:document.documentElement.clientWidth, scroll:document.documentElement.scrollWidth };
    });
    expect(importer.scroll, 'importer horizontal overflow at '+width).toBeLessThanOrEqual(importer.viewport+1);
    expect(importer.pair[0].width).toBeCloseTo(importer.pair[1].width,0);
    expect(importer.pair[0].height).toBeCloseTo(importer.pair[1].height,0);
    expect(importer.pair[0].height).toBeLessThanOrEqual(64);
    await page.locator('[data-page="recipes"]').click();
    const addButton = await page.locator('#newRecipe').evaluate(el => ({width:el.getBoundingClientRect().width,parent:el.parentElement.getBoundingClientRect().width}));
    if(width<=520) expect(addButton.width).toBeLessThan(addButton.parent*0.9);
    await page.locator('[data-page="settings"]').click();
    const settings = await page.evaluate(() => ({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,buttons:[...document.querySelectorAll('.settings-panel button,.settings-actions>*')].map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height}))}));
    expect(settings.scroll,'settings horizontal overflow at '+width).toBeLessThanOrEqual(settings.viewport+1);
    expect(settings.buttons.every(b=>b.height<=64 && b.width<=width)).toBeTruthy();
  }
});

test('theme switch changes between light and dark', async ({ page }) => {
  await page.locator('#theme').click();
  await expect(page.locator('body')).toHaveClass(/dark/);
  await page.locator('#theme').click();
  await expect(page.locator('body')).not.toHaveClass(/dark/);
});

test('create, search, favourite and delete a recipe', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Test-Gnocchi');
  await page.locator('#category').selectOption({ label: 'Hauptgericht' });
  await page.locator('#servings').fill('2');
  await page.locator('#ingredients').fill('400 g Gnocchi\n200 g Tomaten');
  await page.locator('#steps').fill('Alles kochen.\nServieren.');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();
  await expect(page.locator('#cards')).toContainText('Test-Gnocchi');
  await page.locator('#search').fill('Gnocchi');
  await expect(page.locator('#cards')).toContainText('Test-Gnocchi');
  await page.locator('#cards [data-fav]').click();
  await page.locator('.tabs [data-filter="fav"]').click();
  await expect(page.locator('#cards')).toContainText('Test-Gnocchi');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#cards [data-del]').click();
  await expect(page.locator('#cards')).not.toContainText('Test-Gnocchi');
});

test('recipe form uses a category dropdown and keeps the source link hidden', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await expect(page.locator('#category')).toHaveJSProperty('tagName', 'SELECT');
  await expect(page.locator('#category option')).toContainText(['Hauptgericht', 'Beilage', 'Dessert']);
  await expect(page.locator('#url')).toBeHidden();
  await expect(page.locator('.portion-fields')).toContainText('Original / Gewünscht');
  await expect(page.locator('#sourceServings')).toBeHidden();
  await expect(page.locator('#sourceServingsDisplay')).toHaveText('2');
  await expect(page.locator('#servings')).toHaveValue('2');
  await expect(page.locator('#ingredients')).toBeVisible();
  await expect(page.locator('#baseIngredients')).toBeHidden();
  await expect(page.locator('#ingredientsHeading')).toContainText('Zutaten für 2 Portionen');
  await expect(page.locator('.steps-editor')).toContainText('Zubereitung');
});

test('edited converted ingredients remain editable and are saved as the new recipe quantities', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Editierbare Mengen');
  await page.locator('#sourceServings').evaluate(el => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#servings').fill('4');
  await page.locator('#baseIngredients').evaluate(el => { el.value = '200 g Nudeln\n100 g Tomaten'; });
  await page.locator('#servings').dispatchEvent('input');
  await expect(page.locator('#ingredients')).toHaveValue(/400 g Nudeln/);
  await page.locator('#ingredients').fill('450 g Nudeln\n200 g Tomaten');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();
  await page.locator('#cards [data-edit]').click();
  await expect(page.locator('#ingredients')).toHaveValue('450 g Nudeln\n200 g Tomaten');
});
test('weekly plan and shopping list render selected recipes', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Meal Prep Test');
  await page.locator('#sourceServings').evaluate(el => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#servings').fill('4');
  await page.locator('#ingredients').fill('250 g Reis\n1 Dose Bohnen');
  await page.locator('#steps').fill('Kochen.');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();

  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Zweites Meal Prep');
  await page.locator('#sourceServings').evaluate(el => { el.value = '4'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#servings').fill('2');
  await page.locator('#ingredients').fill('300 g Reis');
  await page.locator('#steps').fill('Aufwärmen.');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();

  await page.locator('[data-page="week"]').click();
  await page.locator('#weekChoices input[type="checkbox"]').nth(0).check();
  await page.locator('#weekChoices input[type="checkbox"]').nth(1).check();
  await expect(page.locator('#shopping')).toContainText('550 g Reis');
  await expect(page.locator('#shopping')).toContainText('Bohnen');
});

test('unknown original servings do not trigger invented ingredient scaling', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Rezept ohne Portionsangabe');
  await page.locator('#sourceServings').evaluate(el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#servings').fill('2');
  await page.locator('#ingredients').fill('250 g Reis');
  await page.locator('#steps').fill('Kochen.');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();

  await page.locator('#cards [data-edit]').click();
  await page.locator('#servings').fill('4');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();

  await page.locator('[data-page="week"]').click();
  await page.locator('#weekChoices input[type="checkbox"]').first().check();
  await expect(page.locator('#shopping')).toContainText('250 g Reis');
  await expect(page.locator('#shopping')).not.toContainText('500 g Reis');
});

test('AI import handles a successful mocked response without calling paid services', async ({ page }) => {
  await page.route('https://recipebox-ai.bager-bin.workers.dev/**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      recipe: { title: 'Mock-Rezept', category: 'Test', servings: 2, ingredients: '2 Tomaten\n1 EL Öl', steps: 'Schneiden.\nBraten.', notes: '', imageTimestampSeconds: 0 }
    })
  }));
  await page.locator('#socialUrl').fill('https://www.youtube.com/shorts/abcdefghijk');
  await page.locator('#analyze').click();
  await expect(page.locator('#name')).toHaveValue('Mock-Rezept');
  await expect(page.locator('#ingredients')).toHaveValue(/2 Tomaten/);
});

test('share target is declared and service worker handles incoming shares', async ({ page }) => {
  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBeTruthy();
  const data = await manifest.json();
  expect(data.share_target.action).toBe('./share-target/');
  expect(data.share_target.method).toBe('POST');
  expect(data.share_target.params.files[0].accept).toContain('video/*');
  const sw = await (await page.request.get('/sw.js')).text();
  expect(sw).toContain("request.method === 'POST'");
  expect(sw).toContain("endsWith('/share-target/')");
});

test('Instagram share receiver remains available without exposing caption controls', async ({ page }) => {
  await expect(page.locator('#captionText')).toBeHidden();
  await expect(page.getByText('Direkt aus Instagram teilen', { exact: true })).toHaveCount(0);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.share_target.action).toBe('./share-target/');
  expect(manifest.share_target.method).toBe('POST');
  expect(manifest.share_target.params.files[0].accept).toContain('video/*');
});
test('recipe detail opens inside the app with styling and a working back button', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Cremige Test-Gnocchi');
  await page.locator('#sourceServings').evaluate(el => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#servings').fill('2');
  await page.locator('#ingredients').fill('400 g Gnocchi\n200 ml Sahne');
  await page.locator('#steps').fill('Gnocchi kochen.\nMit Sahne vermengen.');
  await page.getByRole('button', { name: 'Rezept speichern' }).click();
  await page.locator('#cards [data-open]').click();
  await expect(page.locator('#recipeDetail')).toBeVisible();
  await expect(page.locator('#recipeDetail')).toContainText('Cremige Test-Gnocchi');
  await expect(page.locator('#recipeDetail')).toContainText('400 g Gnocchi');
  await expect(page.locator('#recipeDetail')).toContainText('Gnocchi kochen.');
  await expect(page.locator('#detailBack')).toBeVisible();
  await page.locator('#detailBack').click();
  await expect(page.locator('#recipes')).toBeVisible();
  await expect(page.locator('#cards')).toContainText('Cremige Test-Gnocchi');
});

test('changing desired portions recalculates ingredient quantities in preview and recipe detail', async ({ page }) => {
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#newRecipe').click();
  await page.locator('#name').fill('Portions-Test');
  await page.locator('#sourceServings').evaluate(el => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('#servings').fill('2');
  await page.locator('#ingredients').fill('400 g Gnocchi\n200 ml Sahne');
  await page.locator('#steps').fill('Kochen.');
  await expect(page.locator('#ingredients')).toHaveValue(/400 g Gnocchi/);
  await page.locator('#servings').fill('4');
  await expect(page.locator('#ingredients')).toHaveValue(/800 g Gnocchi/);
  await expect(page.locator('#ingredients')).toHaveValue(/400 ml Sahne/);
  await page.getByRole('button', { name: 'Rezept speichern' }).click();
  await page.locator('#cards [data-open]').click();
  await expect(page.locator('#recipeDetail')).toContainText('800 g Gnocchi');
  await page.locator('#detailServings').fill('1');
  await page.locator('#detailServings').press('Enter');
  await expect(page.locator('#recipeDetail')).toContainText('200 g Gnocchi');
  await expect(page.locator('#recipeDetail')).toContainText('100 ml Sahne');
});

test('brand emblem and cinematic intro are present and intro only runs once per tab session', async ({ page }) => {
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator('#recipeboxIntro')).toBeVisible();
  await expect(page.locator('#recipeboxIntro img')).toHaveAttribute('src', './icon.svg');
  await page.waitForTimeout(2700);
  await expect(page.locator('#recipeboxIntro')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#recipeboxIntro')).toHaveCount(0);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.icons.some(icon => icon.src === './icon.svg')).toBeTruthy();
});


test('recipes without an extracted original portion count still scale automatically from the two-portion baseline', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('recipebox-local-v1', JSON.stringify({
      recipes: [{ id: 'legacy-no-portions', title: 'Rezept ohne erkannte Portionen', servings: 2, ingredients: '200 g Nudeln\n100 ml Sahne', steps: 'Kochen.' }],
      week: [],
      checked: []
    }));
    sessionStorage.setItem('rb-preserve-local', '1');
  });
  await page.reload();
  await page.locator('[data-page="recipes"]').click();
  await page.locator('#cards [data-open]').click();
  await expect(page.locator('#recipeDetail')).toContainText('200 g Nudeln');
  await page.locator('#detailServings').fill('4');
  await page.locator('#detailServings').dispatchEvent('change');
  await expect(page.locator('#recipeDetail')).toContainText('400 g Nudeln');
  await expect(page.locator('#recipeDetail')).toContainText('200 ml Sahne');
});
