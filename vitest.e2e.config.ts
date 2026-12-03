import { defineConfig } from 'vitest/config';

// The suites that call a deployed stage (`npm run test:e2e`). Their files end in `.e2e.ts`, so `npm test` never picks them up.
// This file imports nothing of the repo, because Vite loads it before it can resolve an import without a file extension.
export default defineConfig({
    test: {
        include: ['tests/e2e/**/*.e2e.ts'],
        // One file and one request at a time: the account allows 10 concurrent Lambda executions (docs/platform.md).
        fileParallelism: false,
        // A test can wait up to a minute on each of its calls for a new deploy to accept the key.
        testTimeout: 150_000,
        hookTimeout: 120_000,
        // Every test is listed, so the output of a run is its record.
        reporters: ['verbose'],
        // A test with one of these tags runs only with the flag of the same name (`--long`, `--destructive`).
        tags: [
            { name: 'long', description: 'A test that takes minutes, for example one that waits for a database to pause.' },
            { name: 'destructive', description: 'A test that breaks or removes something that others use.' }
        ]
    }
});
