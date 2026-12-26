import { expect, test } from '@playwright/test';

test('loads an artist route and searches a new artist', async ({ page }) => {
	const consoleErrors: string[] = [];
	const routerWarnings: string[] = [];

	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
		if (message.type() === 'warning' && message.text().includes('history.replaceState')) {
			routerWarnings.push(message.text());
		}
	});

	await page.goto('/radiohead');

	await expect(page).toHaveTitle('G e n r | Radiohead');
	await expect(page.locator('meta[name="description"]')).toHaveAttribute(
		'content',
		/Find the main genres for Radiohead:/
	);
	await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
		'content',
		'G e n r | Radiohead'
	);
	await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', /\/radiohead$/);
	await expect(page.getByRole('textbox', { name: 'Artist Name' })).toHaveValue('radiohead');
	await expect(page.getByRole('link', { name: 'Radiohead' })).toBeVisible();
	await expect(page.locator('[data-app-ready="true"]')).toBeVisible();

	await page.getByRole('textbox', { name: 'Artist Name' }).fill('Daft Punk');
	await expect(page).toHaveURL(/\/daft\+punk$/);
	await expect(page).toHaveTitle('G e n r | Daft Punk');
	await expect(page.getByRole('link', { name: 'Daft Punk' })).toBeVisible();
	await expect(page.getByText('Something weird is going on')).toBeHidden();

	expect(consoleErrors).toEqual([]);
	expect(routerWarnings).toEqual([]);
});

for (const name of ['N.W.A', 'P!nk', '!!!']) {
	test(`reloading the page of ${name} shows the same artist`, async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('[data-app-ready="true"]')).toBeVisible();
		await page.getByRole('textbox', { name: 'Artist Name' }).fill(name);
		await expect(page).toHaveTitle(`G e n r | ${name}`);

		await page.reload();

		await expect(page).toHaveTitle(`G e n r | ${name}`);
	});
}
