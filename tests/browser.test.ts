import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	getCachedAliases,
	getCachedGenres,
	setCachedAliases,
	setCachedGenres
} from '../src/lib/cache';
import { debounceFn } from '../src/lib/debounceFn';

const can = { isPartial: false, name: 'CAN', url: 'https://example.org', genres: [] };

beforeEach(() => {
	const items = new Map<string, string>();
	const localStorage = {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value)
	};

	vi.useFakeTimers();
	vi.stubGlobal('localStorage', localStorage);
	vi.stubGlobal('window', globalThis);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('remembered searches', () => {
	test('start empty', () => {
		expect(getCachedGenres()).toEqual({});
		expect(getCachedAliases()).toEqual({});
	});

	test('keep artists and aliases apart', () => {
		setCachedGenres({ can });
		setCachedAliases({ cann: 'can' });

		expect(getCachedGenres()).toEqual({ can });
		expect(getCachedAliases()).toEqual({ cann: 'can' });
	});

	test('are empty on the server, which has no storage', () => {
		setCachedGenres({ can });
		vi.stubGlobal('window', undefined);

		expect(getCachedGenres()).toEqual({});
	});
});

describe('waiting for the user to stop typing', () => {
	test('searches once, for the last text', () => {
		const search = vi.fn();
		const [searchSoon] = debounceFn(search, 500);

		searchSoon('c');
		vi.advanceTimersByTime(499);
		searchSoon('can');
		vi.advanceTimersByTime(499);
		expect(search).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);
		expect(search.mock.calls).toEqual([['can']]);
	});

	test('does not search after it is cancelled', () => {
		const search = vi.fn();
		const [searchSoon, cancel] = debounceFn(search, 500);

		searchSoon('can');
		cancel();
		vi.runAllTimers();

		expect(search).not.toHaveBeenCalled();
	});
});
