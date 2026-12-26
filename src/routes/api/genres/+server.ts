import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	createBadRequestError,
	isArtistNotFoundError,
	isNoGenresFoundError,
	normalizeError,
	type ApiResponse,
	type ArtistWithGenres,
	type ApiError
} from '$lib/genres';
import { getArtistGenres } from '$lib/server/genres';

const SUCCESS_CACHE_HEADERS = {
	'cache-control': 'public, max-age=86400, stale-while-revalidate=2592000'
};

function errorStatus(error: ApiError) {
	if (isArtistNotFoundError(error) || isNoGenresFoundError(error)) return 404;
	return 502;
}

export const GET: RequestHandler = async ({ url }) => {
	const artistName = url.searchParams.get('artist');

	if (artistName == null || artistName.trim().length === 0) {
		const error = createBadRequestError('No name provided');
		const body: ApiResponse<ArtistWithGenres> = { data: null, error };
		return json(body, { status: 400 });
	}

	try {
		const data = await getArtistGenres(artistName);
		const body: ApiResponse<ArtistWithGenres> = { data, error: null };
		return json(body, {
			headers: data.isPartial ? { 'cache-control': 'no-store' } : SUCCESS_CACHE_HEADERS
		});
	} catch (err) {
		const error = normalizeError(err);
		const body: ApiResponse<ArtistWithGenres> = { data: null, error };
		return json(body, { status: errorStatus(error) });
	}
};
