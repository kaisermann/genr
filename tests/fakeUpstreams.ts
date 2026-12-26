export const MBID = '13501c7d-d181-45ba-af52-5f101d8516a0';

export const artistRow = (genreId: string, genre: string, mbid = MBID, artist = 'first') => ({
	artist: { value: artist },
	mbid: { value: mbid },
	genreId: { value: genreId },
	genre: { value: genre }
});

export const searchRow = (artist: string, names: string) => ({
	artist: { value: artist },
	names: { value: names }
});

type Upstreams = {
	deezer?: unknown;
	wikidataById?: Array<unknown>;
	wikidataSearch?: Array<unknown>;
	wikidataByArtist?: Array<unknown>;
	wikidataGenresByTag?: Array<unknown>;
	wikidataArticles?: Array<unknown>;
	listenBrainz?: unknown;
	wikipedia?: unknown;
};

/** Answers like the real services and records the URLs and Wikidata queries it receives. */
export function createFetcher(upstreams: Upstreams) {
	const queries: string[] = [];
	const urls: URL[] = [];

	const fetcher = async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		urls.push(url);

		if (url.hostname === 'api.deezer.com') return Response.json(upstreams.deezer);
		if (url.hostname === 'api.listenbrainz.org') return Response.json(upstreams.listenBrainz ?? []);

		if (url.hostname === 'en.wikipedia.org') return Response.json(upstreams.wikipedia);

		const query = url.searchParams.get('query') ?? '';
		queries.push(query);

		let rows = upstreams.wikidataByArtist;
		if (query.includes('P2722')) rows = upstreams.wikidataById;
		if (query.includes('gsrsearch')) rows = upstreams.wikidataSearch;

		if (query.includes('VALUES ?tag')) rows = upstreams.wikidataGenresByTag;
		if (query.includes('schema:about')) rows = upstreams.wikidataArticles;

		return Response.json({ results: { bindings: rows ?? [] } });
	};

	return { fetcher: fetcher as typeof fetch, queries, urls };
}
