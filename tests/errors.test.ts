import { describe, expect, test } from 'vitest';
import {
	createArtistNotFoundError,
	createBadRequestError,
	createGenreNotFoundError,
	createGenresNotFoundError,
	createUpstreamFailureError,
	isArtistNotFoundError,
	isBadRequestError,
	isGenreNotFoundError,
	isNoGenresFoundError,
	normalizeError
} from '../src/lib/genres';

// Browsers with an older page still open read these numbers, so they must not change.
const errors = [
	{ error: createArtistNotFoundError(), code: 6, isKind: isArtistNotFoundError },
	{ error: createGenresNotFoundError(), code: 72671, isKind: isNoGenresFoundError },
	{ error: createGenreNotFoundError(), code: 72672, isKind: isGenreNotFoundError },
	{ error: createUpstreamFailureError(), code: 72673, isKind: undefined },
	{ error: createBadRequestError(), code: 10002, isKind: isBadRequestError }
];
const notErrors = [undefined, null, 'text', 6, {}, { code: '6', message: 'text' }, { code: 6 }];

describe('errors', () => {
	test.each(errors)('$error.message keeps its code $code', ({ error, code }) => {
		expect(error.code).toBe(code);
		expect(error.message).not.toBe('');
		expect(normalizeError(error)).toEqual(error);
	});

	test('each check recognizes only its own error', () => {
		for (const { isKind, code } of errors) {
			if (isKind == null) continue;

			expect(errors.filter(({ error }) => isKind(error)).map((other) => other.code)).toEqual([
				code
			]);
			for (const value of [undefined, null, 'text', {}]) expect(isKind(value)).toBe(false);
		}
	});

	test.each([...notErrors, { message: 'no code' }, { code: 6, message: 7 }, new Error('secret')])(
		'reports %o as a service failure',
		(value) => {
			expect(normalizeError(value)).toEqual(createUpstreamFailureError());
		}
	);
});
