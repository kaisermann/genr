<script lang="ts">
	import Genre from './Genre.svelte';
	import type { ArtistWithGenres, ApiError } from '$lib/genres';
	import type { SearchState } from '$lib/searchState';

	let {
		term,
		artist = undefined,
		error = undefined,
		state = 'idle'
	}: {
		term: string;
		artist?: ArtistWithGenres;
		error?: ApiError;
		state?: SearchState;
	} = $props();

	let genres = $derived(artist?.genres.slice(0, 8) ?? []);
	let longestName = $derived(Math.max(...genres.map((genre) => genre.name.length)));
</script>

<div class="result">
	{#if state === 'loading'}
		<div class="loading">
			Looking for the genres of '<strong>{term}</strong>'...
		</div>
	{:else if term.length !== 0}
		{#if error}
			<p class="error">{error.message}</p>
		{:else if artist != null}
			<div>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a class="name" href={artist.url} target="_blank" rel="noreferrer">
					{artist.name}
				</a>
			</div>

			<ul class="genres" style="--longest-name: {longestName}">
				{#each genres as genre (genre.id)}
					<li class="genre">
						<Genre {genre} />
					</li>
				{/each}
			</ul>
		{:else}
			<p class="error">Something weird is going on 🤔</p>
		{/if}
	{/if}
</div>

<style>
	.name {
		font-size: clamp(1rem, 1.5vw, 3rem);
		font-weight: bold;
		color: black;
	}

	.genres {
		display: flex;
		flex-wrap: wrap;
		gap: clamp(1rem, 2vw, 5rem);
		list-style: none;
		padding: 0;
		margin-top: 2rem;
	}

	.loading {
		font-size: clamp(2rem, 3.5vw + 4.5vh, 10rem);
		word-wrap: break-word;
	}

	.error {
		font-size: clamp(2rem, 3.5vw + 4.5vh, 10rem);
		color: red;
	}

	/* On a phone, the result fills the screen: the genres share the height as bars. */
	@media (max-width: 48rem) {
		.result {
			display: flex;
			flex: 1;
			flex-direction: column;
		}

		.name {
			display: inline-block;
			padding-block: 0.625rem;
			font-size: 1.25rem;
		}

		.genres {
			/* A letter is about half an em wide on average; 3.5rem is the space beside the text. */
			--genre-size: clamp(1.75rem, (100vw - 3.5rem) / (var(--longest-name) * 0.52), 6rem);

			flex: 1;
			flex-direction: column;
			flex-wrap: nowrap;
			gap: 0.375rem;
			margin-top: 0.25rem;
		}

		.genre {
			display: flex;
			flex: 1 0 auto;
		}

		.loading,
		.error {
			font-size: 15vw;
			line-height: 1.05;
			overflow-wrap: anywhere;
		}

		.error {
			font-size: 19vw;
		}
	}
</style>
