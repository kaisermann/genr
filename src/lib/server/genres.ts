import * as v from 'valibot';
import {
	createArtistNotFoundError,
	createBadRequestError,
	createGenreNotFoundError,
	createGenresNotFoundError,
	createUpstreamFailureError,
	type ArtistWithGenres,
	type Genre,
	type GenreInfo
} from '$lib/genres';
import { createCache } from '$lib/server/cache';

const ARTIST_CACHE_MAX_AGE_MS = 1000 * 60 * 60 * 12;
const GENRE_CACHE_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7;
const STALE_WHILE_REVALIDATE_MS = 1000 * 60 * 60 * 24 * 30;
// Wikidata usually answers within a second but stalls now and then, and a second
// attempt is normally fast. So: give up early once, then wait longer.
const ATTEMPT_TIMEOUTS_MS = [3000, 5000];
const USER_AGENT = 'artist-genre-lookup/1.0';

const artistCache = createCache<ArtistWithGenres>({
	maxAgeMs: ARTIST_CACHE_MAX_AGE_MS,
	staleWhileRevalidateMs: STALE_WHILE_REVALIDATE_MS
});

const genreCache = createCache<GenreInfo>({
	maxAgeMs: GENRE_CACHE_MAX_AGE_MS,
	staleWhileRevalidateMs: STALE_WHILE_REVALIDATE_MS
});

const DeezerSearchSchema = v.object({
	data: v.array(
		v.object({
			id: v.pipe(v.number(), v.integer()),
			name: v.string(),
			nb_fan: v.optional(v.number(), 0)
		})
	)
});

type DeezerArtist = v.InferOutput<typeof DeezerSearchSchema>['data'][number];

const SparqlValueSchema = v.object({ value: v.string() });

const ArtistRowsSchema = v.object({
	results: v.object({
		bindings: v.array(
			v.object({
				mbid: SparqlValueSchema,
				genreId: v.optional(SparqlValueSchema),
				genre: v.optional(SparqlValueSchema)
			})
		)
	})
});

type ArtistRow = v.InferOutput<typeof ArtistRowsSchema>['results']['bindings'][number];

const ArticleRowsSchema = v.object({
	results: v.object({ bindings: v.array(v.object({ article: SparqlValueSchema })) })
});

const ListenBrainzArtistsSchema = v.array(
	v.object({
		name: v.string(),
		tag: v.optional(
			v.object({
				artist: v.optional(
					v.array(
						v.object({
							tag: v.string(),
							count: v.number(),
							genre_mbid: v.optional(v.string())
						})
					)
				)
			})
		)
	})
);

const WikipediaSummarySchema = v.object({ title: v.string(), extract: v.string() });

const isTimeout = (error: unknown) => error instanceof Error && error.name === 'TimeoutError';

/**
 * Fetches JSON and validates it, trying again after a timeout. Any other
 * failure, or a second timeout, becomes an upstream error.
 */
async function requestJson<Schema extends v.GenericSchema>(
	url: string | URL,
	schema: Schema,
	fetcher: typeof fetch
): Promise<v.InferOutput<Schema>> {
	for (const [attempt, timeoutMs] of ATTEMPT_TIMEOUTS_MS.entries()) {
		try {
			const response = await fetcher(url, {
				headers: { accept: 'application/json', 'user-agent': USER_AGENT },
				signal: AbortSignal.timeout(timeoutMs)
			});

			if (!response.ok) throw new Error(`HTTP ${response.status}`);

			return v.parse(schema, await response.json());
		} catch (error) {
			const isLastAttempt = attempt === ATTEMPT_TIMEOUTS_MS.length - 1;
			if (isTimeout(error) && !isLastAttempt) continue;

			console.error(`Request to ${new URL(url).hostname} failed:`, error);
			break;
		}
	}

	throw createUpstreamFailureError();
}

function queryWikidata<Schema extends v.GenericSchema>(
	query: string,
	schema: Schema,
	fetcher: typeof fetch
) {
	const url = new URL('https://query.wikidata.org/sparql');
	url.search = new URLSearchParams({ format: 'json', query }).toString();

	return requestJson(url, schema, fetcher);
}

const normalizeName = (name: string) =>
	name.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim();

/**
 * Turns what the user typed into an artist, tolerating typos.
 *
 * Deezer's first result is not always the exact match ("can" returns The
 * Cranberries first), so the most followed artist with that exact name wins.
 */
async function findDeezerArtist(
	searchName: string,
	fetcher: typeof fetch
): Promise<DeezerArtist | undefined> {
	const url = new URL('https://api.deezer.com/search/artist');
	url.search = new URLSearchParams({ q: searchName, limit: '10' }).toString();

	const { data } = await requestJson(url, DeezerSearchSchema, fetcher);
	const [mostFollowedExactMatch] = data
		.filter((artist) => normalizeName(artist.name) === normalizeName(searchName))
		.sort((a, b) => b.nb_fan - a.nb_fan);

	return mostFollowedExactMatch ?? data[0];
}

/**
 * Builds the query for an artist's MusicBrainz ID (P434) and genres (P136),
 * best-known artist first.
 *
 * The optimizer hint keeps the patterns in the written order. Without it the
 * name match runs last and the query times out.
 */
