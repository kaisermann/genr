export const getFromLocalStorage = (key: string) => {
	if (typeof window === 'undefined') return null;

	return JSON.parse(window.localStorage.getItem(key) || 'null');
};
