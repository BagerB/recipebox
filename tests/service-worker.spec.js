const { test, expect } = require('@playwright/test');

test('service worker receives a shared video file and stores it locally', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'The installed-PWA share receiver is validated in Chromium.');
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  try {
    await page.goto(baseURL + '/tests/sw-client.html');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });

    const result = await page.evaluate(async () => {
      const form = new FormData();
      form.append('title', 'RecipeBox share test');
      form.append('text', 'https://www.instagram.com/reel/example/');
      form.append('url', 'https://www.instagram.com/reel/example/');
      form.append('media', new File([new Uint8Array([0, 1, 2, 3])], 'shared-video.mp4', { type: 'video/mp4' }));

      const response = await fetch('./share-target/', { method: 'POST', body: form });
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('recipebox-share', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const item = await new Promise((resolve, reject) => {
        const request = db.transaction('inbox', 'readonly').objectStore('inbox').get('latest');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return {
        finalUrl: response.url,
        title: item?.title,
        text: item?.text,
        fileName: item?.file?.name,
        fileType: item?.file?.type,
        fileSize: item?.file?.size
      };
    });

    expect(result.finalUrl).toContain('?shared=1');
    expect(result.title).toBe('RecipeBox share test');
    expect(result.text).toContain('instagram.com/reel/example');
    expect(result.fileName).toBe('shared-video.mp4');
    expect(result.fileType).toBe('video/mp4');
    expect(result.fileSize).toBe(4);

    await page.goto(baseURL + '/?shared=1');
    await expect(page.locator('#analysisStatus')).toContainText('Geteiltes Video wurde übernommen');
    await expect(page.locator('#socialUrl')).toHaveValue('https://www.instagram.com/reel/example/');
  } finally {
    await context.close();
  }
});

test('deployed AI worker answers CORS preflight and validates input without calling Gemini', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One live smoke check is sufficient.');
  const endpoint = 'https://recipebox-ai.bager-bin.workers.dev/';
  const origin = 'https://bagerb.github.io';

  const preflight = await request.fetch(endpoint, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type'
    }
  });
  expect(preflight.status()).toBe(204);
  expect(preflight.headers()['access-control-allow-origin']).toBe(origin);

  const invalid = await request.post(endpoint, {
    headers: { Origin: origin },
    data: { url: 'not-a-valid-url' }
  });
  expect(invalid.status()).toBe(400);
  expect(invalid.headers()['access-control-allow-origin']).toBe(origin);
  const payload = await invalid.json();
  expect(payload.error).toContain('gültige URL');
});

test('deployed Gemini worker extracts a recipe from Instagram caption text', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real Gemini smoke test is sufficient.');
  test.setTimeout(90000);
  const endpoint = 'https://recipebox-ai.bager-bin.workers.dev/';
  const origin = 'https://bagerb.github.io';
  const response = await request.post(endpoint, {
    headers: { Origin: origin },
    data: {
      url: 'https://www.instagram.com/reel/recipebox-smoke-test/',
      text: 'Zutaten: 200 g Nudeln, 2 Tomaten, 1 EL Olivenöl. Zubereitung: Nudeln kochen. Tomaten würfeln und in Olivenöl anbraten. Nudeln untermischen und servieren.'
    },
    timeout: 80000
  });
  const responseText = await response.text();
  expect(response.status(), responseText).toBe(200);
  const payload = JSON.parse(responseText);
  expect(payload.recipe?.title).toBeTruthy();
  expect(payload.recipe?.ingredients).toContain('Nudeln');
  expect(payload.recipe?.steps).toContain('Nudeln');
});


test('Android share receiver also finds a URL shared in the title field', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Android-style share payload is validated in Chromium.');
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  try {
    await page.goto(baseURL + '/tests/sw-client.html');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    await page.evaluate(async () => {
      const form = new FormData();
      form.append('title', 'https://www.instagram.com/reel/DhN2uALTjb8/');
      form.append('text', 'Shared from Instagram');
      await fetch('./share-target/', { method: 'POST', body: form });
    });
    await page.goto(baseURL + '/?shared=1');
    await expect(page.locator('#socialUrl')).toHaveValue('https://www.instagram.com/reel/DhN2uALTjb8/');
  } finally {
    await context.close();
  }
});

test('deployed worker checks public Instagram metadata for real Reel examples', async ({ request }, testInfo) => {
  test.setTimeout(120000);
  test.skip(testInfo.project.name !== 'chromium-desktop', 'One real Instagram metadata check is sufficient.');
  const endpoint = 'https://recipebox-ai.bager-bin.workers.dev/';
  const origin = 'https://bagerb.github.io';
  const examples = [
    'https://www.instagram.com/reel/DhN2uALTjb8/',
    'https://www.instagram.com/p/fA9uwTtkSN/'
  ];
  for (const url of examples) {
    const response = await request.post(endpoint, {
      headers: { Origin: origin },
      data: { url, inspectInstagram: true },
      timeout: 45000
    });
    const body = await response.text();
    expect(response.status(), body).toBe(200);
    const payload = JSON.parse(body);
    expect(payload.instagramMetadata).toBeTruthy();
    console.log('Instagram metadata check', url, JSON.stringify({
      title: payload.instagramMetadata.title,
      captionAvailable: !!payload.instagramMetadata.caption,
      captionSource: payload.instagramMetadata.captionSource,
      oembedAvailable: payload.instagramMetadata.oembedAvailable,
      embedAvailable: payload.instagramMetadata.embedAvailable,
      imageAvailable: !!payload.instagramMetadata.imageUrl
    }));
    if (url === examples[0]) {
      const automatic = await request.post(endpoint, {
        headers: { Origin: origin },
        data: { url },
        timeout: 60000
      });
      const automaticBody = await automatic.text();
      console.log('Instagram URL-only import result', automatic.status(), automaticBody.slice(0, 1200));
      expect([200, 422]).toContain(automatic.status());
      if (automatic.status() === 200) {
        const imported = JSON.parse(automaticBody);
        expect(imported.recipe?.ingredients).toBeTruthy();
        expect(imported.recipe?.steps).toBeTruthy();
      }
    }
  }
});
