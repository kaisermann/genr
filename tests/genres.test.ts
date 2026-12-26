import { describe, expect, test } from 'vitest';
import { getArtistGenres } from '../src/lib/server/genres';

const MBID = '13501c7d-d181-45ba-af52-5f101d8516a0';

const artistRow = (genreId: string, genre: string, mbid = MBID, artist = 'first') => ({
	artist: { value: artist },
	mbid: { value: mbid },
	genreId: { value: genreId },
	genre: { value: genre }
});

const searchRow = (artist: string, names: string) => ({
	artist: { value: artist },
	names: { value: names }
});

type Upstreams = {
	deezer?: unknown;
	wikidataById?: Array<unknown>;
	wikidataSearch?: Array<unknown>;
	wikidataByArtist?: Array<unknown>;
	listenBrainz?: unknown;
};

/** Answers like the real services and records the Wikidata queries it receives. */
function createFetcher(upstreams: Upstreams) {
	const queries: string[] = [];

	const fetcher = async (input: RequestInfo | URL) => {
		const url = new URL(String(input));

		if (url.hostname === 'api.deezer.com') return Response.json(upstreams.deezer);
		if (url.hostname === 'api.listenbrainz.org') return Response.json(upstreams.listenBrainz ?? []);

		const query = url.searchParams.get('query') ?? '';
		queries.push(query);

		let rows = upstreams.wikidataByArtist;
		if (query.includes('P2722')) rows = upstreams.wikidataById;
		if (query.includes('gsrsearch')) rows = upstreams.wikidataSearch;

		return Response.json({ results: { bindings: rows ?? [] } });
	};

	return { fetcher: fetcher as typeof fetch, queries };
}

