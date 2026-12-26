import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: './tests/e2e',
	// The tests use the live services, and a lookup may retry slow ones for several seconds.
	expect: { timeout: 15_000 },
	webServer: {
		command: 'pnpm dev --host 127.0.0.1',
		url: 'http://127.0.0.1:5173',
		reuseExistingServer: false
	},
	use: {
		baseURL: 'http://127.0.0.1:5173'
	}
});
