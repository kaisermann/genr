import { describe, expect, test } from 'vitest';
import { isPlausibleName, isSameName } from '../src/lib/server/artistName';

describe('the same name', () => {
	test.each([
		['ceu', 'Céu'],
		['CAN', 'can'],
		['beatles', 'The Beatles'],
		['the  beatles', ' The Beatles '],
		['bjork', 'Björk'],
		['nwa', 'N.W.A'],
		['!!!', '!!!']
	])('"%s" is %s', (a, b) => {
		expect(isSameName(a, b)).toBe(true);
	});

	test.each([
		['Sleep', 'Lana Del Rey'],
		['Boris', 'Boris Johnson'],
		['!!!', '???'],
		// Only the word "the" is optional, and only at the start.
		['Rapy', 'Therapy'],
		['Into Doors', 'Into the Doors']
	])('"%s" is not %s', (a, b) => {
		expect(isSameName(a, b)).toBe(false);
	});
});

describe('a plausible name', () => {
	test.each([
		['kendrick', 'Kendrick Lamar', 'part of the name'],
		['radiohed', 'Radiohead', 'a missing letter'],
		['raadiohead', 'Radiohead', 'an extra letter'],
		['radiohaed', 'Radiohead', 'two swapped letters'],
		['abcdef', 'abcdxy', 'exactly a third wrong'],
		['abd', 'abcd', 'a short name with a missing letter'],
		['abxc', 'abc', 'a short name with an extra letter'],
		['xycdef', 'abcdef', 'a wrong start'],
		['abxde', 'abcdef', 'a wrong and a missing letter']
	])('"%s" can mean %s: %s', (typed, name) => {
		expect(isPlausibleName(typed, name)).toBe(true);
	});

	test.each([
		['abcdef', 'abcxyz', 'half is wrong'],
		['xyzdef', 'abcdef', 'the wrong half comes first'],
		['ab', 'ac', 'too short for a typo'],
		['kendrick lamar', 'kendrick', 'the typed name says more'],
		['abcd', 'cdab', 'the same letters in another order']
	])('"%s" cannot mean %s: %s', (typed, name) => {
		expect(isPlausibleName(typed, name)).toBe(false);
	});
});
