import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	createBadRequestError,
	isBadRequestError,
	isGenreNotFoundError,
	normalizeError,
	type ApiError,
	type ApiResponse,
	type GenreInfo
} from '$lib/genres';
import { getGenreInfo } from '$lib/server/genres';

const SUCCESS_CACHE_HEADERS = {
	'cache-control': 'public, max-age=604800, stale-while-revalidate=2592000'
};

function errorStatus(error: ApiError) {
	if (isBadRequestError(error)) return 400;
	if (isGenreNotFoundError(error)) return 404;
	return 502;
}

export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id');

	if (id == null || id.trim().length === 0) {
		const error = createBadRequestError('No genre provided');
		const body: ApiResponse<GenreInfo> = { data: null, error };
		return json(body, { status: 400 });
	}

	try {
		const data = await getGenreInfo(id);
		const body: ApiResponse<GenreInfo> = { data, error: null };
		return json(body, { headers: SUCCESS_CACHE_HEADERS });
	} catch (err) {
		const error = normalizeError(err);
		const body: ApiResponse<GenreInfo> = { data: null, error };
		return json(body, { status: errorStatus(error) });
	}
};
