[Genr](https://genr.kaisermann.me/yo+la+tengo)

Everytime that I want to know the genres of a specific artist I open Last.fm and search for the artist. I was bored and thought "why not have the most simple website to do this for me?" and here we are 😬.

It used Last.fm until December 2026, when Last.fm made its API require a Pro subscription.

## Where the data comes from

None of these need an API key:

1. **Deezer** turns the typed name into an artist and tolerates typos.
2. **Wikidata** maps the Deezer artist ID to a MusicBrainz ID, or is searched by name when it lacks the Deezer ID or the artist is not on Deezer. It also supplies genres for artists with few votes.
3. **ListenBrainz** returns the MusicBrainz community's genre votes ([CC BY-NC-SA 3.0](https://musicbrainz.org/doc/About/Data_License)).
4. **Wikipedia** provides the genre descriptions shown on hover ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)).

An artist that is missing from Wikidata shows as "Artist not found".

## Development

```sh
pnpm install
pnpm dev
```

Checks:

```sh
pnpm check
pnpm lint
pnpm test:unit
pnpm test:e2e
```

After changing logic or its tests, run `pnpm test:mutation` too. It takes about a minute. [Stryker](https://stryker-mutator.io) breaks the code in hundreds of small ways and runs the unit tests against each one. A "Survived" change is one no test noticed: add a test, unless the change makes no difference to visitors. The command fails when the tests catch less than 95%. It covers the TypeScript files, not the Svelte components, which `pnpm test:e2e` checks.

## Production

genr runs as a Cloudflare Worker, configured in `wrangler.jsonc`. To try the real Worker locally, run `pnpm preview`. To publish it, sign in with `pnpm wrangler login` or set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, then run:

```sh
pnpm run deploy
pnpm smoke:prod
```

Cloudflare caches successful responses in front of the Worker, and each deploy starts with an empty cache. Errors are not cached. The headers come from `src/lib/server/cacheHeaders.ts`, which explains why `cache-control` must stay private.

- Artist pages and `/api/genres?artist=...`: 1 day.
- `/api/genre?id=...`: 7 days.

After that, Cloudflare may serve the old answer for up to 30 days while it refreshes.

To smoke-test another address:

```sh
GENR_PRODUCTION_URL=https://example.workers.dev pnpm smoke:prod
```
