import type { LayoutServerLoad } from './$types';
import { readArtistSlug } from '$lib/artistSlug';
import { normalizeError } from '$lib/genres';
import { createCacheHeaders, NO_CACHE_HEADERS } from '$lib/server/cacheHeaders';
import { getArtistGenres } from '$lib/server/genres';

// Load artist data in the server if artist is defined in the URL
export const load: LayoutServerLoad = async ({ fetch, params, setHeaders, url }) => {
	const pageUrl = url.href;
	const origin = url.origin;

	if (params.artistName === 'favicon.ico') return;

	const searchTerm = readArtistSlug(params.artistName ?? '');

	if (searchTerm) {
		try {
			const artistWithGenres = await getArtistGenres(searchTerm, fetch);

			setHeaders(artistWithGenres.isPartial ? NO_CACHE_HEADERS : createCacheHeaders());

			return {
				origin,
				pageUrl,
				searchTerm,
				artistWithGenres,
				error: undefined
			};
		} catch (error) {
			return {
				origin,
				pageUrl,
				searchTerm,
				artistWithGenres: undefined,
				error: normalizeError(error)
			};
		}
	}

	return { origin, pageUrl };
};
