import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { BASE } from '../../playwright.config.ts';

const cards = (page: Page) => page.locator('#news-list > li.card');
const count = (page: Page) => page.locator('#result-count');

// Any CSP violation or script error fails the test that caused it.
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // The 404 test visits a missing page on purpose.
    if (m.type() === 'error' && !m.location().url.includes('/no-such-page/')) errors.push(m.text());
  });
  (page as Page & { _errors?: string[] })._errors = errors;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { _errors?: string[] })._errors ?? []).toEqual([]);
});

test('home shows the latest 25 demo stories with links to the original', async ({ page }) => {
  await page.goto('');
  await expect(page.getByRole('heading', { level: 1, name: 'Latest security incidents' })).toBeVisible();
  await expect(page.getByText('Demo data.')).toBeVisible();
  await expect(cards(page)).toHaveCount(25);
  await expect(count(page)).toHaveText('Showing 25 of 56 stories');
  const links = page.locator('.card-link a');
  for (const link of await links.all()) {
    expect(await link.getAttribute('href')).toMatch(/^https:\/\//);
    expect(await link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(await link.getAttribute('target')).toBe('_blank');
    await expect(link).toContainText('(opens in a new tab)');
  }
  // Every internal link respects the Pages base path.
  for (const href of await page.locator('a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
    expect(href?.startsWith(BASE)).toBe(true);
  }
});

test('filters combine, update the URL and can be cleared', async ({ page }) => {
  await page.goto('');
  await page.getByLabel('Category').selectOption('outage');
  await expect(count(page)).toHaveText(/Showing \d+ of 19 matching stories/);
  await page.getByLabel('Source', { exact: true }).selectOption('GitHub Status');
  await expect(count(page)).toHaveText('Showing 6 of 6 matching stories');
  expect(page.url()).toContain('category=outage');
  expect(page.url()).toContain('source=GitHub+Status');
  await page.getByLabel('Keyword').fill('webhooks');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('Incident with Webhooks');
  // Cards drawn by the filter script open publishers in a new tab too.
  const drawn = cards(page).first().locator('.card-link a');
  await expect(drawn).toHaveAttribute('target', '_blank');
  await expect(drawn).toHaveAttribute('rel', 'noopener noreferrer');
  await page.getByLabel('Keyword').fill('nothing-matches-this');
  await expect(page.locator('#no-results')).toBeVisible();
  await page.locator('#no-results-clear').click();
  await expect(count(page)).toHaveText('Showing 25 of 56 stories');
  expect(new URL(page.url()).search).toBe('');
});

test('filter state is restored from the URL and the header search', async ({ page }) => {
  await page.goto('?category=vulnerability&range=30d');
  await expect(page.getByLabel('Category')).toHaveValue('vulnerability');
  await expect(count(page)).toHaveText(/matching stories/);
  await page.goto('');
  await page.getByRole('searchbox', { name: 'Search stories' }).fill('ExampleSoft');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByLabel('Keyword')).toHaveValue('ExampleSoft');
  await expect(count(page)).toHaveText(/matching stories/);
});

test('show more loads the next page and moves focus', async ({ page }) => {
  await page.goto('');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(cards(page)).toHaveCount(50);
  await expect(page.locator('.card').nth(25).locator('.card-link a')).toBeFocused();
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(cards(page)).toHaveCount(56);
  await expect(page.getByRole('button', { name: 'Show more' })).toBeHidden();
});

test('archive, category, sources, about, policy and 404 pages render', async ({ page }) => {
  await page.goto('archive/');
  await expect(page.locator('.news-list > li')).toHaveCount(25);
  await page.getByRole('link', { name: 'Older →' }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}archive/2/?$`));
  await expect(page.getByText('Page 2 of 3')).toBeVisible();

  await page.goto('category/ransomware/');
  await expect(page.getByRole('heading', { level: 1, name: 'Ransomware' })).toBeVisible();
  for (const chip of await page.locator('.chip').allTextContents()) expect(chip).toBe('Ransomware');

  await page.goto('sources/');
  await expect(page.getByRole('link', { name: 'CISA Advisories' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Under review' })).toBeVisible();
  await page.goto('about/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('About');
  await page.goto('editorial-policy/');
  await expect(page.getByRole('heading', { name: 'Corrections and removals' })).toBeVisible();

  const res = await page.goto('no-such-page/');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('works without JavaScript', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto('');
  await expect(page.locator('#news-list > li.card')).toHaveCount(25);
  await expect(page.locator('#filters')).toBeHidden();
  await expect(page.getByText('Filters and search need JavaScript')).toBeVisible();
  await page.getByRole('link', { name: 'Older stories →' }).click();
  await expect(page.getByText('Page 2 of 3')).toBeVisible();
  await ctx.close();
});

test('keyboard: skip link first, visible focus, theme toggle persists', async ({ page }) => {
  await page.goto('');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  const toggle = page.locator('#theme-toggle');
  const before = await toggle.getAttribute('aria-pressed');
  await toggle.click();
  await expect(toggle).not.toHaveAttribute('aria-pressed', before as string);
  await page.reload();
  await expect(page.locator('#theme-toggle')).not.toHaveAttribute('aria-pressed', before as string);
});

test("times show in the reader's local time zone, with UTC alongside", async ({ browser }) => {
  const ctx = await browser.newContext({ timezoneId: 'Asia/Kathmandu', locale: 'en-GB' });
  const page = await ctx.newPage();
  await page.goto('');
  // First demo story is 16 Dec 2026 09:00 UTC = 14:45 in Kathmandu (UTC+5:45).
  const card = page.locator('.card').first();
  await expect(card.locator('time')).toHaveText(/16 Dec 2026, 14:45/);
  await expect(card.locator('.utc-time')).toHaveText(' (16 Dec, 9:00 UTC)');
  await expect(page.locator('#freshness time')).toHaveText(/16 Dec 2026, 17:45/);
  await ctx.close();
});

test('no horizontal overflow', async ({ page }) => {
  for (const path of ['', 'archive/', 'sources/', 'about/']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('no detectable WCAG A/AA violations', async ({ page }) => {
  for (const path of ['', 'archive/', 'sources/', 'editorial-policy/']) {
    await page.goto(path);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(result.violations.map((v) => `${path}: ${v.id} (${v.nodes.length})`)).toEqual([]);
  }
});

test('RSS, sitemap, robots and data files are valid', async ({ page, request }) => {
  const rss = await (await request.get('rss.xml')).text();
  await page.goto('');
  const rssInfo = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return { error: !!doc.querySelector('parsererror'), items: doc.querySelectorAll('item').length, link: doc.querySelector('item > link')?.textContent };
  }, rss);
  expect(rssInfo).toMatchObject({ error: false, items: 50 });
  expect(rssInfo.link).toMatch(/^https:\/\//);

  const sitemap = await (await request.get('sitemap-0.xml')).text();
  expect(sitemap).toContain(`https://owner.github.io${BASE}archive/`);
  expect(sitemap).not.toContain('404');
  expect(await (await request.get('robots.txt')).text()).toContain(`Sitemap: https://owner.github.io${BASE}sitemap-index.xml`);

  const manifest = await (await request.get('data/manifest.json')).json();
  expect(manifest).toMatchObject({ schemaVersion: 1, mode: 'fixture', count: 56 });
  expect(await (await request.get('data/news.json')).json()).toHaveLength(56);
});
