import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getArtistGenres, getGenreInfo } from '../src/lib/server/genres';
import { artistRow, createFetcher, MBID, searchRow } from './fakeUpstreams';

beforeEach(() => {
	// Failed requests are logged on purpose; keep them out of the test output.
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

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

	test.each(['', '   '])(
		'refuses the empty name "%s" without calling any service',
		async (name) => {
			const fetcher = vi.fn<typeof fetch>();

			await expect(getArtistGenres(name, fetcher)).rejects.toMatchObject({
				message: 'No name provided'
			});
			expect(fetcher).not.toHaveBeenCalled();
		}
	);

	test('ignores spaces around the typed name', async () => {
		const { fetcher, urls } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('krautrock-id', 'krautrock')]
		});

		await getArtistGenres('  can ', fetcher);

		expect(urls[0].searchParams.get('q')).toBe('can');
	});

	test('asks each service for what it needs', async () => {
		const { fetcher, urls } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [
				artistRow('rock-id', 'rock', 'one'),
				artistRow('jazz-id', 'jazz', 'one'),
				artistRow('rock-id', 'rock', 'two')
			]
		});

		await getArtistGenres('can', fetcher);

		const [deezer, wikidata, listenBrainz] = urls;
		// "Sleep" is far down Deezer's list, so a short list would miss it.
		expect(deezer.href).toBe('https://api.deezer.com/search/artist?q=can&limit=100');
		expect(wikidata.origin + wikidata.pathname).toBe('https://query.wikidata.org/sparql');
		expect(wikidata.searchParams.get('format')).toBe('json');
		expect(listenBrainz.origin + listenBrainz.pathname).toBe(
			'https://api.listenbrainz.org/1/metadata/artist/'
		);
		expect(listenBrainz.searchParams.get('artist_mbids')).toBe('one,two');
		expect(listenBrainz.searchParams.get('inc')).toBe('tag');
	});

	test('identifies itself, as Wikidata requires', async () => {
		const { fetcher } = createFetcher({ deezer: { data: [] } });
		const recordingFetcher = vi.fn(fetcher);

		await getArtistGenres('can', recordingFetcher).catch(() => {});

		const headers = new Headers(recordingFetcher.mock.calls[0][1]?.headers);
		expect(headers.get('user-agent')).toBe('genr/1.0 (https://genr.kaisermann.me)');
		expect(headers.get('accept')).toBe('application/json');
	});

	test('removes symbols from the name before it goes into a Wikidata query', async () => {
		const { fetcher, queries } = createFetcher({ deezer: { data: [] } });

		// A quote or backslash that reached the query could change what it does.
		await getArtistGenres('a"b\\c} UNION {', fetcher).catch(() => {});

		expect(queries).toHaveLength(1);
		expect(queries[0]).toContain('"a b c UNION haswbstatement:P434"');
	});

	test('does not search Wikidata for a name made only of symbols', async () => {
		const { fetcher, queries } = createFetcher({ deezer: { data: [] } });

		await expect(getArtistGenres('???', fetcher)).rejects.toMatchObject({
			message: 'Artist not found'
		});
		expect(queries).toEqual([]);
	});

	test('says not found when the Wikidata search only returns related artists', async () => {
		const { fetcher, queries } = createFetcher({
			deezer: { data: [] },
			wikidataSearch: [searchRow('other', 'Godspeed Tribute')]
		});

		await expect(getArtistGenres('godspeed', fetcher)).rejects.toMatchObject({
			message: 'Artist not found'
		});
		expect(queries).toHaveLength(1);
	});

	test('says not found when the matching Wikidata artist has no details', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [] },
			wikidataSearch: [searchRow('band', 'Boris')],
			wikidataByArtist: []
		});

		await expect(getArtistGenres('boris', fetcher)).rejects.toMatchObject({
			message: 'Artist not found'
		});
	});

	test('takes the first Wikidata match and only its names', async () => {
		const { fetcher, queries } = createFetcher({
			deezer: { data: [] },
			wikidataSearch: [
				searchRow('band', 'Boris'),
				searchRow('politician', 'Boris\nBoris Johnson'),
				searchRow('band', 'Boris with Merzbow')
			],
			wikidataByArtist: [artistRow('drone-id', 'drone')],
			listenBrainz: [
				{ artist_mbid: 'politician-mbid', name: 'Boris Johnson' },
				{ artist_mbid: 'band-mbid', name: 'Boris with Merzbow' }
			]
		});

		const artist = await getArtistGenres('boris', fetcher);

		expect(queries[1]).toContain('VALUES ?artist { <band> }');
		expect(artist.url).toBe('https://musicbrainz.org/artist/band-mbid');
	});

	test('leaves out Wikidata genres without an ID or a name', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [
				{ ...artistRow('no-name-id', ''), genre: undefined },
				{ ...artistRow('', 'no id'), genreId: undefined },
				artistRow('revival-id', 'Folk Music Revival')
			]
		});

		const { genres } = await getArtistGenres('can', fetcher);

		expect(genres).toEqual([
			{
				id: 'revival-id',
				name: 'folk music revival',
				url: 'https://musicbrainz.org/genre/revival-id'
			}
		]);
	});

	test('marks a complete answer as complete', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('rock-id', 'rock')]
		});

		await expect(getArtistGenres('can', fetcher)).resolves.toMatchObject({ isPartial: false });
	});

	test('blames the service, not the artist, when ListenBrainz is down and nothing is left', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 5, name: 'Quiet' }] },
			wikidataById: [{ artist: { value: 'first' }, mbid: { value: MBID } }],
			listenBrainz: { error: 'unexpected' }
		});

		await expect(getArtistGenres('quiet', fetcher)).rejects.toMatchObject({
			message: 'Could not contact the genre service'
		});
	});

	test('keeps the ListenBrainz name of a genre that Wikidata names differently', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('idm-id', 'intelligent dance music')],
			listenBrainz: [
				{
					artist_mbid: MBID,
					name: 'Can',
					tag: { artist: [{ tag: 'idm', count: 1, genre_mbid: 'idm-id' }] }
				}
			]
		});

		await expect(getArtistGenres('can', fetcher)).resolves.toMatchObject({
			genres: [{ name: 'idm' }]
		});
	});

	test('links to the first MusicBrainz artist when no name matches', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('rock-id', 'rock', 'one'), artistRow('rock-id', 'rock', 'two')],
			listenBrainz: [
				{ artist_mbid: 'one', name: 'Inner Space' },
				{ artist_mbid: 'two', name: 'Something Else' }
			]
		});

		await expect(getArtistGenres('can', fetcher)).resolves.toMatchObject({
			name: 'CAN',
			url: 'https://musicbrainz.org/artist/one'
		});
	});

	test('links to the first known ID when ListenBrainz is down', async () => {
		const { fetcher } = createFetcher({
			deezer: { data: [{ id: 3, name: 'CAN' }] },
			wikidataById: [artistRow('rock-id', 'rock', 'one'), artistRow('rock-id', 'rock', 'two')],
			listenBrainz: { error: 'down' }
		});

		await expect(getArtistGenres('can', fetcher)).resolves.toMatchObject({
			url: 'https://musicbrainz.org/artist/one'
		});
	});
});

