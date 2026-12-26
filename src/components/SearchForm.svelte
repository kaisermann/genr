<script module lang="ts">
	import { getCachedAliases, getCachedGenres, setCachedAliases, setCachedGenres } from '$lib/cache';
	import { debounceFn } from '$lib/debounceFn';
	import {
		createUpstreamFailureError,
		type ApiResponse,
		type ArtistWithGenres,
		type ApiError
	} from '$lib/genres';
	import type { SearchState } from '$lib/searchState';

	export type SearchPromise = Promise<ArtistWithGenres>;
	type Props = {
		term?: string;
		result?: ArtistWithGenres;
		error?: ApiError;
		state?: SearchState;
		onTermChange?: (term: string) => void;
	};
</script>

<script lang="ts">
	let {
		term = $bindable(''),
		result = $bindable<ArtistWithGenres | undefined>(),
		error = $bindable<ApiError | undefined>(),
		state: searchState = $bindable<SearchState>('idle'),
		onTermChange = () => {}
	}: Props = $props();

	let cachedGenres = getCachedGenres();
	let cachedAliases = getCachedAliases();

	// An id used to prevent stale promises from updating the result
	let activeSearchController: AbortController | undefined = undefined;

	const [handleSearch, cancelDebouncedSearch] = debounceFn((searchTerm: string) => {
		activeSearchController?.abort();

		const controller = new AbortController();
		activeSearchController = controller;

		const searchParams = new URLSearchParams({
			artist: searchTerm,
			// Keeps the browser from reusing an answer that an older version received.
			version: import.meta.env.VITE_APP_VERSION
		});

		const searchPromise: Promise<ApiResponse<ArtistWithGenres> | undefined> = window
			.fetch(`/api/genres?${searchParams}`, {
				signal: activeSearchController.signal
			})
			.then(async (response) => {
				const json = (await response
					.json()
					.catch(() => null)) as ApiResponse<ArtistWithGenres> | null;

				if (json?.error) return json;
				if (json?.data) return json;

				return { data: null, error: createUpstreamFailureError() };
			})
			.catch(() => {
				if (controller.signal.aborted) return;
				return { data: null, error: createUpstreamFailureError() };
			});

		// update the result
		searchPromise
			.then((json) => {
				if (controller.signal.aborted || json == null) return;
				if (json.error) {
					error = json.error;
					result = undefined;
				} else {
					error = undefined;
					result = json.data;
				}
			})
			.finally(() => {
				if (controller.signal.aborted) return;
				searchState = 'fulfilled';
			});

		// update cache
		searchPromise.then((json) => {
			if (controller.signal.aborted || json == null) return;
			if (json.error) return;

			const artist = json.data;
			if (artist.isPartial) return;

			const normalizedArtistName = artist.name.toLocaleLowerCase();

			// cache the artist and its genres
			setCachedGenres({ ...cachedGenres, [normalizedArtistName]: artist });

			// cache the artist's aliases
			if (searchTerm != null && searchTerm !== normalizedArtistName) {
				setCachedAliases({ ...cachedAliases, [searchTerm]: normalizedArtistName });
			}

			// update local cache variables
			cachedGenres = getCachedGenres();
			cachedAliases = getCachedAliases();
		});
	}, 500);

	// Cancels any pending search
	// - If the debounced method didn't run
	// - If the debounced method ran but the promise is still pending
	const cancelActiveSearch = () => {
		cancelDebouncedSearch();
		activeSearchController?.abort();
	};

	async function handleInputChange(e: Event) {
		cancelActiveSearch();
		searchState = 'idle';

		if (typeof window === 'undefined') return;

		const searchTerm = (e.target as HTMLInputElement).value.trim();
		onTermChange(searchTerm);

		const normalizedSearchTerm = searchTerm.toLocaleLowerCase();
		const possibleName = cachedAliases[normalizedSearchTerm] || normalizedSearchTerm;

		if (possibleName.length === 0) {
			result = undefined;
			error = undefined;
			return;
		}

		const isCached = cachedGenres?.[possibleName] != null;

		result = undefined;

		if (isCached) {
			result = cachedGenres[possibleName] as ArtistWithGenres;
			error = undefined;
			searchState = 'fulfilled';
			return;
		}

		searchState = 'loading';
		activeSearchController?.abort();
		handleSearch(possibleName);
	}

	/** The search already runs while typing, so submitting only hides the phone's keyboard. */
	function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	}
</script>

<form
	method="post"
	class:empty={term.length === 0}
	style="--letters: {term.length}"
	onsubmit={handleSubmit}
>
	<input
		id="artist-name"
		name="artistName"
		type="text"
		placeholder="Artist name..."
		aria-label="Artist Name"
		autocomplete="off"
		autocapitalize="words"
		spellcheck="false"
		enterkeyhint="search"
		bind:value={term}
		oninput={handleInputChange}
	/>
</form>

<style>
	/* Above the layout's tap area, so a tap in the field still places the cursor. */
	form {
		position: relative;
		z-index: 1;
	}

	input {
		font-size: clamp(1rem, 10vw, 8rem);
		line-height: 1.4;
		width: 100%;
		border: none;
		border-bottom: 2px solid;
		padding-left: 1rem;
		padding-right: 1rem;
	}

	@media (max-width: 48rem) {
		/* Without an artist, the search field is the whole screen until it is tapped. */
		form {
			display: flex;
			flex: 0 0 5rem;
			transition: flex-grow 0.25s ease-out;
		}

		form.empty:not(:focus-within) {
			flex-grow: 1;
		}

		input {
			height: 100%;
			/* Long names shrink instead of being cut off. */
			font-size: clamp(1.25rem, (100vw - 2rem) / (max(var(--letters), 1) * 0.55), 13vw);
			border-radius: 0;
		}

		input:focus {
			outline: none;
			border-bottom-width: 0.375rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		form {
			transition: none;
		}
	}
</style>
