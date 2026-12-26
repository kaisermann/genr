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
import { isPlausibleName, isSameName } from '$lib/server/artistName';
import { timeout } from '$lib/timeout';

// Two passing failures are common enough to try again: a few Wikidata queries in
// 100 stall for many seconds, and from Cloudflare's network about 1 ListenBrainz
// request in 8 fails its TLS handshake (HTTP 525).
const ATTEMPT_TIMEOUTS_MS = [1500, 2000, 2500, 3000];

// Server errors come in bursts, so wait a little longer before each new attempt.
const RETRY_DELAY_MS = 300;
const USER_AGENT = 'genr/1.0 (https://genr.kaisermann.me)';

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
				artist: SparqlValueSchema,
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
		artist_mbid: v.string(),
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

class ServerError extends Error {}

const isWorthRetrying = (error: unknown) =>
	error instanceof ServerError || (error instanceof Error && error.name === 'TimeoutError');

/**
 * Fetches JSON and validates it, trying again after a timeout or a
 * server error. Any other failure, or one on the last attempt, becomes an
 * upstream error.
 *
 * Each retry has a different URL, because Wikidata makes a request wait for an
 * identical one that is still running, so a plain retry would stall with it.
 */
async function requestJson<Schema extends v.GenericSchema>(
	url: string | URL,
	schema: Schema,
	fetcher: typeof fetch
): Promise<v.InferOutput<Schema>> {
	for (const [attempt, timeoutMs] of ATTEMPT_TIMEOUTS_MS.entries()) {
		const attemptUrl = new URL(url);
		if (attempt > 0) attemptUrl.searchParams.set('attempt', String(attempt + 1));

		try {
			const response = await fetcher(attemptUrl, {
				headers: { accept: 'application/json', 'user-agent': USER_AGENT },
				signal: AbortSignal.timeout(timeoutMs)
			});

			if (response.status >= 500) throw new ServerError(`HTTP ${response.status}`);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);

			return v.parse(schema, await response.json());
		} catch (error) {
			const isLastAttempt = attempt === ATTEMPT_TIMEOUTS_MS.length - 1;

			if (isWorthRetrying(error) && !isLastAttempt) {
				await timeout(RETRY_DELAY_MS * (attempt + 1));
				continue;
			}

			console.error(`Request to ${attemptUrl.hostname} failed:`, error);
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

/**
 * Turns what the user typed into an artist, tolerating typos.
 *
 * Deezer sorts by popularity, so "sleep" returns Lana Del Rey first and the
 * band Sleep far down the list. The most followed artist with the typed name
 * wins; without one, the first result counts only if it looks like a typo.
 */
async function findDeezerArtist(
	searchName: string,
	fetcher: typeof fetch
): Promise<DeezerArtist | undefined> {
	const url = new URL('https://api.deezer.com/search/artist');
	url.search = new URLSearchParams({ q: searchName, limit: '100' }).toString();

	const { data } = await requestJson(url, DeezerSearchSchema, fetcher);
	const [mostFollowedNamesake] = data
		.filter((artist) => isSameName(artist.name, searchName))
		.sort((a, b) => b.nb_fan - a.nb_fan);

	if (mostFollowedNamesake) return mostFollowedNamesake;

	const [firstResult] = data;

	return firstResult && isPlausibleName(searchName, firstResult.name) ? firstResult : undefined;
}

/**
 * Builds the query for an artist's MusicBrainz IDs (P434) and genres (P136),
 * best-known artist first.
 *
 * The optimizer hint keeps the patterns in the written order. Without it the
 * name match runs last and the query times out.
 */
const artistQuery = (artistPattern: string) => `
	SELECT ?artist ?mbid ?genreId ?genre WHERE {
		hint:Query hint:optimizer "None".
		${artistPattern}
		?artist wdt:P434 ?mbid; wikibase:sitelinks ?links.
		OPTIONAL {
			?artist wdt:P136 ?genreItem.
			?genreItem wdt:P8052 ?genreId; rdfs:label ?genre.
			FILTER(LANG(?genre) = "en")
		}
	}
	ORDER BY DESC(?links) ?artist ?mbid
	LIMIT 200`;

const LABEL_LANGUAGES = ['en', 'pt', 'es', 'fr', 'de', 'it', 'mul'];

const toTitleCase = (name: string) =>
	name.toLocaleLowerCase().replace(/(^|\s)\p{L}/gu, (start) => start.toLocaleUpperCase());

/** Keeps the rows of the best-known artist, since several can share a name. */
const selectFirstArtist = (rows: Array<ArtistRow>) =>
	rows.filter((row) => row.artist.value === rows[0].artist.value);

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

	if (byId.results.bindings.length > 0) return selectFirstArtist(byId.results.bindings);

	// Wikidata compares case too, and Deezer writes some names in capitals.
	const spellings = [...new Set([artist.name, toTitleCase(artist.name)])];

	// JSON string escapes are also valid SPARQL string escapes.
	const labels = spellings.flatMap((spelling) =>
		LABEL_LANGUAGES.map((language) => `${JSON.stringify(spelling)}@${language}`)
	);
	const byName = await queryWikidata(
		artistQuery(`VALUES ?name { ${labels.join(' ')} } ?artist rdfs:label ?name.`),
		ArtistRowsSchema,
		fetcher
	);

	return selectFirstArtist(byName.results.bindings);
}

/**
 * Loads the artist from ListenBrainz.
 *
 * MusicBrainz has one ID per alias, and Wikidata lists them all: Aphex Twin is
 * also Q-Chastic. The ID whose name matches is the one the user asked for.
 */
async function fetchListenBrainzArtist(mbids: Array<string>, name: string, fetcher: typeof fetch) {
	const url = new URL('https://api.listenbrainz.org/1/metadata/artist/');
	url.search = new URLSearchParams({ artist_mbids: mbids.join(','), inc: 'tag' }).toString();

	const artists = await requestJson(url, ListenBrainzArtistsSchema, fetcher);

	return artists.find((artist) => isSameName(artist.name, name)) ?? artists[0];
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
export async function getArtistGenres(
	searchName: string,
	fetcher: typeof fetch = fetch
): Promise<ArtistWithGenres> {
	const name = searchName.trim();
	if (!name) throw createBadRequestError('No name provided');

	const deezerArtist = await findDeezerArtist(name, fetcher);
	if (deezerArtist == null) throw createArtistNotFoundError();

	const rows = await findWikidataRows(deezerArtist, fetcher);
	if (rows.length === 0) throw createArtistNotFoundError();

	const mbids = [...new Set(rows.map((row) => row.mbid.value))];
	let isPartial = false;
	// Its failures can outlast every retry. Wikidata's genres beat an error page.
	const listenBrainzArtist = await fetchListenBrainzArtist(mbids, deezerArtist.name, fetcher).catch(
		() => {
			isPartial = true;
			return undefined;
		}
	);
	const tags = listenBrainzArtist?.tag?.artist ?? [];
	const genres = new Map<string, Genre>();

	for (const { tag, genre_mbid: id } of tags.toSorted((a, b) => b.count - a.count)) {
		if (id != null && !genres.has(id)) genres.set(id, createGenre(id, tag));
	}

	for (const { genreId, genre } of rows) {
		if (genreId == null || genre == null) continue;
		if (genres.has(genreId.value)) continue;

		// Wikidata says "pop music" where MusicBrainz says "pop".
		genres.set(genreId.value, createGenre(genreId.value, genre.value.replace(/ music$/i, '')));
	}

	if (genres.size === 0) {
		throw isPartial ? createUpstreamFailureError() : createGenresNotFoundError();
	}

	// MusicBrainz may use the original script ("ሙላቱ አስታጥቄ"), so its spelling counts
	// only when it is the name people search for.
	const hasFamiliarName =
		listenBrainzArtist != null && isSameName(listenBrainzArtist.name, deezerArtist.name);

	return {
		name: hasFamiliarName ? listenBrainzArtist.name : deezerArtist.name,
		url: `https://musicbrainz.org/artist/${listenBrainzArtist?.artist_mbid ?? mbids[0]}`,
		genres: [...genres.values()],
		isPartial
	};
}

/** Loads a genre's Wikipedia introduction, given its MusicBrainz genre ID (P8052). */
export async function getGenreInfo(id: string, fetcher: typeof fetch = fetch): Promise<GenreInfo> {
	// The ID goes into a query string, so nothing but a UUID may pass.
	if (!v.is(v.pipe(v.string(), v.uuid()), id)) throw createBadRequestError('Invalid genre');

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
