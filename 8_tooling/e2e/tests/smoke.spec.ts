import { expect, test } from '@playwright/test';

test('the browser can open the frontend', async ({ page }) => {
  const response = await page.goto('');

  expect(response?.ok()).toBe(true);
  expect(await page.evaluate(() => document.contentType)).toBe('text/html');
});
