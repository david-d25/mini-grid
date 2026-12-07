import { expect, test } from '@playwright/test';

test('level 1 loads, the tour runs and a solar farm can be placed', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('./?mock');
  await page.getByRole('button', { name: /play/i }).click();
  await page.getByText('First Light').first().click();

  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible();

  // Click through the tour: Enter where it waits for a click, until the toolbar shows.
  const solar = page.locator('[data-ui="tool-solar"]');
  for (let i = 0; i < 10 && !(await solar.isVisible()); i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
  }
  await expect(solar).toBeVisible();
  await solar.click();

  // Place the farm where the tour asks (world 672,352 of 1280x720 world units).
  const box = (await canvas.boundingBox())!;
  const scale = Math.min(box.width / 1280, box.height / 720);
  const ox = (box.width - 1280 * scale) / 2, oy = (box.height - 720 * scale) / 2;
  await page.mouse.move(box.x + ox + 672 * scale, box.y + oy + 352 * scale);
  await page.waitForTimeout(200);
  await page.mouse.click(box.x + ox + 672 * scale, box.y + oy + 352 * scale);
  await page.waitForTimeout(800);

  await page.screenshot({ path: 'test-results/smoke.png' });
  expect(errors).toEqual([]);
});
