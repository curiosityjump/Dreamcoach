import type { Page } from '@playwright/test';

const armed = new WeakSet<Page>();

/**
 * Dreamers with a Dream Credits signal (in the sample data: Alicia's expiring credits,
 * Marcus's and Hana's open survey) get a dialog once per tab when the app opens. Specs that
 * are not about Dream Credits press "Later" whenever it shows; tests/e2e/credits.spec.ts
 * checks the dialog itself.
 */
export async function laterOnCreditDialog(page: Page): Promise<void> {
  if (armed.has(page)) return;
  armed.add(page);
  await page.addLocatorHandler(page.getByTestId('credit-dialog-later'), async (later) => { await later.click(); });
}
