import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const SLUGS = ['genie5', 'rifinitore', 'osguide', 'artifactum', 'nutriapp'];
const PHOTOS = JSON.parse(readFileSync('src/data/photos.json', 'utf-8'));
const SECTIONS = ['about', 'experience', 'academics', 'projects', 'skills', 'volunteering', 'contact'];

// Keep tests deterministic and offline: stub every third-party request (GitHub API,
// ORCID, contribution chart) so failures mean *our* code broke.
test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', (route) => {
    const request = route.request();
    if (request.url().startsWith(baseURL)) return route.continue();
    if (request.resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    }
    return route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: '[]',
    });
  });
});

// Fails the test on uncaught errors and on real console errors (React, CSP violations…).
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function setLang(page, lang) {
  await page.addInitScript((l) => localStorage.setItem('lang', l), lang);
}

test('home renders every section and the Now strip', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('S. Kaan Oguzkan');
  await expect(page.locator('.now-item')).toHaveCount(4);
  for (const id of SECTIONS) await expect(page.locator(`section#${id}`)).toBeAttached();
  // Research experience leads; industry roles follow.
  await expect(page.locator('.exp-org')).toHaveText([/Alkan Lab/, /JotForm/, /Look & Cash/]);
  await expect(page.locator('.exp-summary').first()).toContainText('DNA sequencing');
  expect(errors).toEqual([]);
});

for (const [lang, word] of [['tr', 'Deneyim'], ['de', 'Erfahrung']]) {
  test(`home is translated (${lang})`, async ({ page }) => {
    const errors = watchErrors(page);
    await setLang(page, lang);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('#experience .block-title')).toHaveText(word);
    expect(errors).toEqual([]);
  });
}

for (const lang of ['en', 'tr', 'de']) {
  test(`dates come from the build, not from the visitor's clock (${lang})`, async ({ page }) => {
    await setLang(page, lang);
    await page.clock.setFixedTime('2041-05-01');
    await page.goto('/');
    await expect(page.locator('.hero-index')).toHaveText(/v\.20[23]\d$/);
    const footer = page.locator('.footer-colophon');
    await expect(footer).toContainText(/© 20[23]\d S\. Kaan/);
    await expect(footer).toHaveText(/ 20[23]\d$/);
  });
}

for (const slug of SLUGS) {
  test(`case study ${slug} renders with its own title`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(`/projects/${slug}/`);
    await expect(page.locator('h1.cs-title')).toBeVisible();
    await expect(page.locator('.cs-step')).not.toHaveCount(0);
    await expect(page).toHaveTitle(/Case study \| S\. Kaan Oguzkan/);
    expect(errors).toEqual([]);
  });
}

test('unknown case study shows a not-found message', async ({ page }) => {
  await page.goto('/projects/does-not-exist');
  await expect(page.locator('.cs-notfound')).toBeVisible();
});

test('resume page renders and links the PDF for the active language', async ({ page }) => {
  const errors = watchErrors(page);
  await setLang(page, 'de');
  await page.goto('/resume/');
  await expect(page.locator('h1')).toHaveText('S. Kaan Oğuzkan');
  await expect(page.locator('.rp-h').first()).toHaveText('Ausbildung');
  await expect(page.locator('a[download]')).toHaveAttribute('href', '/assets/resume-de.pdf');
  expect(errors).toEqual([]);
});

for (const lang of ['en', 'tr', 'de']) {
  test(`resume PDF exists (${lang})`, async ({ request }) => {
    const res = await request.get(`/assets/resume-${lang}.pdf`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('pdf');
  });
}

test('command palette: Ctrl+K, filter, Enter navigates to a case study', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.waitForLoadState('networkidle'); // the palette is a lazy chunk
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox');
  await expect(input).toBeFocused();
  await input.fill('nutri');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/projects\/nutriapp$/);
  await expect(page.locator('h1.cs-title')).toContainText('NutriApp');
  expect(errors).toEqual([]);
});

