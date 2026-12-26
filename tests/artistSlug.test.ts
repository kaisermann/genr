import { describe, expect, test } from 'vitest';
import { createArtistSlug, readArtistSlug } from '../src/lib/artistSlug';
import { isSameName } from '../src/lib/server/artistName';

describe('artist links', () => {
	test.each([
		['  Daft   Punk ', 'daft+punk'],
		['N.W.A', 'n.w.a'],
		['AC/DC', 'ac%2Fdc'],
		['Simon + Garfunkel', 'simon+%2B+garfunkel']
	])('writes "%s" as /%s', (name, slug) => {
		expect(createArtistSlug(name)).toBe(slug);
	});

	test('reads a link with stray plus signs', () => {
		expect(readArtistSlug('+daft+punk+')).toBe('daft punk');
	});

	test.each(['Daft Punk', 'N.W.A', 'R.E.M.', 'AC/DC', 'P!nk', '!!!', 'Céu', 'Who? What#', '100%'])(
		'a link to %s leads back to the same artist',
		(name) => {
			const openedSlug = decodeURIComponent(createArtistSlug(name));

			expect(isSameName(readArtistSlug(openedSlug), name)).toBe(true);
		}
	);

	test.each([
		['n+w+a', 'N.W.A'],
		['r+e+m+', 'R.E.M.'],
		['a+ha', 'a-ha'],
		['p+nk', 'P!nk'],
		['b+b+king', 'B.B. King']
	])('the older link form /%s still means %s', (slug, name) => {
		expect(isSameName(readArtistSlug(slug), name)).toBe(true);
	});

	test('keeps different artists apart', () => {
		expect(isSameName('!!!', '???')).toBe(false);
		expect(isSameName('Low', 'Slow')).toBe(false);
	});
});
