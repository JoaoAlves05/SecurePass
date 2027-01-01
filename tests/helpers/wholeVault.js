// The checkpoints are inside "Whole vault (advanced)", which starts closed and loads when opened.
export async function openWholeVault(page) {
  if (await page.locator('#wholeVault').getAttribute('open') === null) await page.locator('#wholeVault > summary').click();
}
