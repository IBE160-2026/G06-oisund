import { expect, type Page } from '@playwright/test';

export async function preparation(page: Page) {
  const back = page.getByRole('button', { name: 'Tilbake til dagen', exact: true }); if (await back.isVisible()) await back.click();
  // A just-clicked plan may still be opening and about to leave preparation.
  await expect(page.locator('.private-confirmation')).toHaveAttribute('aria-busy', 'false');
  if (!await page.getByRole('heading', { name: 'Mine utkast', exact: true }).isVisible()) await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('upload');
}
export async function editor(page: Page) {
  const back = page.getByRole('button', { name: 'Tilbake til dagen', exact: true }); if (await back.isVisible()) await back.click();
  if (!await page.getByRole('heading', { name: /^(Rediger utkast|Nytt manuelt utkast)$/ }).isVisible()) await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('editor');
}
export async function planScreen(page: Page) {
  if (!await page.getByRole('region', { name: 'Bekreftet plan', exact: true }).isVisible()) await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('plan');
  await expect(page.getByRole('region', { name: 'Bekreftet plan', exact: true })).toBeVisible();
}

// The private shell no longer links to the demo. Exercise its delegated
// link guard independently of the availability of external source links.
export async function attemptLinkNavigation(page: Page) {
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/';
    document.body.append(link);
    link.click();
    link.remove();
  });
}
