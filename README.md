[Genr](https://genr.netlify.app/yo+la+tengo)

Everytime that I want to know the genres of a specific artist I open Last.fm and search for the artist. I was bored and thought "why not have the most simple website to do this for me?" and here we are 😬.

It used Last.fm until December 2026, when Last.fm made its API require a Pro subscription.

## Where the data comes from

None of these need an API key:

1. **Deezer** turns the typed name into an artist and tolerates typos.
2. **Wikidata** maps the Deezer artist ID to a MusicBrainz ID, or matches by exact name when it lacks the Deezer ID. It also supplies genres for artists with few votes.
3. **ListenBrainz** returns the MusicBrainz community's genre votes ([CC BY-NC-SA 3.0](https://musicbrainz.org/doc/About/Data_License)).
4. **Wikipedia** provides the genre descriptions shown on hover ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)).

An artist that is missing from Deezer or Wikidata shows as "Artist not found".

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

## Production

Netlify should build with Node 22 and pnpm 10.18.0, as configured in `netlify.toml`.

Successful API responses are cacheable:

- `/api/genres?artist=...`: 1 hour HTTP max-age, 1 day stale-while-revalidate.
- `/api/genre?id=...`: 1 day HTTP max-age, 7 days stale-while-revalidate.

The server also keeps a warm in-memory cache for lookups. It dedupes concurrent
misses, does not cache failures, and can serve stale successful values while refreshing.
Because Netlify functions are ephemeral, this cache is an optimization only; correctness
must not depend on a warm process.

After deploy, run:

```sh
pnpm smoke:prod
```

To smoke-test another deployment URL:

```sh
GENR_PRODUCTION_URL=https://example.netlify.app pnpm smoke:prod
```
