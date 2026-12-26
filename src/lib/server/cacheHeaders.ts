type CacheLifetime = {
	/** For Cloudflare's cache. Defaults to a day; old answers stay usable while it refreshes. */
	cloudflareSeconds?: number;
	/** For the visitor's browser. Without it, the browser always asks for a new version. */
	browserSeconds?: number;
};

const DAY_IN_SECONDS = 60 * 60 * 24;

/**
 * Builds the headers for a response that Cloudflare may cache.
 *
 * Cloudflare's lifetime goes in its own header, and `cache-control` stays
 * private, because SvelteKit's adapter also caches every public response. The
 * adapter ignores deploys, so its old pages would load scripts that no longer
 * exist.
 */
export function createCacheHeaders({
	cloudflareSeconds = DAY_IN_SECONDS,
	browserSeconds
}: CacheLifetime = {}) {
	return {
		'cache-control': browserSeconds ? `private, max-age=${browserSeconds}` : 'private, no-cache',
		'cloudflare-cdn-cache-control': `public, max-age=${cloudflareSeconds}, stale-while-revalidate=${30 * DAY_IN_SECONDS}`
	};
}

/** For an answer that is good enough to show once, but not to keep. */
export const NO_CACHE_HEADERS = { 'cache-control': 'no-store' };