const artistQuery = (artistPattern: string) => `
	SELECT ?mbid ?genreId ?genre WHERE {
		hint:Query hint:optimizer "None".
		${artistPattern}
		?artist wdt:P434 ?mbid; wikibase:sitelinks ?links.
		OPTIONAL {
			?artist wdt:P136 ?genreItem.
			?genreItem wdt:P8052 ?genreId; rdfs:label ?genre.
			FILTER(LANG(?genre) = "en")
		}
	}
	ORDER BY DESC(?links) ?mbid
	LIMIT 60`;

const LABEL_LANGUAGES = ['en', 'pt', 'es', 'fr', 'de', 'it', 'mul'];

/** Finds the artist by Deezer ID (P2722), or by exact name when Wikidata lacks the ID. */
async function findWikidataRows(
	artist: DeezerArtist,
	fetcher: typeof fetch
): Promise<Array<ArtistRow>> {
	const byId = await queryWikidata(
		artistQuery(`?artist wdt:P2722 "${artist.id}".`),
		ArtistRowsSchema,
		fetcher
	);

	if (byId.results.bindings.length > 0) return byId.results.bindings;

	// JSON string escapes are also valid SPARQL string escapes.
	const labels = LABEL_LANGUAGES.map((language) => `${JSON.stringify(artist.name)}@${language}`);
	const byName = await queryWikidata(
		artistQuery(`VALUES ?name { ${labels.join(' ')} } ?artist rdfs:label ?name.`),
		ArtistRowsSchema,
		fetcher
	);

	return byName.results.bindings;
}

async function fetchListenBrainzArtist(mbid: string, fetcher: typeof fetch) {
	const url = new URL('https://api.listenbrainz.org/1/metadata/artist/');
	url.search = new URLSearchParams({ artist_mbids: mbid, inc: 'tag' }).toString();

	const [artist] = await requestJson(url, ListenBrainzArtistsSchema, fetcher);

	return artist;
}

const createGenre = (id: string, name: string): Genre => ({
	id,
	name: name.toLocaleLowerCase(),
	url: `https://musicbrainz.org/genre/${id}`
});

/**
 * Looks up an artist's genres.
 *
 * ListenBrainz genres come first, most voted first. Wikidata's follow, because
 * lesser-known artists often have few or no votes. Only tags that MusicBrainz
 * recognizes as genres have an ID, which leaves out tags such as "british".
 */
export async function fetchArtistGenres(
	searchName: string,
	fetcher: typeof fetch = fetch
): Promise<ArtistWithGenres> {
	const deezerArtist = await findDeezerArtist(searchName, fetcher);
	if (deezerArtist == null) throw createArtistNotFoundError();

	const rows = await findWikidataRows(deezerArtist, fetcher);
	const mbid = rows[0]?.mbid.value;
	if (mbid == null) throw createArtistNotFoundError();

	const listenBrainzArtist = await fetchListenBrainzArtist(mbid, fetcher);
	const tags = listenBrainzArtist?.tag?.artist ?? [];
	const genres = new Map<string, Genre>();

	for (const { tag, genre_mbid: id } of tags.toSorted((a, b) => b.count - a.count)) {
		if (id != null && !genres.has(id)) genres.set(id, createGenre(id, tag));
	}

	for (const { mbid: rowMbid, genreId, genre } of rows) {
		if (rowMbid.value !== mbid || genreId == null || genre == null) continue;
		if (genres.has(genreId.value)) continue;

		// Wikidata says "pop music" where MusicBrainz says "pop".
		genres.set(genreId.value, createGenre(genreId.value, genre.value.replace(/ music$/i, '')));
	}

	if (genres.size === 0) throw createGenresNotFoundError();

	return {
		name: listenBrainzArtist?.name ?? deezerArtist.name,
		url: `https://musicbrainz.org/artist/${mbid}`,
		genres: [...genres.values()]
	};
}

export async function getArtistGenres(
	searchName: string,
	fetcher?: typeof fetch
): Promise<ArtistWithGenres> {
	const name = searchName.trim();
	if (!name) throw createBadRequestError('No name provided');

	const { value } = await artistCache.get(name.toLocaleLowerCase(), () =>
		fetchArtistGenres(name, fetcher)
	);

	return value;
}

/** Loads a genre's Wikipedia introduction, given its MusicBrainz genre ID (P8052). */
async function fetchGenreInfo(id: string, fetcher: typeof fetch = fetch): Promise<GenreInfo> {
	const { results } = await queryWikidata(
		`SELECT ?article WHERE {
			?genre wdt:P8052 "${id}".
			?article schema:about ?genre; schema:isPartOf <https://en.wikipedia.org/>.
		} LIMIT 1`,
		ArticleRowsSchema,
		fetcher
	);
	const article = results.bindings[0]?.article.value;
	if (article == null) throw createGenreNotFoundError();

	const summary = await requestJson(
		article.replace('/wiki/', '/api/rest_v1/page/summary/'),
		WikipediaSummarySchema,
		fetcher
	);

	return { name: summary.title, summary: summary.extract };
}

export async function getGenreInfo(id: string): Promise<GenreInfo> {
	// The ID goes into a query string, so nothing but a UUID may pass.
	if (!v.is(v.pipe(v.string(), v.uuid()), id)) throw createBadRequestError('Invalid genre');

	const { value } = await genreCache.get(id, () => fetchGenreInfo(id));

	return value;
}
