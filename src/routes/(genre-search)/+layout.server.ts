import type { LayoutServerLoad } from './$types';
import { normalizeError } from '$lib/genres';
import { createCacheHeaders, NO_CACHE_HEADERS } from '$lib/server/cacheHeaders';
import { getArtistGenres } from '$lib/server/genres';

// Load artist data in the server if artist is defined in the URL
export const load: LayoutServerLoad = async ({ fetch, params, setHeaders, url }) => {
	const pageUrl = url.href;
	const origin = url.origin;

	if (params.artistName === 'favicon.ico') return;

	const normalizedName = params.artistName?.replace(/[^\p{L}\p{M}\p{N}_]/gu, ' ') || '';

	if (normalizedName) {
		try {
			const artistWithGenres = await getArtistGenres(normalizedName, fetch);

			setHeaders(artistWithGenres.isPartial ? NO_CACHE_HEADERS : createCacheHeaders());

			return {
				origin,
				pageUrl,
				searchTerm: normalizedName,
				artistWithGenres,
				error: undefined
			};
		} catch (error) {
			return {
				origin,
				pageUrl,
				searchTerm: normalizedName,
				artistWithGenres: undefined,
				error: normalizeError(error)
			};
		}
	}

	return { origin, pageUrl };
};
