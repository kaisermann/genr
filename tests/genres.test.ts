import { describe, expect, test } from 'vitest';
import { fetchArtistGenres } from '../src/lib/server/genres';

const MBID = '13501c7d-d181-45ba-af52-5f101d8516a0';

const artistRow = (genreId: string, genre: string, mbid = MBID) => ({
	mbid: { value: mbid },
	genreId: { value: genreId },
	genre: { value: genre }
});

type Upstreams = {
	deezer?: unknown;
	wikidataById?: Array<unknown>;
	wikidataByName?: Array<unknown>;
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

		const rows = query.includes('P2722') ? upstreams.wikidataById : upstreams.wikidataByName;

		return Response.json({ results: { bindings: rows ?? [] } });
	};

	return { fetcher: fetcher as typeof fetch, queries };
}

describe('fetchArtistGenres', () => {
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

		await fetchArtistGenres('can', fetcher);

		expect(queries).toHaveLength(1);
		expect(queries[0]).toContain('wdt:P2722 "3"');
	});

	test('lists voted genres first, then adds the ones only Wikidata has', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [
				artistRow('rock-id', 'rock music'),
				artistRow('jazz-id', 'Jazz music'),
				artistRow('other-id', 'polka', 'another-artist')
			],
			listenBrainz: [
				{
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

		const artist = await fetchArtistGenres('Can', fetcher);

		expect(artist.name).toBe('Can');
		expect(artist.url).toBe(`https://musicbrainz.org/artist/${MBID}`);
		expect(artist.genres.map((genre) => genre.name)).toEqual(['krautrock', 'rock', 'jazz']);
	});

	test('matches by name when Wikidata does not have the Deezer ID', async () => {
		const { fetcher, queries } = createFetcher({
			deezer: { data: [{ id: 4, name: 'The "Quoted" Band' }] },
			wikidataByName: [artistRow('rock-id', 'rock music')]
		});

		const artist = await fetchArtistGenres('the "quoted" band', fetcher);

		expect(queries[1]).toContain('"The \\"Quoted\\" Band"@en');
		expect(artist.name).toBe('The "Quoted" Band');
		expect(artist.genres.map((genre) => genre.name)).toEqual(['rock']);
	});

	test('reports unknown artists and artists without genres differently', async () => {
		const unknown = createFetcher({ deezer: { data: [] } });
		const withoutGenres = createFetcher({
			deezer: { data: [{ id: 5, name: 'Quiet' }] },
			wikidataById: [{ mbid: { value: MBID } }]
		});

		await expect(fetchArtistGenres('nobody', unknown.fetcher)).rejects.toMatchObject({
			message: 'Artist not found'
		});
		await expect(fetchArtistGenres('quiet', withoutGenres.fetcher)).rejects.toMatchObject({
			message: 'No genres found'
		});
	});

	test('reports a service failure when a response has an unexpected shape', async () => {
		// Deezer answers its rate limit with HTTP 200 and an error object.
		const { fetcher } = createFetcher({ deezer: { error: { code: 4 } } });

		await expect(fetchArtistGenres('can', fetcher)).rejects.toMatchObject({
			message: 'Could not contact the genre service'
		});
	});

	test('tries once more when a service stalls', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('krautrock-id', 'krautrock')]
		});
		let calls = 0;
		const stallingFetcher: typeof fetch = async (...args) => {
			calls += 1;
			if (calls === 1) throw new DOMException('Timed out', 'TimeoutError');
			return fetcher(...args);
		};

		await expect(fetchArtistGenres('can', stallingFetcher)).resolves.toMatchObject({ name: 'CAN' });
	});
});
