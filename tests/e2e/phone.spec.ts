import { devices, expect, test, type Page } from '@playwright/test';

test.use({ ...devices['Pixel 7'] });

const names = [
	'alternative rock',
	'art rock',
	'rock',
	'experimental rock',
	'electronic',
	'indie rock',
	'art pop',
	'experimental'
];

/** Searches on a phone for an artist with eight genres, without calling the real services. */
async function searchArtist(page: Page) {
	await page.route('**/api/genres?**', (route) =>
		route.fulfill({
			json: {
				data: {
					isPartial: false,
					name: 'Radiohead',
					url: 'https://musicbrainz.org/artist/radiohead',
					genres: names.map((name, index) => ({
						id: `id-${index}`,
						name,
						url: `https://musicbrainz.org/genre/id-${index}`
					}))
				},
				error: null
			}
		})
	);

	await page.goto('/');
	await expect(page.locator('[data-app-ready="true"]')).toBeVisible();
	await page.getByRole('textbox', { name: 'Artist Name' }).fill('Radiohead');
	await expect(page.getByRole('link', { name: 'art pop' })).toBeVisible();
}

test('the genres use the whole screen, however many there are', async ({ page }) => {
	await searchArtist(page);
	const genres = page.locator('.genres');

	const spaceBelow = () =>
		genres.evaluate((list) => Math.round(innerHeight - list.getBoundingClientRect().bottom));
	expect(await spaceBelow()).toBeLessThan(24);

	await genres.evaluate((list) => {
		while (list.children.length > 1) list.lastElementChild?.remove();
	});
	expect(await spaceBelow()).toBeLessThan(24);
});

test('a long artist name fits in the search field', async ({ page }) => {
	await searchArtist(page);
	const search = page.getByRole('textbox', { name: 'Artist Name' });

	await search.fill('Godspeed You! Black Emperor');

	const hidden = await search.evaluate((input) => input.scrollWidth - input.clientWidth);
	expect(hidden).toBe(0);
});

test('shows eight genres on one screen', async ({ page }) => {
	await searchArtist(page);

	await expect(page.getByRole('link', { name: 'experimental', exact: true })).toBeInViewport({
		ratio: 1
	});
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
});

test('tapping a genre describes it instead of leaving the page', async ({ page }) => {
	await page.route('**/api/genre?**', (route) =>
		route.fulfill({
			json: {
				data: { name: 'Art pop', summary: 'Art pop is a style of pop music. It is old.' },
				error: null
			}
		})
	);
	await searchArtist(page);

	await page.getByRole('link', { name: 'art pop' }).tap();

	const details = page.getByRole('dialog', { name: 'art pop' });
	await expect(details).toContainText('Art pop is a style of pop music.');
	await expect(details.getByRole('link', { name: 'MusicBrainz' })).toHaveAttribute(
		'href',
		'https://musicbrainz.org/genre/id-6'
	);

	await details.getByRole('button', { name: 'Close' }).tap();
	await expect(details).toBeHidden();
	expect(page.context().pages()).toHaveLength(1);
});

test('a genre without a description still links to MusicBrainz', async ({ page }) => {
	await page.route('**/api/genre?**', (route) =>
		route.fulfill({
			status: 404,
			json: { data: null, error: { code: 72672, message: 'Genre not found' } }
		})
	);
	await searchArtist(page);

	await page.getByRole('link', { name: 'indie rock' }).tap();

	const details = page.getByRole('dialog', { name: 'indie rock' });
	await expect(details).toContainText('No description found for indie rock.');
	await expect(details.getByRole('link', { name: 'MusicBrainz' })).toBeVisible();
});

test('the search key hides the keyboard', async ({ page }) => {
	await searchArtist(page);
	const search = page.getByRole('textbox', { name: 'Artist Name' });

	await search.press('Enter');

	await expect(search).not.toBeFocused();
	await expect(page.getByRole('link', { name: 'art pop' })).toBeVisible();
});

for (const [position, viewport] of [
	['upright', { width: 412, height: 839 }],
	['sideways', { width: 863, height: 360 }]
] as const) {
	test(`a tap anywhere starts a search, with the phone ${position}`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await page.route('**/api/genres?**', (route) =>
			route.fulfill({
				status: 404,
				json: { data: null, error: { code: 6, message: 'Artist not found' } }
			})
		);
		const search = page.getByRole('textbox', { name: 'Artist Name' });
		const tapNearBottom = () => page.touchscreen.tap(viewport.width / 2, viewport.height - 20);

		await page.goto('/');
		await expect(page.locator('[data-app-ready="true"]')).toBeVisible();
		await tapNearBottom();
		await expect(search).toBeFocused();

		await search.fill('Nobody');
		await expect(page.getByText('Artist not found')).toBeVisible();
		await search.press('Enter');
		await expect(search).not.toBeFocused();
		await tapNearBottom();
		await expect(search).toBeFocused();
	});
}

test('a tap beside a description only closes it', async ({ page }) => {
	await page.route('**/api/genre?**', (route) =>
		route.fulfill({ json: { data: { name: 'Rock', summary: 'Rock is loud.' }, error: null } })
	);
	await searchArtist(page);
	await page.getByRole('textbox', { name: 'Artist Name' }).press('Enter');
	await page.getByRole('link', { name: 'art pop' }).tap();
	const details = page.getByRole('dialog', { name: 'art pop' });
	await expect(details).toBeVisible();

	await page.touchscreen.tap(300, 100);

	await expect(details).toBeHidden();
	await expect(page.getByRole('textbox', { name: 'Artist Name' })).not.toBeFocused();
});