test('command palette closes on Escape and restores focus', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Open command palette' });
  await trigger.focus();
  await trigger.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('palette can jump to a home section from another route', async ({ page }) => {
  await page.goto('/resume/');
  await page.waitForLoadState('networkidle');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('contact');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/#contact$/);
  await expect(page.locator('#contact')).toBeInViewport();
});

test('theme toggle switches the data-theme attribute', async ({ page }) => {
  await page.goto('/');
  const before = await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button', { name: /Switch to (dark|light) theme/ }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', before);
});

test('blog is disabled and telemetry is gone', async ({ page, request }) => {
  const home = await (await request.get('/')).text();
  expect(home).not.toContain('umami');
  expect((await request.get('/umami.js')).headers()['content-type'] ?? '').not.toContain('javascript');
  await page.goto('/blog');
  await expect(page.locator('.blog-list, .blog-post')).toHaveCount(0);
});

test.describe('static route pages (what crawlers see)', () => {
  for (const slug of SLUGS) {
    test(`/projects/${slug}/ has its own meta`, async ({ request }) => {
      const html = await (await request.get(`/projects/${slug}/`)).text();
      expect(html).toMatch(/<title>[^<]+ — Case study \| S\. Kaan Oguzkan<\/title>/);
      expect(html).toContain(`<link rel="canonical" href="https://kaanoguzkan.com/projects/${slug}/"`);
      expect(html).toContain(`<meta property="og:url" content="https://kaanoguzkan.com/projects/${slug}/"`);
    });
  }

  test('sitemap lists every case study and the resume', async ({ request }) => {
    const xml = await (await request.get('/sitemap.xml')).text();
    for (const slug of SLUGS) expect(xml).toContain(`https://kaanoguzkan.com/projects/${slug}/`);
    expect(xml).toContain('https://kaanoguzkan.com/resume/');
  });
});

