import { defineConfig } from 'vitest/config';

// The suites that call a deployed stage (`npm run test:e2e:dev`, `npm run test:e2e:ci`). Their files end in `.e2e.ts`, so `npm test` never picks them up.
export default defineConfig({
    test: {
        include: ['tests/e2e/**/*.e2e.ts'],
        // Reads where the stage is and its key, for the stage that `TEST_ENV` names.
        setupFiles: ['tests/e2e/support/setup.ts'],
        // One file and one request at a time: the account allows 10 concurrent Lambda executions (docs/platform.md).
        fileParallelism: false,
        // A test can wait up to a minute on each of its calls for a new deploy to accept the key.
        testTimeout: 150_000,
        hookTimeout: 120_000,
        // Every test is listed, so the output of a run is its record.
        reporters: ['verbose']
    }
});
