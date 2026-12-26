import { sveltekit } from '@sveltejs/kit/vite';

/** @type {import('vitest/config').ViteUserConfig} */
const config = {
	plugins: [sveltekit()],
	// The Playwright tests in tests/e2e are not for Vitest.
	test: { include: ['tests/*.test.ts'] },
	define: {
		'import.meta.env.VITE_APP_VERSION': JSON.stringify(process.env.npm_package_version)
	}
};

export default config;