test.describe('mobile layout', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const path of ['/', '/projects/osguide/', '/resume/', '/photos/']) {
    test(`no horizontal overflow on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.locator('h1').first().waitFor();
      await page.waitForTimeout(800); // lazy sections
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);
    });
  }
});

for (const lang of ['en', 'tr', 'de']) {
  test(`menu fits on one line or collapses (${lang})`, async ({ page }) => {
    await setLang(page, lang);
    await page.goto('/');
    await page.locator('h1').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [901, 1100, 1279, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const { overflow, height } = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        height: document.querySelector('.topbar').offsetHeight,
      }));
      expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
      expect(height, `menu height at ${width}px`).toBeLessThan(80);
    }
  });
}

test('social preview image is referenced and served', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const match = html.match(/<meta property="og:image" content="https:\/\/kaanoguzkan\.com(\/[^"]+)"/);
  expect(match).not.toBeNull();
  const res = await request.get(match[1]);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('image/png');
});

// The gallery stays unlinked until `npm run photos` has added something to it.
if (PHOTOS.length === 0) {
  test('photos: page is empty and not linked', async ({ page, request }) => {
    const errors = watchErrors(page);
    await page.goto('/photos/');
    await expect(page.locator('h1')).toContainText('Photos');
    await expect(page.locator('.photo-grid')).toHaveCount(0);
    await expect(page.locator('.topnav a[href="/photos"]')).toHaveCount(0);
    expect(await (await request.get('/sitemap.xml')).text()).not.toContain('/photos/');
    expect(errors).toEqual([]);
  });
} else {
  test('photos: every image file is served, and the page has its own meta', async ({ request }) => {
    for (const { id } of PHOTOS) {
      for (const size of [1200, 2400]) {
        const res = await request.get(`/assets/photos/${id}-${size}.avif`);
        expect(res.headers()['content-type'], `${id}-${size}`).toContain('image/avif');
      }
    }
    expect(await (await request.get('/photos/')).text()).toContain('<title>Photos | S. Kaan Oguzkan</title>');
    expect(await (await request.get('/sitemap.xml')).text()).toContain('https://kaanoguzkan.com/photos/');
  });

  test('photos: nothing is cropped in the grid or the viewer', async ({ page }) => {
    const expectWhole = async (img, photo, where) => {
      const { ratio, fit, inside } = await img.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const inside = box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
        return { ratio: box.width / box.height, fit: getComputedStyle(el).objectFit, inside };
      });
      if (where.startsWith('viewer')) expect(inside, `${photo.id} ${where}: on screen`).toBe(true);
      expect(fit, `${photo.id} ${where}`).toBe('contain');
      const expected = photo.width / photo.height;
      expect(Math.abs(ratio / expected - 1), `${photo.id} ${where}`).toBeLessThan(0.01);
    };
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/photos/');
      const thumbs = page.locator('.photo-grid button');
      await expect(thumbs).toHaveCount(PHOTOS.length);
      for (const [i, photo] of PHOTOS.entries()) await expectWhole(thumbs.nth(i).locator('img'), photo, `grid at ${width}px`);
      await thumbs.first().click();
      for (const photo of PHOTOS) {
        const img = page.locator('.photo-viewer-frame img').first();
        await expect(img).toHaveAttribute('src', `/assets/photos/${photo.id}-2400.avif`);
        await expectWhole(img, photo, `viewer at ${width}px`);
        await page.keyboard.press('ArrowRight');
      }
    }
  });

  test('photos: viewer opens, moves with the arrow keys and restores focus', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/');
    await page.locator('.topnav a[href="/photos"]').click();
    const thumbs = page.locator('.photo-grid button');
    await expect(thumbs).toHaveCount(PHOTOS.length);
    await thumbs.first().click();

    const viewer = page.getByRole('dialog');
    const count = viewer.locator('.photo-viewer-count');
    await expect(viewer.locator('img').first()).toHaveAttribute('src', `/assets/photos/${PHOTOS[0].id}-2400.avif`);
    await expect(count).toHaveText(`1 / ${PHOTOS.length}`);
    await page.keyboard.press('ArrowLeft'); // wraps to the last photo
    await expect(count).toHaveText(`${PHOTOS.length} / ${PHOTOS.length}`);
    await page.keyboard.press('ArrowRight');
    await expect(count).toHaveText(`1 / ${PHOTOS.length}`);
    await page.keyboard.press('Control+k'); // must not open the palette behind the viewer
    await expect(page.locator('.palette')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(thumbs.first()).toBeFocused();
    expect(errors).toEqual([]);
  });
}

const FULL_INDEX = PHOTOS.findIndex((p) => p.full);
if (FULL_INDEX !== -1) {
  for (const lang of ['en', 'tr', 'de']) {
    test(`photos: viewer controls fit in two rows on phones (${lang})`, async ({ page }) => {
      await setLang(page, lang);
      await page.setViewportSize({ width: 375, height: 700 });
      await page.goto('/photos/');
      await page.locator('.photo-grid button').nth(FULL_INDEX).click();
      await expect(page.locator('.photo-viewer-load')).toBeVisible();
      const tops = await page.locator('.photo-viewer-bar button').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
      expect(new Set(tops.map(Math.round)).size).toBe(2);
    });
  }

  const { release, file } = PHOTOS[FULL_INDEX].full;
  const url = `https://github.com/kaanoguzkan/kaanoguzkan.github.io/releases/download/${release}/${file}`;

  test('photos: full quality loads by itself on desktop', async ({ page }) => {
    const errors = watchErrors(page); // also catches the CSP blocking the release host
    await page.goto('/photos/');
    await page.locator('.photo-grid button').nth(FULL_INDEX).click();
    await expect(page.locator('.photo-viewer-full.is-loaded')).toHaveAttribute('src', url);
    await expect(page.locator('.photo-viewer-status')).toHaveText('Full quality');
    expect(errors).toEqual([]);
  });

  test('photos: full quality waits for a tap on phones, and a failure keeps the photo', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let requests = 0;
    await page.route(url, (route) => { requests++; return route.abort(); });
    await page.goto('/photos/');
    await page.locator('.photo-grid button').nth(FULL_INDEX).click();
    const button = page.locator('.photo-viewer-load');
    await expect(button).toContainText('Full quality (');
    await page.waitForTimeout(900); // longer than the automatic load delay on desktop
    expect(requests).toBe(0);
    await button.click();
    await expect(button).toHaveText('Retry full quality');
    expect(requests).toBe(1);
    await expect(page.locator('.photo-viewer-frame img')).toHaveCount(1);
  });
}
