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

const ArtistNamesSchema = v.object({
	results: v.object({
		bindings: v.array(v.object({ artist: SparqlValueSchema, names: SparqlValueSchema }))
	})
});

const GenreRowsSchema = v.object({
	results: v.object({
		bindings: v.array(
			v.object({ tag: SparqlValueSchema, genreId: SparqlValueSchema, genre: SparqlValueSchema })
		)
	})
});

const ArticleRowsSchema = v.object({
	results: v.object({ bindings: v.array(v.object({ article: SparqlValueSchema })) })
});

type FoundArtist = {
	/** What the artist is known as, the main name first. */
	names: Array<string>;
	rows: Array<ArtistRow>;
};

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

const isKnownAs = (names: Array<string>, name: string) =>
	names.some((knownName) => isSameName(knownName, name));

/** Loads the rows of the best-known artist that matches the pattern. */
async function queryArtist(artistPattern: string, fetcher: typeof fetch) {
	const { results } = await queryWikidata(artistQuery(artistPattern), ArtistRowsSchema, fetcher);

	return results.bindings.filter((row) => row.artist.value === results.bindings[0].artist.value);
}

/**
 * Searches Wikidata for an artist by name. Real names count before aliases,
 * since "Boris" is also an alias of Boris Johnson, and then the best known wins.
 *
 * The search ignores case and punctuation and knows aliases, so "gybe" finds
 * Godspeed You! Black Emperor. It also returns loosely related artists, so a
 * result counts only when one of its names is the name we look for.
 */
async function searchWikidataArtist(
	name: string,
	fetcher: typeof fetch
): Promise<FoundArtist | undefined> {
	// Without punctuation, the name cannot contain search operators or quotes.
	const words = name.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
	if (!words) return undefined;

	const { results } = await queryWikidata(
		`SELECT ?artist ?links (GROUP_CONCAT(DISTINCT ?name; separator="\\n") AS ?names) WHERE {
			hint:Query hint:optimizer "None".
			SERVICE wikibase:mwapi {
				bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "Generator".
				bd:serviceParam wikibase:limit "20".
				bd:serviceParam mwapi:generator "search"; mwapi:gsrlimit "20".
				bd:serviceParam mwapi:gsrsearch "${words} haswbstatement:P434".
				?artist wikibase:apiOutputItem mwapi:title.
			}
			VALUES (?kind ?rank) { (rdfs:label 1) (skos:altLabel 2) }
			?artist wikibase:sitelinks ?links; ?kind ?name.
			FILTER(LANG(?name) IN ("en", "mul", "pt", "es", "fr", "de", "it"))
		}
		GROUP BY ?artist ?links ?rank
		ORDER BY ?rank DESC(?links)`,
		ArtistNamesSchema,
		fetcher
	);

	const candidates = results.bindings.map(({ artist, names }) => ({
		id: artist.value,
		names: names.value.split('\n')
	}));
	const match = candidates.find((candidate) => isKnownAs(candidate.names, name));
	if (match == null) return undefined;

	return {
		names: candidates.filter(({ id }) => id === match.id).flatMap(({ names }) => names),
		rows: await queryArtist(`VALUES ?artist { <${match.id}> }`, fetcher)
	};
}

/**
 * Finds the artist through Deezer, which understands typos, and then Wikidata.
 *
 * Wikidata is searched by name when it lacks the Deezer ID (P2722), or when the
 * artist is not on Deezer at all.
 */
async function findArtist(
	searchName: string,
	fetcher: typeof fetch
): Promise<FoundArtist | undefined> {
	const deezerArtist = await findDeezerArtist(searchName, fetcher);
	if (deezerArtist == null) return searchWikidataArtist(searchName, fetcher);

	const rows = await queryArtist(`?artist wdt:P2722 "${deezerArtist.id}".`, fetcher);
	if (rows.length > 0) return { names: [deezerArtist.name], rows };

	return searchWikidataArtist(deezerArtist.name, fetcher);
}

/**
 * Loads the artist from ListenBrainz.
 *
 * MusicBrainz has one ID per alias, and Wikidata lists them all: Aphex Twin is
 * also Q-Chastic. The ID whose name matches is the one the user asked for.
 */
