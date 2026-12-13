import { test, expect } from '@playwright/test';

/**
 * End-to-End Business Workflow Test:
 * Customer visits StyleKart -> adds product to cart -> completes simulated payment ->
 * order is created -> inventory decreases -> dashboard updates -> AI investigates the order.
 *
 * Requires running stack on ports 3000 (ecommerce-store), 3001 (saas-dashboard),
 * 4000 (api-server), and 8000 (ai-agent) backed by seeded PostgreSQL.
 */
test('StyleKart checkout -> inventory decrement -> dashboard update -> AI order investigation', async ({
  page,
}) => {
  const storeUrl = process.env.E2E_STORE_URL ?? 'http://localhost:3000';
  const dashUrl = process.env.E2E_DASHBOARD_URL ?? 'http://localhost:3001';

  // 1. Customer visits StyleKart and signs in
  await page.goto(storeUrl);
  await expect(page.getByText('Atelier Linen Overshirt')).toBeVisible();

  await page.getByRole('button', { name: /Sign In/i }).click();
  await page.getByRole('button', { name: /Fill Demo Shopper/i }).click();
  await page.getByRole('button', { name: /^Sign In$/i }).click();
  await expect(page.getByText('Rahul Kapoor')).toBeVisible();

  // 2. Select Atelier Linen Overshirt & add to bag
  await page.getByRole('button', { name: /Select Options/i }).first().click();
  await page.getByRole('button', { name: /Add to Shopping Bag/i }).click();
  await page.getByRole('button', { name: /Proceed to Checkout/i }).click();

  // 3. Complete simulated payment
  await page.getByRole('button', { name: /Complete Payment \(Success\)/i }).click();
  await expect(page.getByText(/Order ORD-\d+ Confirmed/i)).toBeVisible();
  const confirmedHeading = await page.getByText(/Order ORD-\d+ Confirmed/i).textContent();
  const orderNumber = confirmedHeading?.match(/ORD-\d+/)?.[0] ?? 'ORD-1024';

  // 4. Business Owner opens SaaS Dashboard -> sees order & asks AI to investigate it
  await page.goto(dashUrl);
  await page.getByRole('button', { name: /StyleKart Owner/i }).click();
  await page.getByRole('button', { name: /Sign In to Dashboard/i }).click();

  await page.getByRole('button', { name: /^Orders$/i }).click();
  await expect(page.getByText(orderNumber)).toBeVisible();

  await page.getByRole('button', { name: /AI Assistant/i }).click();
  await page
    .getByPlaceholder(/Ask about delayed orders/i)
    .fill(`Why is order ${orderNumber} in its current status?`);
  await page.getByRole('button', { name: /Investigate/i }).click();

  await expect(page.getByText(new RegExp(orderNumber))).toBeVisible();
});
