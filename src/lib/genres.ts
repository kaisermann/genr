const ERROR_CODE_ARTIST_NOT_FOUND = 6;
const ERROR_CODE_NO_GENRES_FOUND = 72671;
const ERROR_CODE_GENRE_NOT_FOUND = 72672;
const ERROR_CODE_UPSTREAM_FAILURE = 72673;
const ERROR_CODE_BAD_REQUEST = 10002;

export type ApiError = {
	code: number;
	message: string;
};

export type Genre = {
	/** MusicBrainz genre ID. */
	id: string;
	name: string;
	url: string;
};

export type GenreInfo = {
	name: string;
	summary: string;
};

export type ArtistWithGenres = {
	/** True when ListenBrainz was unreachable, so its genres are missing. Do not cache it. */
	isPartial: boolean;
	name: string;
	url: string;
	genres: Array<Genre>;
};

export type ApiSuccess<T> = {
	data: T;
	error: null;
};

export type ApiFailure = {
	data: null;
	error: ApiError;
};

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export function createBadRequestError(message = 'Bad request') {
	return { code: ERROR_CODE_BAD_REQUEST, message };
}

export function createGenreNotFoundError() {
	return { code: ERROR_CODE_GENRE_NOT_FOUND, message: 'Genre not found' };
}

export function createArtistNotFoundError() {
	return { code: ERROR_CODE_ARTIST_NOT_FOUND, message: 'Artist not found' };
}

export function createGenresNotFoundError() {
	return { code: ERROR_CODE_NO_GENRES_FOUND, message: 'No genres found' };
}

export function createUpstreamFailureError() {
	return { code: ERROR_CODE_UPSTREAM_FAILURE, message: 'Could not contact the genre service' };
}

export function normalizeError(error: unknown): ApiError {
	if (typeof error === 'object' && error != null && 'code' in error && 'message' in error) {
		const { code, message } = error;

		if (typeof code === 'number' && typeof message === 'string') {
			return { code, message };
		}
	}

	return createUpstreamFailureError();
}

export const isArtistNotFoundError = (error: unknown): error is ApiError => {
	if (typeof error !== 'object' || error == null) return false;

	return 'code' in error && error.code === ERROR_CODE_ARTIST_NOT_FOUND;
};

export const isNoGenresFoundError = (error: unknown): error is ApiError => {
	if (typeof error !== 'object' || error == null) return false;

	return 'code' in error && error.code === ERROR_CODE_NO_GENRES_FOUND;
};

export const isGenreNotFoundError = (error: unknown): error is ApiError => {
	if (typeof error !== 'object' || error == null) return false;

	return 'code' in error && error.code === ERROR_CODE_GENRE_NOT_FOUND;
};

export const isBadRequestError = (error: unknown): error is ApiError => {
	if (typeof error !== 'object' || error == null) return false;

	return 'code' in error && error.code === ERROR_CODE_BAD_REQUEST;
};
