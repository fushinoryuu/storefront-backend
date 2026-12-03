import path from 'node:path';
import { startVitest } from 'vitest/node';
import { parseRunArgs } from '../tests/e2e/support/run';

// `npm run test:e2e -- --stage dev`: runs the suites in tests/e2e/ against the deployed stacks of a stage.
// The same profile as the other commands (docs/aws-setup.md), unless the shell names another.
process.env['AWS_PROFILE'] ??= 'storefront';

try {
    const { stage, tagsFilter, files } = parseRunArgs(process.argv.slice(2));
    process.env['E2E_STAGE'] = stage;
    const root = path.resolve(import.meta.dirname, '..');
    // Vitest sets the exit code when a test fails.
    await startVitest('test', files, { root, config: path.join(root, 'vitest.e2e.config.ts'), watch: false, ...(tagsFilter.length > 0 && { tagsFilter }) });
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}
