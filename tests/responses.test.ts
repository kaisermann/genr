import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { handle } from '../src/hooks.server';
import { load } from '../src/routes/(genre-search)/+layout.server';
import { GET as getGenre } from '../src/routes/api/genre/+server';
import { GET as getGenres } from '../src/routes/api/genres/+server';
import { artistRow, createFetcher, MBID } from './fakeUpstreams';

const DAY = 60 * 60 * 24;

const can = {
	deezer: { data: [{ id: 3, name: 'CAN' }] },
	wikidataById: [artistRow('krautrock-id', 'krautrock')]
};
const withoutGenre = { artist: { value: 'first' }, mbid: { value: MBID } };
const canWithoutListenBrainz = { ...can, listenBrainz: { error: 'down' } };
const everythingDown = { deezer: { error: 'down' } };
const nobody = { deezer: { data: [] } };

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

type Upstreams = Parameters<typeof createFetcher>[0];

/** Calls an endpoint the way the server does, including the cache rule for all responses. */
async function request(
	path: string,
	endpoint: (event: never) => Response | Promise<Response>,
	upstreams: Upstreams = {}
) {
	vi.stubGlobal('fetch', createFetcher(upstreams).fetcher);
	const event = { url: new URL(path, 'https://genr.test') } as RequestEvent;
	const response = await handle({ event, resolve: () => endpoint(event as never) });

	return {
		status: response.status,
		body: await response.json(),
		cacheControl: response.headers.get('cache-control'),
		cloudflare: response.headers.get('cloudflare-cdn-cache-control')
	};
}

/** Loads an artist page the way the server does and returns its data and headers. */
async function openPage(artistName: string | undefined, upstreams: Upstreams = {}) {
	const url = new URL(`https://genr.test/${artistName ?? ''}`);
	const page = new Response('');
	const setHeaders = (headers: Record<string, string>) => {
		for (const [name, value] of Object.entries(headers)) page.headers.set(name, value);
	};

	const { fetcher } = createFetcher(upstreams);
	const data = await load({ fetch: fetcher, params: { artistName }, setHeaders, url } as never);
	const response = await handle({ event: { url } as RequestEvent, resolve: () => page });

	return {
		data,
		cacheControl: response.headers.get('cache-control'),
		cloudflare: response.headers.get('cloudflare-cdn-cache-control')
	};
}

describe('/api/genres', () => {
	test('lets the browser and Cloudflare keep a complete answer for a day', async () => {
		const response = await request('/api/genres?artist=can', getGenres, can);

		expect(response).toMatchObject({
			status: 200,
			body: { data: { name: 'CAN' }, error: null },
			// Not "public": SvelteKit's adapter would then keep it across deploys.
			cacheControl: `private, max-age=${DAY}`,
			cloudflare: `public, max-age=${DAY}, stale-while-revalidate=${30 * DAY}`
		});
	});

	test('does not keep a partial answer', async () => {
		const response = await request('/api/genres?artist=can', getGenres, canWithoutListenBrainz);

		expect(response).toMatchObject({
			status: 200,
			body: { data: { isPartial: true }, error: null },
			cacheControl: 'no-store',
			cloudflare: null
		});
	});

	test.each([
		['an unknown artist', nobody, 404, 'Artist not found'],
		['an artist without genres', { ...can, wikidataById: [withoutGenre] }, 404, 'No genres found'],
		['a service failure', everythingDown, 502, 'Could not contact the genre service']
	])('answers %s with an error nobody keeps', async (_, upstreams, status, message) => {
		const response = await request('/api/genres?artist=can', getGenres, upstreams);

		expect(response).toMatchObject({
			status,
			body: { data: null, error: { message } },
			cacheControl: 'no-store',
			cloudflare: null
		});
	});

	test.each(['', '?artist=', '?artist=%20'])('refuses "%s" without a name', async (query) => {
		const response = await request(`/api/genres${query}`, getGenres);

		expect(response).toMatchObject({
			status: 400,
			body: { data: null, error: { message: 'No name provided' } },
			cacheControl: 'no-store'
		});
	});
});

describe('/api/genre', () => {
	const postRock = {
		wikidataArticles: [{ article: { value: 'https://en.wikipedia.org/wiki/Post-rock' } }],
		wikipedia: { title: 'Post-rock', extract: 'A genre.' }
	};

	test('keeps a genre description for a week', async () => {
		const response = await request(`/api/genre?id=${MBID}`, getGenre, postRock);

		expect(response).toMatchObject({
			status: 200,
			body: { data: { name: 'Post-rock', summary: 'A genre.' }, error: null },
			cacheControl: `private, max-age=${7 * DAY}`,
			cloudflare: `public, max-age=${7 * DAY}, stale-while-revalidate=${30 * DAY}`
		});
	});

	test.each([
		['no ID', '', {}, 400, 'No genre provided'],
		['a blank ID', '?id=%20', {}, 400, 'No genre provided'],
		['an invalid ID', '?id=rock', {}, 400, 'Invalid genre'],
		['an unknown genre', `?id=${MBID}`, {}, 404, 'Genre not found'],
		[
			'a service failure',
			`?id=${MBID}`,
			{ ...postRock, wikipedia: {} },
			502,
			'Could not contact the genre service'
		]
	])('answers %s with an error nobody keeps', async (_, query, upstreams, status, message) => {
		const response = await request(`/api/genre${query}`, getGenre, upstreams);

		expect(response).toMatchObject({
			status,
			body: { data: null, error: { message } },
			cacheControl: 'no-store',
			cloudflare: null
		});
	});
});

describe('artist pages', () => {
	test('show the artist, and Cloudflare keeps the page for a day', async () => {
		const page = await openPage('can', can);

		expect(page).toEqual({
			data: {
				origin: 'https://genr.test',
				pageUrl: 'https://genr.test/can',
				searchTerm: 'can',
				artistWithGenres: expect.objectContaining({ name: 'CAN' }),
				error: undefined
			},
			// The browser must ask again, or it would load scripts from before a deploy.
			cacheControl: 'private, no-cache',
			cloudflare: `public, max-age=${DAY}, stale-while-revalidate=${30 * DAY}`
		});
	});

	test('read the name from the link, punctuation included', async () => {
		const page = await openPage('guns+n.+roses', {
			...can,
			deezer: { data: [{ id: 3, name: 'Guns N. Roses' }] }
		});

		expect(page.data).toMatchObject({ searchTerm: 'guns n. roses' });
	});

	// Cloudflare kept the error page of /r.e.m. after one failed lookup.
	test.each([
		['a service failure', everythingDown, 'Could not contact the genre service'],
		['an unknown artist', nobody, 'Artist not found']
	])('nobody keeps the page after %s', async (_, upstreams, message) => {
		const page = await openPage('can', upstreams);

		expect(page).toMatchObject({
			data: { searchTerm: 'can', artistWithGenres: undefined, error: { message } },
			cacheControl: 'no-store',
			cloudflare: null
		});
	});

	test('nobody keeps a page whose genres are incomplete', async () => {
		const page = await openPage('can', canWithoutListenBrainz);

		expect(page).toMatchObject({
			data: { artistWithGenres: { isPartial: true } },
			cacheControl: 'no-store',
			cloudflare: null
		});
	});

	test('the start page and the browser icon look nothing up', async () => {
		const startPage = await openPage(undefined);

		expect(startPage.data).toEqual({
			origin: 'https://genr.test',
			pageUrl: 'https://genr.test/'
		});
		await expect(openPage('favicon.ico')).resolves.toMatchObject({ data: undefined });
	});
});