describe('genre tags in another spelling', () => {
	const tagRow = (tag: string, genreId: string, genre: string) => ({
		tag: { value: tag },
		genreId: { value: genreId },
		genre: { value: genre }
	});
	const tagged = (...artist: Array<{ tag: string; count: number; genre_mbid?: string }>) => ({
		deezer: { data: [{ id: 103605302, name: 'Mareux' }] },
		wikidataById: [{ artist: { value: 'first' }, mbid: { value: MBID } }],
		listenBrainz: [{ artist_mbid: MBID, name: 'Mareux', tag: { artist } }]
	});

	// MusicBrainz calls the genre "dark wave", so it gives the tag "darkwave" no ID.
	test('still count when the artist has no other genre, most voted first', async () => {
		const { fetcher, queries } = createFetcher({
			...tagged(
				{ tag: 'synthpop', count: 1 },
				{ tag: 'american', count: 9 },
				{ tag: 'Darkwave', count: 2 }
			),
			wikidataGenresByTag: [
				tagRow('synthpop', 'synth-id', 'synth-pop'),
				tagRow('darkwave', 'dark-id', 'dark wave music')
			]
		});

		const { genres } = await getArtistGenres('mareux', fetcher);

		expect(queries[1]).toContain('{ "american"@en "darkwave"@en "synthpop"@en }');
		expect(genres).toEqual([
			{ id: 'dark-id', name: 'dark wave', url: 'https://musicbrainz.org/genre/dark-id' },
			{ id: 'synth-id', name: 'synth-pop', url: 'https://musicbrainz.org/genre/synth-id' }
		]);
	});

	test('cost no extra request when the artist has a genre', async () => {
		const { fetcher, queries } = createFetcher(
			tagged({ tag: 'rock', count: 1, genre_mbid: 'rock-id' }, { tag: 'darkwave', count: 2 })
		);

		await getArtistGenres('mareux', fetcher);

		expect(queries).toHaveLength(1);
	});

	test('cannot change the query', async () => {
		const { fetcher, queries } = createFetcher(tagged({ tag: 'a"b\\c', count: 1 }));

		await expect(getArtistGenres('mareux', fetcher)).rejects.toMatchObject({
			message: 'No genres found'
		});
		expect(queries[1]).toContain('{ "a\\"b\\\\c"@en }');
	});

	test('are not looked up when there are none', async () => {
		const { fetcher, queries } = createFetcher(tagged());

		await expect(getArtistGenres('mareux', fetcher)).rejects.toMatchObject({
			message: 'No genres found'
		});
		expect(queries).toHaveLength(1);
	});
});

