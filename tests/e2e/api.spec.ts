import { expect, test } from '@playwright/test';

test.describe('/api/genres', () => {
	test('returns 400 when artist is missing', async ({ request }) => {
		const response = await request.get('/api/genres');
		const body = await response.json();

		expect(response.status()).toBe(400);
		expect(body).toEqual({
			data: null,
			error: { code: 10002, message: 'No name provided' }
		});
	});

	test('returns a typed success response for a known artist', async ({ request }) => {
		const response = await request.get('/api/genres?artist=radiohead');
		const body = await response.json();

		expect(response.status()).toBe(200);
		expect(response.headers()['cache-control']).toBe('private, max-age=86400');
		expect(body.error).toBeNull();
		expect(body.data).toEqual(
			expect.objectContaining({
				name: 'Radiohead',
				url: 'https://musicbrainz.org/artist/a74b1b7f-71a5-4011-9441-d0b5e4122711',
				genres: expect.any(Array)
			})
		);
		expect(body.data.genres.length).toBeGreaterThan(0);
	});

	test('finds an artist that is not on Deezer', async ({ request }) => {
		const response = await request.get('/api/genres?artist=gybe');
		const body = await response.json();

		expect(response.status()).toBe(200);
		expect(body.data.name).toBe('Godspeed You! Black Emperor');
	});

	test('finds genres that are tagged in another spelling', async ({ request }) => {
		const response = await request.get('/api/genres?artist=mareux');
		const body = await response.json();

		expect(response.status()).toBe(200);
		expect(body.data.genres.map((genre: { name: string }) => genre.name)).toContain('dark wave');
	});

	test('returns 404 for an unknown artist', async ({ request }) => {
		const response = await request.get('/api/genres?artist=zzzxxy-not-an-artist');
		const body = await response.json();

		expect(response.status()).toBe(404);
		expect(body).toEqual({
			data: null,
			error: { code: 6, message: 'Artist not found' }
		});
	});
});

test.describe('/api/genre', () => {
	test('returns 400 when the genre ID is missing', async ({ request }) => {
		const response = await request.get('/api/genre');
		const body = await response.json();

		expect(response.status()).toBe(400);
		expect(body).toEqual({
			data: null,
			error: { code: 10002, message: 'No genre provided' }
		});
	});

	test('returns a typed success response for a known genre', async ({ request }) => {
		const response = await request.get('/api/genre?id=0e3fc579-2d24-4f20-9dae-736e1ec78798');
		const body = await response.json();

		expect(response.status()).toBe(200);
		expect(response.headers()['cache-control']).toBe('private, max-age=604800');
		expect(body.error).toBeNull();
		expect(body.data).toEqual(
			expect.objectContaining({
				name: expect.any(String),
				summary: expect.any(String)
			})
		);
	});

	test('returns 404 for an unknown genre', async ({ request }) => {
		const response = await request.get('/api/genre?id=00000000-0000-4000-8000-000000000000');
		const body = await response.json();

		expect(response.status()).toBe(404);
		expect(body).toEqual({
			data: null,
			error: { code: 72672, message: 'Genre not found' }
		});
	});
});

test('nobody keeps the page of an unknown artist', async ({ request }) => {
	const response = await request.get('/zzqqxxnotanartist');

	expect(response.headers()['cache-control']).toBe('no-store');
});