async function fetchListenBrainzArtist(
	mbids: Array<string>,
	names: Array<string>,
	fetcher: typeof fetch
) {
	const url = new URL('https://api.listenbrainz.org/1/metadata/artist/');
	url.search = new URLSearchParams({ artist_mbids: mbids.join(','), inc: 'tag' }).toString();

	const artists = await requestJson(url, ListenBrainzArtistsSchema, fetcher);

	return artists.find((artist) => isKnownAs(names, artist.name)) ?? artists[0];
}

const createGenre = (id: string, name: string): Genre => ({
	id,
	name: name.toLocaleLowerCase(),
	url: `https://musicbrainz.org/genre/${id}`
});

/** Wikidata says "pop music" where MusicBrainz says "pop". */
const createWikidataGenre = (id: string, label: string) =>
	createGenre(id, label.replace(/ music$/i, ''));

/**
 * Finds the genres that tags mean when they use another spelling, such as
 * "darkwave" for "dark wave", in the order of the tags. Wikidata knows the
 * spellings; tags that are not genres, such as "british", match nothing.
 */
async function findGenresByTag(tags: Array<string>, fetcher: typeof fetch): Promise<Array<Genre>> {
	if (tags.length === 0) return [];

	// Anyone can write a tag. JSON and SPARQL escape text the same way.
	const values = tags.map((tag) => `${JSON.stringify(tag.toLocaleLowerCase())}@en`).join(' ');
	const { results } = await queryWikidata(
		`SELECT ?tag ?genreId ?genre WHERE {
			hint:Query hint:optimizer "None".
			VALUES ?tag { ${values} }
			?item rdfs:label|skos:altLabel ?tag; wdt:P8052 ?genreId; rdfs:label ?genre.
			FILTER(LANG(?genre) = "en")
		}`,
		GenreRowsSchema,
		fetcher
	);

	return tags.flatMap((tag) =>
		results.bindings
			.filter((row) => row.tag.value === tag.toLocaleLowerCase())
			.map((row) => createWikidataGenre(row.genreId.value, row.genre.value))
	);
}

/**
 * Looks up an artist's genres.
 *
 * ListenBrainz genres come first, most voted first. Wikidata's follow, because
 * lesser-known artists often have few or no votes. Only tags that MusicBrainz
 * recognizes as genres have an ID, which leaves out tags such as "british". When
 * that leaves nothing, the other tags may still be genres in another spelling.
 */
export async function getArtistGenres(
	searchName: string,
	fetcher: typeof fetch = fetch
): Promise<ArtistWithGenres> {
	const name = searchName.trim();
	if (!name) throw createBadRequestError('No name provided');

	const artist = await findArtist(name, fetcher);
	if (artist == null || artist.rows.length === 0) throw createArtistNotFoundError();

	const { names, rows } = artist;
	const mbids = [...new Set(rows.map((row) => row.mbid.value))];
	let isPartial = false;
	// Its failures can outlast every retry. Wikidata's genres beat an error page.
	const listenBrainzArtist = await fetchListenBrainzArtist(mbids, names, fetcher).catch(() => {
		isPartial = true;
		return undefined;
	});
	const tags = (listenBrainzArtist?.tag?.artist ?? []).toSorted((a, b) => b.count - a.count);
	const genres = new Map<string, Genre>();

	for (const { tag, genre_mbid: id } of tags) {
		if (id != null && !genres.has(id)) genres.set(id, createGenre(id, tag));
	}

	for (const { genreId, genre } of rows) {
		if (genreId == null || genre == null) continue;
		if (genres.has(genreId.value)) continue;

		genres.set(genreId.value, createWikidataGenre(genreId.value, genre.value));
	}

	if (genres.size === 0) {
		const tagNames = tags.map(({ tag }) => tag);

		for (const genre of await findGenresByTag(tagNames, fetcher)) genres.set(genre.id, genre);
	}

	if (genres.size === 0) {
		throw isPartial ? createUpstreamFailureError() : createGenresNotFoundError();
	}

	// MusicBrainz may use the original script ("ሙላቱ አስታጥቄ"), so its spelling counts
	// only when it is the name people search for.
	const hasFamiliarName = listenBrainzArtist != null && isKnownAs(names, listenBrainzArtist.name);

	return {
		name: hasFamiliarName ? listenBrainzArtist.name : names[0],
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