describe('Wikidata queries', () => {
	/** Collects one query of each kind the app sends. */
	async function collectQueries() {
		const artist = createFetcher({
			deezer: { data: [{ id: 4, name: 'Band' }] },
			wikidataSearch: [searchRow('band', 'Band')],
			wikidataByArtist: [artistRow('rock-id', 'rock')]
		});
		const genre = createFetcher({});

		await getArtistGenres('band', artist.fetcher);
		await getGenreInfo(MBID, genre.fetcher).catch(() => {});

		return [...artist.queries, ...genre.queries];
	}

	test('never end a statement with a bare number', async () => {
		const queries = await collectQueries();

		expect(queries).toHaveLength(4);
		// Wikidata reads "20." as an unfinished decimal and refuses the whole query.
		for (const query of queries) expect(query).not.toMatch(/\s\d+\./);
	});

	test('keep the written order, without which they time out', async () => {
		const [byDeezerId, search, byArtist] = await collectQueries();

		for (const query of [byDeezerId, search, byArtist]) {
			expect(query).toContain('hint:Query hint:optimizer "None".');
		}
	});
});

describe('failing services', () => {
	/** Runs a lookup whose every request fails and returns when each was sent. */
	async function recordAttempts(fail: () => Response) {
		vi.useFakeTimers();
		const timeouts = vi.spyOn(AbortSignal, 'timeout');
		const urls: string[] = [];
		const sentAt: number[] = [];
		const start = Date.now();
		const fetcher: typeof fetch = async (input) => {
			urls.push(String(input));
			sentAt.push(Date.now() - start);

			return fail();
		};

		const lookup = expect(getArtistGenres('can', fetcher)).rejects.toMatchObject({
			message: 'Could not contact the genre service'
		});
		await vi.runAllTimersAsync();
		await lookup;

		return { urls, sentAt, timeouts: timeouts.mock.calls.flat() };
	}

	test.each([
		['a server error', () => new Response('', { status: 500 })],
		[
			'a timeout',
			() => {
				throw new DOMException('Timed out', 'TimeoutError');
			}
		]
	])('gives up after four attempts with growing pauses on %s', async (_, fail) => {
		const { urls, sentAt, timeouts } = await recordAttempts(fail);

		expect(sentAt).toEqual([0, 300, 900, 1800]);
		expect(timeouts).toEqual([1500, 2000, 2500, 3000]);
		// Wikidata makes a request wait for an identical one that is still running.
		expect(urls.map((url) => new URL(url).searchParams.get('attempt'))).toEqual([
			null,
			'2',
			'3',
			'4'
		]);
		expect(console.error).toHaveBeenCalledTimes(1);
	});

	test.each([
		['a refusal', () => Response.json({ data: [] }, { status: 429 })],
		['a page that is not JSON', () => new Response('<html>')],
		[
			'an unreachable network',
			() => {
				throw new TypeError('fetch failed');
			}
		]
	])('does not repeat a request after %s', async (_, fail) => {
		const { urls } = await recordAttempts(fail);

		expect(urls).toHaveLength(1);
	});
});

describe('the failure log', () => {
	test.each([429, 500])('names the service and its answer, HTTP %i', async (status) => {
		vi.useFakeTimers();
		const lookup = getArtistGenres('can', async () => new Response('', { status })).catch(() => {});
		await vi.runAllTimersAsync();
		await lookup;

		expect(console.error).toHaveBeenCalledWith(
			'Request to api.deezer.com failed:',
			expect.objectContaining({ message: `HTTP ${status}` })
		);
	});
});

describe('getGenreInfo', () => {
	const article = (value: string) => ({ article: { value } });

	test('returns the introduction of the Wikipedia article', async () => {
		const { fetcher, queries, urls } = createFetcher({
			wikidataArticles: [article('https://en.wikipedia.org/wiki/Post-rock')],
			wikipedia: { title: 'Post-rock', extract: 'Post-rock is a genre.' }
		});

		await expect(getGenreInfo(MBID, fetcher)).resolves.toEqual({
			name: 'Post-rock',
			summary: 'Post-rock is a genre.'
		});
		expect(queries[0]).toContain(`wdt:P8052 "${MBID}"`);
		expect(urls[1].href).toBe('https://en.wikipedia.org/api/rest_v1/page/summary/Post-rock');
	});

	test('says not found when no article exists', async () => {
		const { fetcher } = createFetcher({ wikidataArticles: [] });

		await expect(getGenreInfo(MBID, fetcher)).rejects.toMatchObject({
			message: 'Genre not found'
		});
	});

	test.each(['', 'rock', `${MBID}" } #`])(
		'refuses the ID "%s" before it reaches a query',
		async (id) => {
			const fetcher = vi.fn<typeof fetch>();

			await expect(getGenreInfo(id, fetcher)).rejects.toMatchObject({ message: 'Invalid genre' });
			expect(fetcher).not.toHaveBeenCalled();
		}
	);
});
