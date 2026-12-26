/**
 * Writes an artist's name as a URL path segment: "Daft Punk" becomes
 * "daft+punk". Punctuation stays, since names such as "!!!" have nothing else.
 */
export const createArtistSlug = (name: string) =>
	name.trim().toLocaleLowerCase().split(/\s+/).map(encodeURIComponent).join('+');

/** Reads the name back from the path segment, which SvelteKit has already decoded. */
export const readArtistSlug = (slug: string) => slug.replaceAll('+', ' ').trim();
