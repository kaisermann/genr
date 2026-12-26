import type { Handle } from '@sveltejs/kit';
import { NO_CACHE_HEADERS } from '$lib/server/cacheHeaders';

/**
 * Keeps every response out of caches unless it says how long it may stay.
 *
 * Cloudflare stores a page without cache headers for a while, so one failed
 * lookup would show its error page to every later visitor.
 */
export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);

	if (!response.headers.has('cache-control')) {
		response.headers.set('cache-control', NO_CACHE_HEADERS['cache-control']);
	}

	return response;
};