describe('getArtistGenres', () => {
	test('prefers the exact name over a more popular first result', async () => {
		const { fetcher, queries } = createFetcher({
			deezer: {
				data: [
					{ id: 1, name: 'The Cranberries', nb_fan: 1_960_576 },
					{ id: 2, name: 'Can', nb_fan: 10 },
					{ id: 3, name: 'CAN', nb_fan: 32_591 }
				]
			},
			wikidataById: [artistRow('krautrock-id', 'krautrock')]
		});

		await getArtistGenres('can', fetcher);

		expect(queries).toHaveLength(1);
		expect(queries[0]).toContain('wdt:P2722 "3"');
	});

	test('lists voted genres first, then adds the ones only Wikidata has', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [
				artistRow('rock-id', 'rock music'),
				artistRow('jazz-id', 'Jazz music'),
				artistRow('other-id', 'polka', 'another-mbid', 'another-artist')
			],
			listenBrainz: [
				{
					artist_mbid: MBID,
					name: 'Can',
					tag: {
						artist: [
							{ tag: 'rock', count: 2, genre_mbid: 'rock-id' },
							{ tag: 'krautrock', count: 15, genre_mbid: 'krautrock-id' },
							{ tag: 'german', count: 20 }
						]
					}
				}
			]
		});

		const artist = await getArtistGenres('Can', fetcher);

		expect(artist.name).toBe('Can');
		expect(artist.url).toBe(`https://musicbrainz.org/artist/${MBID}`);
		expect(artist.genres.map((genre) => genre.name)).toEqual(['krautrock', 'rock', 'jazz']);
	});

	test('says not found instead of showing an unrelated popular artist', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 6, name: 'Lana Del Rey', nb_fan: 5_888_283 }] }
		});

		await expect(getArtistGenres('sleep', fetcher)).rejects.toMatchObject({
			message: 'Artist not found'
		});
	});

	test.each([
		['yo la tango', 'Yo La Tengo'],
		['radiohed', 'Radiohead'],
		['beatles', 'The Beatles'],
		['kendrick', 'Kendrick Lamar'],
		['ceu', 'Céu'],
		['lee scratch perry', 'Lee “Scratch” Perry']
	])('understands "%s" as %s', async (typed, name) => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 7, name }] },
			wikidataById: [artistRow('rock-id', 'rock')]
		});

		await expect(getArtistGenres(typed, fetcher)).resolves.toMatchObject({ name });
	});

	test('uses the MusicBrainz artist with the right name when there are aliases', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 580, name: 'Aphex Twin' }] },
			wikidataById: [artistRow('idm-id', 'IDM', 'alias'), artistRow('idm-id', 'IDM', 'main')],
			listenBrainz: [
				{ artist_mbid: 'alias', name: 'Q-Chastic' },
				{ artist_mbid: 'main', name: 'Aphex Twin' }
			]
		});

		await expect(getArtistGenres('aphex twin', fetcher)).resolves.toMatchObject({
			name: 'Aphex Twin',
			url: 'https://musicbrainz.org/artist/main'
		});
	});

	test('searches Wikidata by name when it does not have the Deezer ID', async () => {
		const { fetcher, queries } = createFetcher({
			deezer: { data: [{ id: 4, name: 'The "Quoted" Band' }] },
			wikidataSearch: [searchRow('band', 'The Quoted Band')],
			wikidataByArtist: [artistRow('rock-id', 'rock music')]
		});

		const artist = await getArtistGenres('the "quoted" band', fetcher);

		expect(queries[1]).toContain('"The Quoted Band haswbstatement:P434"');
		expect(artist.genres.map((genre) => genre.name)).toEqual(['rock']);
	});

	test.each(['godspeed you black emperor', 'gybe'])(
		'finds an artist that is not on Deezer as "%s"',
		async (typed) => {
			const { fetcher } = createFetcher({
				deezer: { data: [{ id: 11, name: 'Black Emperor' }] },
				wikidataSearch: [
					searchRow('other', 'Godspeed Tribute'),
					searchRow('band', 'Godspeed You! Black Emperor\nGY!BE')
				],
				wikidataByArtist: [artistRow('post-rock-id', 'post-rock')],
				listenBrainz: [{ artist_mbid: MBID, name: 'Godspeed You! Black Emperor' }]
			});

			await expect(getArtistGenres(typed, fetcher)).resolves.toMatchObject({
				name: 'Godspeed You! Black Emperor',
				genres: [{ name: 'post-rock' }]
			});
		}
	);

	test('keeps the familiar name when MusicBrainz uses another script', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 9, name: 'Mulatu Astatke' }] },
			wikidataById: [artistRow('jazz-id', 'ethio-jazz')],
			listenBrainz: [{ artist_mbid: MBID, name: 'ሙላቱ አስታጥቄ' }]
		});

		await expect(getArtistGenres('mulatu astatke', fetcher)).resolves.toMatchObject({
			name: 'Mulatu Astatke'
		});
	});

	test('shows Wikidata genres, marked partial, when ListenBrainz is down', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 10, name: 'Justice' }] },
			wikidataById: [artistRow('house-id', 'house music')]
		});
		const withoutListenBrainz: typeof fetch = async (input, init) =>
			String(input).includes('listenbrainz')
				? new Response('', { status: 403 })
				: fetcher(input, init);

		await expect(getArtistGenres('justice', withoutListenBrainz)).resolves.toMatchObject({
			isPartial: true,
			genres: [{ name: 'house' }]
		});
	});

	test('reports unknown artists and artists without genres differently', async () => {
		const unknown = createFetcher({ deezer: { data: [] } });
		const withoutGenres = createFetcher({
			deezer: { data: [{ id: 5, name: 'Quiet' }] },
			wikidataById: [{ artist: { value: 'first' }, mbid: { value: MBID } }]
		});

		await expect(getArtistGenres('nobody', unknown.fetcher)).rejects.toMatchObject({
			message: 'Artist not found'
		});
		await expect(getArtistGenres('quiet', withoutGenres.fetcher)).rejects.toMatchObject({
			message: 'No genres found'
		});
	});

	test('reports a service failure when a response has an unexpected shape', async () => {
		// Deezer answers its rate limit with HTTP 200 and an error object.
		const { fetcher } = createFetcher({ deezer: { error: { code: 4 } } });

		await expect(getArtistGenres('can', fetcher)).rejects.toMatchObject({
			message: 'Could not contact the genre service'
		});
	});

	test('tries again when a service stalls', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('krautrock-id', 'krautrock')]
		});
		const urls: string[] = [];
		const stallingFetcher: typeof fetch = async (...args) => {
			urls.push(String(args[0]));
			if (urls.length === 1) throw new DOMException('Timed out', 'TimeoutError');
			return fetcher(...args);
		};

		await expect(getArtistGenres('can', stallingFetcher)).resolves.toMatchObject({ name: 'CAN' });
		expect(urls[1]).not.toBe(urls[0]);
	});

	test('tries again after a server error but not after a refusal', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('krautrock-id', 'krautrock')]
		});
		const failFirstWith = (status: number) => {
			let calls = 0;
			const failingFetcher: typeof fetch = async (...args) => {
				calls += 1;
				return calls === 1 ? new Response('', { status }) : fetcher(...args);
			};

			return failingFetcher;
		};

		await expect(getArtistGenres('can', failFirstWith(525))).resolves.toMatchObject({
			name: 'CAN'
		});
		await expect(getArtistGenres('can', failFirstWith(429))).rejects.toMatchObject({
			message: 'Could not contact the genre service'
		});
	});
});
