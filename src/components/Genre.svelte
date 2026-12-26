<script lang="ts">
	import { type ApiResponse, type Genre, type GenreInfo } from '$lib/genres';

	let { genre }: { genre: Genre } = $props();

	let summary = $state<string | undefined>();
	let summaryPromise = $state<Promise<void> | undefined>();

	let mouse = $state([-1, -1]);

	let hasFailed = $state(false);
	let details = $state<HTMLElement | undefined>();

	const supportsHover = typeof window !== 'undefined' && window.matchMedia('(hover:hover)').matches;

	function loadSummary() {
		hasFailed = false;

		const searchParams = new URLSearchParams({ id: genre.id });

		summaryPromise = window
			.fetch(`/api/genre?${searchParams}`)
			.then(async (response) => {
				const json = (await response.json().catch(() => null)) as ApiResponse<GenreInfo> | null;

				if (json?.data) {
					summary = json.data.summary;
					return;
				}

				throw new Error(json?.error.message || 'Could not load genre summary');
			})
			.catch(() => {
				// Leave the badge usable; a later hover or tap can retry the summary request.
				summaryPromise = undefined;
				hasFailed = true;
			});
	}

	function loadSummaryOnce() {
		if (summaryPromise == null && summary == null) loadSummary();
	}

	function handleInteraction() {
		if (supportsHover) loadSummaryOnce();
	}

	/** Touch screens cannot hover, so a tap shows the description, with the link inside it. */
	function handleClick(event: MouseEvent) {
		if (supportsHover || details == null) return;

		event.preventDefault();
		loadSummaryOnce();
		details.showPopover();
	}

	let renderedSummary = $derived.by(() => {
		if (summary == null) return;
		const firstPeriod = summary.indexOf('.');

		// 80 just in case
		if (firstPeriod === -1) return `${summary.slice(0, 80)}...`;

		return summary.slice(0, firstPeriod + 1).trim();
	});
</script>

<div
	class="container"
	role="presentation"
	onmousemove={(e) => (mouse = [e.clientX, e.clientY])}
	style="
        --mouse-x: {mouse[0]}px;
        --mouse-y: {mouse[1]}px;
    "
>
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
	<a
		class="badge"
		href={genre.url}
		target="_blank"
		rel="noreferrer"
		onmouseover={handleInteraction}
		onfocus={handleInteraction}
		onclick={handleClick}
	>
		{genre.name}
	</a>

	{#if renderedSummary != null && renderedSummary.length > 0}
		<div class="summary">{renderedSummary}</div>
	{/if}

	<div class="details" popover bind:this={details} role="dialog" aria-label={genre.name}>
		<p class="details-name">{genre.name}</p>
		<p class="details-text" aria-live="polite">
			{#if renderedSummary}
				{renderedSummary}
			{:else if hasFailed}
				No description found for {genre.name}.
			{:else}
				Loading...
			{/if}
		</p>
		<div class="details-actions">
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a href={genre.url} target="_blank" rel="noreferrer">MusicBrainz</a>
			<button type="button" onclick={() => details?.hidePopover()}>Close</button>
		</div>
	</div>
</div>

<style>
	.container {
		position: relative;
	}

	.container:not(:hover) .summary {
		visibility: hidden;
	}

	.badge {
		appearance: none;
		text-decoration-style: solid;
		background-color: #000;
		color: white;
		padding: 0.5rem 1rem;
		cursor: pointer;
		text-decoration: underline solid;
		font-size: clamp(2rem, 3.5vw + 4.5vh, 10rem);
	}

	.badge:hover {
		text-decoration: underline dotted;
	}

	.summary :global(a) {
		color: #000;
	}

	.summary {
		position: fixed;
		top: 0;
		left: 0;
		z-index: 1;

		max-width: 400px;
		padding: 0.5rem;

		transform-origin: 0 0;
		transform: translate(calc(var(--mouse-x) + 1.5rem), calc(var(--mouse-y) + 1.5rem));

		font-size: clamp(1rem, 1.5vw + 1.5vh, 1.5rem);

		background: #fff;
		border: 0.5rem dashed #000;

		pointer-events: none;
	}

	.details {
		position: fixed;
		inset: auto 0.5rem 0.5rem;
		width: auto;
		max-height: 70dvh;
		padding: 1rem;
		overflow: auto;

		font-size: 1.125rem;
		color: #000;
		background: #fff;
		border: 0.5rem dashed #000;
	}

	.details-name {
		margin-bottom: 0.25rem;
		font-size: 1.5rem;
		font-weight: bold;
	}

	.details-actions {
		display: flex;
		justify-content: space-between;
		margin: 0.5rem -0.5rem -0.5rem;
	}

	.details-actions a,
	.details-actions button {
		padding: 0.75rem 0.5rem;
		color: #000;
		background: none;
		border: none;
		text-decoration: underline;
		cursor: pointer;
	}

	@media (hover: none) {
		.summary {
			visibility: hidden;
		}
	}

	@media (max-width: 48rem) {
		.container {
			display: flex;
			flex: 1;
		}

		.badge {
			display: flex;
			flex: 1;
			align-items: center;
			padding: 0.375rem 0.75rem;
			/* SearchResult picks a size at which every genre fits on its line. */
			font-size: var(--genre-size);
			line-height: 1.15;
			overflow-wrap: anywhere;
			text-decoration-thickness: 2px;
		}
	}
</style>
