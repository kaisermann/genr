/**
 * Reduces a name to what matters when comparing: no accents, case, spaces,
 * punctuation or leading "the". Without spaces, "n w a" equals "N.W.A". Names
 * made only of punctuation, such as "!!!", keep it.
 */
function normalizeName(name: string) {
	const simplified = name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLocaleLowerCase()
		.trim()
		.replace(/^the\s+/, '');

	return simplified.replace(/[^\p{L}\p{N}]/gu, '') || simplified;
}

export const isSameName = (a: string, b: string) => normalizeName(a) === normalizeName(b);

/** Counts the letters to add, remove or replace to turn one text into the other. */
function countEdits(a: string, b: string) {
	let previousRow = Array.from({ length: b.length + 1 }, (_, index) => index);

	for (let i = 1; i <= a.length; i++) {
		const row = [i];

		for (let j = 1; j <= b.length; j++) {
			const replaceCost = a[i - 1] === b[j - 1] ? 0 : 1;
			row.push(Math.min(row[j - 1] + 1, previousRow[j] + 1, previousRow[j - 1] + replaceCost));
		}

		previousRow = row;
	}

	return previousRow[b.length];
}

/** Says whether the typed text could mean this artist: part of the name, or a typo. */
export function isPlausibleName(typed: string, name: string) {
	const a = normalizeName(typed);
	const b = normalizeName(name);

	return b.includes(a) || countEdits(a, b) <= Math.max(a.length, b.length) / 3;
}
